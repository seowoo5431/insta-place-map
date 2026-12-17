"""장소 검색/지오코딩 프로바이더 체인.

`GEOCODE_PROVIDER` 환경변수로 체인을 고른다.

- `auto`(기본): 키가 설정된 순서대로 카카오 → 네이버 → Nominatim → 오프라인 상권 사전
- `kakao` / `naver` / `nominatim`: 지정한 프로바이더를 먼저 시도하고, 실패하면 나머지 체인으로 폴백
- `offline`: 외부 요청을 전혀 하지 않고 내장 상권 사전만 사용(테스트·CI 기본)

원칙
1) 외부 API 키는 환경변수에서만 읽고, 응답·로그·오류 메시지에 남기지 않는다.
2) 외부 호출은 3초 안에 끝내고, 실패(4xx/5xx/타임아웃)하면 다음 프로바이더로 넘어가며
   사용자에게는 `warnings`로 이유를 알려 준다.
3) 같은 질의는 SQLite `geocode_cache`(TTL) + 메모리 캐시로 재사용해 호출을 아낀다.
4) 모든 프로바이더가 실패하면 내장 상권 사전의 근사 좌표(`approx`)로 지도가 계속 동작한다.
"""

from __future__ import annotations

import difflib
import json
import os
import re
import time
import unicodedata
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any

from .. import db
from . import categories, geo

USER_AGENT = "insta-place-map-mvp/0.1 (personal project; contact: dev@example.com)"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
KAKAO_KEYWORD_URL = "https://dapi.kakao.com/v2/local/search/keyword.json"
KAKAO_ADDRESS_URL = "https://dapi.kakao.com/v2/local/search/address.json"
NAVER_LOCAL_URL = "https://openapi.naver.com/v1/search/local.json"

PROVIDER_ORDER = ("kakao", "naver", "nominatim", "offline")
ONLINE_PROVIDERS = ("kakao", "naver", "nominatim")
PROVIDER_SETTINGS = (*ONLINE_PROVIDERS, "auto", "offline", "online")
HTTP_TIMEOUT = 3.0
DEFAULT_CACHE_TTL = 7 * 24 * 3600
DEFAULT_NOMINATIM_INTERVAL = 1.0

# 동네/상권 -> (위도, 경도). 실제 좌표를 쓰되 MVP에서는 동네 중심점이면 충분하다.
DISTRICTS: dict[str, tuple[float, float]] = {
    # 서울
    "성수동": (37.5445, 127.0557),
    "서울숲": (37.5444, 127.0374),
    "뚝섬": (37.5472, 127.0475),
    "연남동": (37.5623, 126.9255),
    "홍대": (37.5563, 126.9236),
    "서교동": (37.5530, 126.9150),
    "합정동": (37.5495, 126.9139),
    "망원동": (37.5556, 126.9057),
    "상수동": (37.5480, 126.9220),
    "이태원": (37.5348, 126.9946),
    "한남동": (37.5340, 127.0010),
    "경리단길": (37.5347, 126.9908),
    "해방촌": (37.5430, 126.9870),
    "후암동": (37.5470, 126.9790),
    "용리단길": (37.5320, 126.9720),
    "삼청동": (37.5833, 126.9819),
    "서촌": (37.5790, 126.9700),
    "북촌": (37.5820, 126.9850),
    "익선동": (37.5745, 126.9897),
    "종로": (37.5704, 126.9920),
    "광화문": (37.5720, 126.9769),
    "시청": (37.5657, 126.9770),
    "을지로": (37.5660, 126.9910),
    "광장시장": (37.5700, 126.9996),
    "동대문": (37.5714, 127.0098),
    "명동": (37.5636, 126.9834),
    "충무로": (37.5610, 126.9940),
    "남대문시장": (37.5585, 126.9775),
    "장충동": (37.5590, 127.0050),
    "신당동": (37.5655, 127.0185),
    "약수동": (37.5550, 127.0100),
    "금호동": (37.5540, 127.0200),
    "옥수동": (37.5420, 127.0170),
    "응봉동": (37.5490, 127.0320),
    "왕십리": (37.5613, 127.0289),
    "용산": (37.5299, 126.9650),
    "이촌동": (37.5227, 126.9733),
    "여의도": (37.5219, 126.9245),
    "영등포": (37.5170, 126.9070),
    "마포": (37.5560, 126.9100),
    "공덕동": (37.5440, 126.9510),
    "아현동": (37.5560, 126.9550),
    "신촌": (37.5598, 126.9425),
    "이대": (37.5568, 126.9460),
    "대학로": (37.5820, 127.0020),
    "혜화동": (37.5850, 127.0010),
    "성북동": (37.5890, 126.9960),
    "길음동": (37.6030, 127.0240),
    "수유": (37.6380, 127.0250),
    "미아": (37.6260, 127.0260),
    "연신내": (37.6190, 126.9210),
    "불광동": (37.6100, 126.9290),
    "상암동": (37.5790, 126.8890),
    "마곡": (37.5600, 126.8250),
    "발산": (37.5550, 126.8400),
    "김포공항": (37.5580, 126.8020),
    "건대": (37.5403, 127.0692),
    "자양동": (37.5360, 127.0800),
    "구의동": (37.5410, 127.0860),
    "압구정": (37.5270, 127.0286),
    "청담동": (37.5240, 127.0527),
    "신사동": (37.5160, 127.0200),
    "가로수길": (37.5200, 127.0230),
    "논현동": (37.5110, 127.0217),
    "강남": (37.4979, 127.0276),
    "역삼동": (37.5006, 127.0364),
    "선릉": (37.5045, 127.0490),
    "삼성동": (37.5088, 127.0631),
    "코엑스": (37.5115, 127.0595),
    "잠실": (37.5133, 127.1001),
    "송리단길": (37.5080, 127.1070),
    "석촌": (37.5055, 127.1070),
    "방이동": (37.5107, 127.1250),
    "양재": (37.4841, 127.0343),
    "사당": (37.4765, 126.9816),
    "신림": (37.4842, 126.9297),
    "봉천동": (37.4820, 126.9420),
    "노량진": (37.5140, 126.9400),
    "흑석동": (37.5085, 126.9630),
    "상도동": (37.5040, 126.9480),
    "동작": (37.5020, 126.9790),
    "노원": (37.6542, 127.0568),
    # 수도권
    "부천": (37.5030, 126.7660),
    "인천 송도": (37.3830, 126.6570),
    "송도": (37.3830, 126.6570),
    "인천 구월동": (37.4500, 126.7000),
    "수원 행궁동": (37.2830, 127.0150),
    "수원": (37.2635, 127.0286),
    "분당": (37.3590, 127.1050),
    "판교": (37.3947, 127.1112),
    "일산": (37.6580, 126.7700),
    "하남": (37.5390, 127.2050),
    "남양주": (37.6360, 127.2160),
    "용인": (37.2410, 127.1770),
    # 지방 주요 상권
    "천안": (36.8150, 127.1130),
    "대전": (36.3504, 127.3845),
    "청주": (36.6420, 127.4890),
    "전주 한옥마을": (35.8150, 127.1530),
    "전주": (35.8242, 127.1480),
    "군산": (35.9670, 126.7370),
    "광주 동명동": (35.1490, 126.9180),
    "목포": (34.8120, 126.3920),
    "순천": (34.9500, 127.4870),
    "여수": (34.7604, 127.6622),
    "포항": (36.0190, 129.3435),
    "경주": (35.8560, 129.2240),
    "대구 동성로": (35.8700, 128.5950),
    "대구": (35.8714, 128.6014),
    "울산": (37.5380, 129.3110),
    "부산 서면": (35.1570, 129.0600),
    "부산 전포동": (35.1580, 129.0650),
    "부산 해운대": (35.1590, 129.1600),
    "해운대": (35.1590, 129.1600),
    "부산 광안리": (35.1530, 129.1180),
    "광안리": (35.1530, 129.1180),
    "부산 남포동": (35.0980, 129.0300),
    "부산 영도": (35.0770, 129.0700),
    "부산 기장": (35.2440, 129.2200),
    "제주 애월": (33.4630, 126.3300),
    "제주 성산": (33.4580, 126.9300),
    "제주 서귀포": (33.2540, 126.5600),
    "제주 협재": (33.3950, 126.2400),
    "제주": (33.4996, 126.5312),
    "강릉": (37.7519, 128.8761),
    "속초": (38.2040, 128.5900),
    "춘천": (37.8800, 127.7280),
    "원주": (37.3420, 127.9200),
}

# 짧은 별칭은 "성수" 처럼 자주 쓰이는 형태만 보수적으로 둔다.
ALIASES: dict[str, str] = {
    "성수": "성수동",
    "연남": "연남동",
    "합정": "합정동",
    "망원": "망원동",
    "상수": "상수동",
    "한남": "한남동",
    "익선": "익선동",
    "을지": "을지로",
    "삼청": "삼청동",
    "서촌": "서촌",
    "광안": "광안리",
    "해운대": "해운대",
    "전포": "부산 전포동",
    "서면": "부산 서면",
}

# 지역명이 아닌데 사전 키와 겹치기 쉬운 단어는 제외한다.
STOPWORDS = {"시청", "강남", "마포", "종로", "용산"}

DISTRICT_NAMES = sorted(DISTRICTS, key=len, reverse=True)

REASON_LABELS = {
    "missing_key": "API 키가 설정되지 않음",
    "auth": "키 인증 실패",
    "quota": "요청 한도 초과",
    "server": "서버 오류",
    "bad_request": "잘못된 요청",
    "bad_json": "응답 형식 오류",
    "network": "네트워크 오류",
    "timeout": "시간 초과",
}


def district_coords(region: str | None) -> tuple[float, float] | None:
    if not region:
        return None
    key = region.replace(" ", "")
    for name, coords in DISTRICTS.items():
        if name.replace(" ", "") == key:
            return coords
    alias = ALIASES.get(region)
    if alias:
        return DISTRICTS.get(alias)
    # "성수동 카페거리" 같은 값은 부분 매칭으로 한 번 더 시도
    for name in DISTRICT_NAMES:
        if name.replace(" ", "") in key:
            return DISTRICTS[name]
    return None


def _district_hit(text: str, name: str) -> tuple[int, bool] | None:
    """이름이 처음 나오는 자리와, 그 자리가 단어 경계인지 돌려준다.

    `부산돼지국밥대전`처럼 다른 낱말에 붙어 나온 `대전`은 앞 글자가 한글이라 경계가
    아니고, 그 낱말이 다른 시·도(`부산`)로 시작하면 아예 버린다(7차 추출 보완 2).
    앞에 공백·#·괄호가 있으면 경계(강한 후보)다.
    """
    start = 0
    weak: int | None = None
    while True:
        idx = text.find(name, start)
        if idx < 0:
            break
        if idx == 0 or not text[idx - 1].isalnum():
            return idx, True
        if weak is None and not _starts_with_other_sido(text, idx):
            weak = idx
        start = idx + 1
    return (weak, False) if weak is not None else None


def _starts_with_other_sido(text: str, idx: int) -> bool:
    """`idx` 앞의 하글 낱말이 다른 시·도 이름으로 시작하는지.

    `부산돼지국밥대전`의 `대전`처럼 붙어 쓰기 호칭 안의 지명을 버릴 때 쓴다.
    """
    prefix = re.search(r"[가-힣]+$", text[:idx])
    token = prefix.group(0) if prefix else ""
    return any(token.startswith(sido) for sido in SIDO_NAMES if token != sido)


def find_sido(text: str) -> str | None:
    """텍스트에서 단어 경계에 나온 시·도 이름을 찾는다(상권 사전에 없는 광역 지명용)."""
    for sido in SIDO_NAMES:
        hit = _district_hit(text or "", sido)
        if hit and hit[1]:
            return sido
    return None


def find_districts(text: str) -> list[tuple[str, int]]:
    """텍스트에서 상권명을 찾아 (정식명, 등장 위치) 목록을 돌려준다.

    단어 경계에서 나온 이름을 먼저, 다른 낱말에 붙어 나온 이름을 뒤에 둔다.
    그래서 `부산돼지국밥대전`은 부산으로 읽고, `#성수카페`·`성수동 어니언`은 그대로 읽는다.
    """
    found: list[tuple[str, int, bool]] = []
    seen: set[str] = set()
    for name in DISTRICT_NAMES:
        if name in STOPWORDS:
            continue
        hit = _district_hit(text, name)
        if hit and name not in seen:
            found.append((name, hit[0], hit[1]))
            seen.add(name)
    for alias, canonical in ALIASES.items():
        if canonical in seen:
            continue
        hit = _district_hit(text, alias)
        if hit and alias not in seen:
            # "해운대" 처럼 정식명과 같은 경우는 이미 위에서 걸러졌다.
            found.append((canonical, hit[0], hit[1]))
            seen.add(canonical)
    found.sort(key=lambda item: (0 if item[2] else 1, item[1]))
    return [(name, idx) for name, idx, _strong in found]


# --------------------------------------------------------------------------- #
# 공통 타입
# --------------------------------------------------------------------------- #
@dataclass(slots=True)
class PlaceCandidate:
    """프로바이더가 공통으로 돌려주는 장소 후보.

    `precision`은 `exact`(상호 단위 좌표) 또는 `approx`(동네 중심 좌표)다.
    """

    name: str
    lat: float
    lng: float
    address: str | None = None
    road_address: str | None = None
    phone: str | None = None
    place_url: str | None = None
    category: str | None = None
    # 땅콩 6종으로 접은 카테고리(카페/맛집/술집/쇼핑/숙소/기타). 저장 화면이 그대로 쓴다.
    category_group: str = "기타"
    # 카카오 장소 페이지(직접 검색으로 담은 곳의 원본 링크).
    kakao_place_url: str | None = None
    # 주소에서 찾은 동네 이름(예: 성수동). 내장 상권 사전에 있는 곳만 채운다.
    region: str | None = None
    source: str = ""
    precision: str = "exact"
    distance: int | None = None

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


class ProviderError(RuntimeError):
    """프로바이더 실패. `reason`은 고정 토큰이라 비밀값이 섞이지 않는다."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _reason_label(reason: str) -> str:
    return REASON_LABELS.get(reason, reason)


def _to_float(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _clean(value: Any) -> str | None:
    """"<b>어니언</b> 성수" 같은 마크업을 벗긴다."""
    if value is None:
        return None
    text = re.sub(r"<[^>]+>", "", str(value))
    text = re.sub(r"\s+", " ", text).strip()
    return text or None


# 주소처럼 보이는 검색어: "...로 12", "...길 8", "...동 123-4", "번지", "번길" 등.
_ADDRESS_PATTERN = re.compile(r"(로|길|동|읍|면|리|가)\s*\d|번지|번길|\d+\s*-", re.IGNORECASE)


def _looks_like_address(text: str) -> bool:
    """도로명·지번처럼 보이면 주소 검색을 함께 호출한다(카카오 주소 API는 숫자가 핵심)."""
    return bool(_ADDRESS_PATTERN.search(text or ""))


def _dedupe_candidates(candidates: list[PlaceCandidate]) -> list[PlaceCandidate]:
    """같은 곳(이름 + 5자리 좌표)이 키워드·주소 양쪽에서 오면 앞의 것만 남긴다."""
    seen: set[tuple[str, float, float]] = set()
    unique: list[PlaceCandidate] = []
    for item in candidates:
        key = (normalize_query(item.name), round(item.lat, 5), round(item.lng, 5))
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique


def _http_get_json(
    url: str,
    *,
    params: dict[str, Any],
    headers: dict[str, str],
    timeout: float = HTTP_TIMEOUT,
) -> Any:
    """외부 JSON GET. 실패는 `ProviderError`로만 알리고 예외 원문은 노출하지 않는다."""
    try:
        from ..http_retry import get_with_retry  # 타임아웃·전송 오류·5xx만 짧게 재시도한다.

        resp = get_with_retry(url, params=params, headers=headers, timeout=timeout, follow_redirects=True)
    except Exception:  # noqa: BLE001 - 네트워크 실패는 폴백 사유일 뿐
        raise ProviderError("network") from None
    if resp.status_code in (401, 403):
        raise ProviderError("auth")
    if resp.status_code == 429:
        raise ProviderError("quota")
    if resp.status_code >= 500:
        raise ProviderError("server")
    if resp.status_code >= 400:
        raise ProviderError("bad_request")
    try:
        return resp.json()
    except Exception:  # noqa: BLE001
        raise ProviderError("bad_json") from None


# --------------------------------------------------------------------------- #
# 프로바이더
# --------------------------------------------------------------------------- #
class KakaoLocalProvider:
    """카카오 로컬 API: 키워드 장소 검색 + (보조) 주소 검색."""

    name = "kakao"
    label = "카카오 장소 검색"

    def __init__(self, rest_api_key: str | None = None) -> None:
        self.rest_api_key = rest_api_key or os.environ.get("KAKAO_REST_API_KEY")

    @property
    def configured(self) -> bool:
        return bool(self.rest_api_key)

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"KakaoAK {self.rest_api_key}",
            "Accept": "application/json",
        }

    def search(
        self,
        query: str,
        *,
        address: str | None = None,
        limit: int = 5,
        origin: tuple[float, float] | None = None,
    ) -> list[PlaceCandidate]:
        """키워드 검색 → (부족하거나 주소처럼 보이면) 주소 검색을 합쳐 돌려준다.

        키워드 검색은 상호·지역을, 주소 검색은 도로명·지번을 정확히 찾는다. 둘을 함께
        조회하면 "성심당"처럼 상호로 찾는 경우와 "대전 중구 대종로 480길 12"처럼
        주소로 찾는 경우를 한 번에 받을 수 있다.

        `origin`이 있으면 카카오에 중심 좌표(`x`=경도, `y`=위도)를 같이 보낸다. 그러면
        카카오가 각 후보까지의 거리(`distance`)를 함께 주고, 같은 이름이 여럿일 때
        가까운 지점을 고르기 쉬워진다.
        """
        if not self.configured:
            raise ProviderError("missing_key")
        size = max(1, min(limit, 15))
        params: dict[str, Any] = {"query": query, "size": size}
        if origin is not None:
            params["x"] = str(origin[1])
            params["y"] = str(origin[0])
        data = _http_get_json(KAKAO_KEYWORD_URL, params=params, headers=self._headers())
        candidates = [item for item in (self._from_keyword(doc) for doc in data.get("documents") or []) if item]

        address_text = (address or query).strip()
        if address_text and (not candidates or _looks_like_address(address_text)):
            try:
                address_data = _http_get_json(
                    KAKAO_ADDRESS_URL,
                    params={"query": address_text, "size": size},
                    headers=self._headers(),
                )
            except ProviderError:
                # 주소 검색만 실패한 것이라면 키워드 결과는 그대로 쓴다.
                if not candidates:
                    raise
            else:
                candidates.extend(
                    item for item in (self._from_address(doc) for doc in address_data.get("documents") or []) if item
                )
        return _dedupe_candidates(candidates)[:limit]

    @staticmethod
    def _from_keyword(doc: dict[str, Any]) -> PlaceCandidate | None:
        lat = _to_float(doc.get("y"))
        lng = _to_float(doc.get("x"))
        if lat is None or lng is None:
            return None
        distance = doc.get("distance")
        place_url = _clean(doc.get("place_url"))
        category = _clean(doc.get("category_name"))
        return PlaceCandidate(
            name=_clean(doc.get("place_name")) or "이름 미확인",
            lat=lat,
            lng=lng,
            address=_clean(doc.get("address_name")),
            road_address=_clean(doc.get("road_address_name")),
            phone=_clean(doc.get("phone")),
            place_url=place_url,
            category=category,
            category_group=categories.group_from_kakao(category, _clean(doc.get("category_group_name"))),
            kakao_place_url=place_url,
            source="kakao",
            precision="exact",
            distance=int(distance) if str(distance or "").isdigit() else None,
        )

    @staticmethod
    def _from_address(doc: dict[str, Any]) -> PlaceCandidate | None:
        lat = _to_float(doc.get("y"))
        lng = _to_float(doc.get("x"))
        if lat is None or lng is None:
            return None
        road = doc.get("road_address") or {}
        # 도로명 응답은 이름이 곧 도로명 주소다(주소로 담을 때 카드에 그대로 보여 준다).
        name = _clean(doc.get("address_name")) or _clean(road.get("address_name")) or "주소"
        return PlaceCandidate(
            name=name,
            lat=lat,
            lng=lng,
            address=_clean(doc.get("address_name")),
            road_address=_clean(road.get("address_name")),
            phone=None,
            place_url=None,
            category=_clean(doc.get("address_type")),
            category_group="기타",
            source="kakao",
            precision="exact",
        )


class NaverLocalProvider:
    """네이버 지역 검색 API (카카오 실패·한도 초과 시 폴백)."""

    name = "naver"
    label = "네이버 지역 검색"

    def __init__(self, client_id: str | None = None, client_secret: str | None = None) -> None:
        self.client_id = client_id or os.environ.get("NAVER_CLIENT_ID")
        self.client_secret = client_secret or os.environ.get("NAVER_CLIENT_SECRET")

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    def _headers(self) -> dict[str, str]:
        return {
            "X-Naver-Client-Id": self.client_id or "",
            "X-Naver-Client-Secret": self.client_secret or "",
            "Accept": "application/json",
        }

    def search(
        self,
        query: str,
        *,
        address: str | None = None,
        limit: int = 5,
        origin: tuple[float, float] | None = None,
    ) -> list[PlaceCandidate]:
        if not self.configured:
            raise ProviderError("missing_key")
        data = _http_get_json(
            NAVER_LOCAL_URL,
            params={"query": query, "display": max(1, min(limit, 5)), "start": 1, "sort": "random"},
            headers=self._headers(),
        )
        return [item for item in (self._from_item(doc) for doc in data.get("items") or []) if item][:limit]

    @staticmethod
    def _from_item(item: dict[str, Any]) -> PlaceCandidate | None:
        lat = _to_float(item.get("mapy"))
        lng = _to_float(item.get("mapx"))
        if lat is None or lng is None:
            return None
        # 네이버는 WGS84를 1e7 배 스케일로 준다.
        if abs(lat) > 180 or abs(lng) > 180:
            lat, lng = lat / 10_000_000, lng / 10_000_000
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            return None
        category = _clean(item.get("category"))
        return PlaceCandidate(
            name=_clean(item.get("title")) or "이름 미확인",
            lat=lat,
            lng=lng,
            address=_clean(item.get("address")),
            road_address=_clean(item.get("roadAddress")),
            phone=_clean(item.get("telephone")),
            place_url=_clean(item.get("link")),
            category=category,
            category_group=categories.group_from_category(category),
            source="naver",
            precision="exact",
        )


class NominatimProvider:
    """OpenStreetMap Nominatim — 공개 인스턴스 예절(초당 1회, 식별 UA)을 지킨다."""

    name = "nominatim"
    label = "OpenStreetMap 검색"

    def search(
        self,
        query: str,
        *,
        address: str | None = None,
        limit: int = 5,
        origin: tuple[float, float] | None = None,
    ) -> list[PlaceCandidate]:
        _nominatim_wait()
        data = _http_get_json(
            NOMINATIM_URL,
            params={
                "q": query,
                "format": "jsonv2",
                "limit": max(1, min(limit, 10)),
                "countrycodes": "kr",
                "addressdetails": 1,
            },
            headers={"User-Agent": USER_AGENT, "Accept-Language": "ko"},
        )
        candidates: list[PlaceCandidate] = []
        for doc in data if isinstance(data, list) else []:
            lat = _to_float(doc.get("lat"))
            lng = _to_float(doc.get("lon"))
            if lat is None or lng is None:
                continue
            display = _clean(doc.get("display_name")) or "이름 미확인"
            candidates.append(
                PlaceCandidate(
                    name=_clean(doc.get("name")) or display.split(",")[0].strip(),
                    lat=lat,
                    lng=lng,
                    address=display,
                    road_address=None,
                    phone=None,
                    place_url=f"https://www.openstreetmap.org/{doc.get('osm_type', 'node')}/{doc.get('osm_id', '')}",
                    category=_clean(doc.get("type")),
                    category_group=categories.group_from_category(_clean(doc.get("type"))),
                    source="nominatim",
                    precision="exact",
                )
            )
        return candidates[:limit]


class OfflineNeighborhoodProvider:
    """내장 상권 사전. 네트워크·키가 없어도 항상 동네 중심 좌표를 준다."""

    name = "offline"
    label = "내장 동네 사전"

    def search(
        self,
        query: str,
        *,
        address: str | None = None,
        limit: int = 5,
        origin: tuple[float, float] | None = None,
    ) -> list[PlaceCandidate]:
        candidates: list[PlaceCandidate] = []
        for district, _pos in find_districts(query)[:limit]:
            coords = DISTRICTS.get(district)
            if coords:
                candidates.append(
                    PlaceCandidate(
                        name=district,
                        lat=coords[0],
                        lng=coords[1],
                        address=None,
                        source="offline",
                        precision="approx",
                    )
                )
        if not candidates:
            coords = district_coords(query)
            if coords:
                candidates.append(
                    PlaceCandidate(name=query.strip(), lat=coords[0], lng=coords[1], source="offline", precision="approx")
                )
        return candidates[:limit]


_nominatim_last = 0.0


def _nominatim_interval() -> float:
    try:
        return float(os.environ.get("NOMINATIM_MIN_INTERVAL", DEFAULT_NOMINATIM_INTERVAL))
    except ValueError:
        return DEFAULT_NOMINATIM_INTERVAL


def _nominatim_wait() -> None:
    """Nominatim 공개 인스턴스는 초당 1회 이하만 허용한다."""
    global _nominatim_last
    interval = _nominatim_interval()
    if interval > 0:
        wait = interval - (time.monotonic() - _nominatim_last)
        if wait > 0:
            time.sleep(min(wait, interval))
    _nominatim_last = time.monotonic()


_PROVIDER_TYPES = {
    "kakao": KakaoLocalProvider,
    "naver": NaverLocalProvider,
    "nominatim": NominatimProvider,
    "offline": OfflineNeighborhoodProvider,
}


def _make_provider(name: str) -> Any:
    return _PROVIDER_TYPES[name]()


def provider_setting() -> str:
    raw = (os.environ.get("GEOCODE_PROVIDER") or "auto").strip().lower()
    if raw == "online":  # v0.1 문서와의 호환
        return "auto"
    return raw if raw in PROVIDER_SETTINGS else "auto"


def build_chain(setting: str | None = None) -> list[Any]:
    """설정값 → 실제 시도 순서.

    `offline`이면 네트워크 프로바이더를 아예 넣지 않는다(테스트·CI에서 호출 0회 보장).
    `auto`에서는 키가 없는 프로바이더를 조용히 건너뛰고, 명시 설정(`kakao`/`naver`)에서는
    키가 없어도 체인에 남겨 `warnings`로 이유를 알린다.
    """
    chosen = (setting or provider_setting()).lower()
    if chosen == "online":
        chosen = "auto"
    if chosen == "offline":
        return [OfflineNeighborhoodProvider()]

    explicit = chosen in ONLINE_PROVIDERS
    order = [chosen] + [name for name in PROVIDER_ORDER if name != chosen] if explicit else list(PROVIDER_ORDER)
    chain: list[Any] = []
    for name in order:
        provider = _make_provider(name)
        if name in ("kakao", "naver") and not provider.configured and not (explicit and name == chosen):
            continue
        if name == "nominatim" and os.environ.get("GEOCODE_NOMINATIM", "1") == "0":
            continue
        chain.append(provider)
    return chain


def provider_status() -> dict[str, Any]:
    """`/api/meta`용 상태. 키 값 자체는 절대 내보내지 않는다."""
    chain = [provider.name for provider in build_chain()]
    return {
        "setting": provider_setting(),
        "chain": chain,
        "online": any(name in ONLINE_PROVIDERS for name in chain),
        "configured": {
            "kakao": bool(os.environ.get("KAKAO_REST_API_KEY")),
            "naver": bool(os.environ.get("NAVER_CLIENT_ID") and os.environ.get("NAVER_CLIENT_SECRET")),
        },
        "nominatim": "nominatim" in chain,
        "cache_ttl": cache_ttl(),
    }


# --------------------------------------------------------------------------- #
# 캐시 (메모리 + SQLite geocode_cache)
# --------------------------------------------------------------------------- #
_MEMORY: dict[str, tuple[float, dict[str, Any]]] = {}


def cache_ttl() -> float:
    try:
        return float(os.environ.get("GEOCODE_CACHE_TTL", DEFAULT_CACHE_TTL))
    except ValueError:
        return DEFAULT_CACHE_TTL


def clean_query(query: str | None) -> str:
    """외부로 보내고 캐시 키로 쓰는 검색어.

    iOS·안드로이드 자판·붙여넣기에서 한글이 **자모 분리(NFD)** 로 들어오면
    같은 글자인데도 카카오 키워드 검색이 0건을 준다(실서버 재현: `레시피제과` NFC 6건 /
    NFD 0건). 그래서 어떤 형태로 들어와도 NFC(완성형)로 맞춘 뒤 쓴다.
    """
    return unicodedata.normalize("NFC", (query or "").strip())


def normalize_query(query: str | None) -> str:
    return re.sub(r"\s+", " ", clean_query(query)).lower()


def _cache_key(chain_names: str, query: str) -> str:
    # v2: 후보에 category_group·kakao_place_url·region을 더한 뒤의 모양. 예전 캐시와 섞이지 않게 한다.
    return f"v2|{chain_names}:{normalize_query(query)}"


def clear_cache() -> None:
    """테스트·프로바이더 전환 시 캐시를 비운다."""
    _MEMORY.clear()
    try:
        db.geocode_cache_clear()
    except Exception:  # noqa: BLE001 - 캐시는 없어도 동작에 지장이 없다
        pass


def _cache_read(key: str) -> dict[str, Any] | None:
    ttl = cache_ttl()
    if ttl <= 0:
        return None
    memory = _MEMORY.get(key)
    if memory and (time.monotonic() - memory[0]) < ttl:
        return {**memory[1], "cached": True}
    if memory:
        _MEMORY.pop(key, None)
    try:
        row = db.geocode_cache_get(key)
    except Exception:  # noqa: BLE001
        return None
    if not row:
        return None
    try:
        fetched_at = datetime.fromisoformat(row["fetched_at"])
        if (datetime.now(UTC) - fetched_at).total_seconds() >= ttl:
            return None
        payload = json.loads(row["payload"])
    except (ValueError, TypeError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    _MEMORY[key] = (time.monotonic(), payload)
    return {**payload, "cached": True}


def _cache_write(key: str, provider: str, query: str, payload: dict[str, Any]) -> None:
    _MEMORY[key] = (time.monotonic(), payload)
    try:
        db.geocode_cache_put(key, provider, query, json.dumps(payload, ensure_ascii=False))
    except Exception:  # noqa: BLE001
        pass


# --------------------------------------------------------------------------- #
# 공개 검색 API
# --------------------------------------------------------------------------- #
# 이름이 검색어와 맞는 등급. 숫자가 클수록 위에 놓는다.
EXACT_MATCH = 50
PREFIX_MATCH = 40
EDGE_MATCH = 30
SUFFIX_MATCH = 25
CONTAINS_MATCH = 20
INSIDE_MATCH = 18
SIMILAR_MATCH = 10


def _name_match(name: str, query: str) -> tuple[int, float]:
    """이름과 검색어가 맞는 정도 `(등급, 점수)`. 등급이 같으면 점수가 큰 쪽이 위.

    사람은 "성수동 어니언 성수"처럼 지역을 앞에 붙여 찾는다. 그래서 이름이 질의의
    앞·뒤에 통째로 들어 있으면(등급 30) 글자가 엇비슷한 것(등급 10)보다 위에 둔다.

    - 50: 공백을 무시하면 똑같다(`성심당` = `성심당`).
    - 40: 입력한 이름으로 시작한다(`성심당` → `성심당 롯데백화점점`).
    - 30: 이름이 질의의 앞이나 뒤에 그대로 들어 있다(`성수동 어니언 성수` → `어니언 성수`).
    - 25: 이름이 질의로 끝난다(`카페` → `온더보더 카페`).
    - 20: 이름 안에 질의가 들어 있다(`어니언` → `스타 어니언 성수`).
    - 18: 질의 안에 이름이 가운데로 들어 있다(`성수동 어니언 성수 카페` → `어니언 성수`).
    - 10: 글자가 엇비슷하다(0.55 이상).
    """
    wanted = normalize_query(query).replace(" ", "")
    shown = normalize_query(name).replace(" ", "")
    if not wanted or not shown:
        return (0, 0.0)
    if shown == wanted:
        return (EXACT_MATCH, 1.0)
    if shown.startswith(wanted):
        return (PREFIX_MATCH, len(wanted) / len(shown))
    if wanted.startswith(shown) or wanted.endswith(shown):
        return (EDGE_MATCH, len(shown) / len(wanted))
    if shown.endswith(wanted):
        return (SUFFIX_MATCH, len(wanted) / len(shown))
    if wanted in shown:
        return (CONTAINS_MATCH, len(wanted) / len(shown))
    if shown in wanted:
        return (INSIDE_MATCH, len(shown) / len(wanted))
    ratio = difflib.SequenceMatcher(None, shown, wanted).ratio()
    return (SIMILAR_MATCH, ratio) if ratio >= 0.55 else (0, ratio)


def _item_distance_m(item: dict[str, Any], origin: tuple[float, float] | None) -> float | None:
    """검색 기준점에서 이 후보까지의 거리(m). 기준점이 없으면 프로바이더가 준 값을 쓴다."""
    if origin is None:
        distance = item.get("distance")
        return float(distance) if isinstance(distance, (int, float)) else None
    lat, lng = item.get("lat"), item.get("lng")
    if lat is None or lng is None:
        return None
    try:
        return geo.distance_meters(origin[0], origin[1], float(lat), float(lng))
    except (TypeError, ValueError):
        return None


def _rank(items: list[dict[str, Any]], query: str, origin: tuple[float, float] | None = None) -> list[dict[str, Any]]:
    """이름이 맞는 순서 → 가까운 순서로 정렬한 새 목록.

    - 이름이 정확히 같은 가게가 늘 1번이다(`성심당`으로 찾으면 `성심당`).
    - 같은 등급이면 걸리는 글자가 많은 쪽, 그다음이 지금 보고 있는 지도(내 위치)에서 가까운 쪽.
    - 상호 단위 좌표(`exact`)를 동네 중심(`approx`)보다 위에 둔다.
    - 입력 목록은 건드리지 않는다(캐시에 든 값을 그대로 다시 쓸 수 있게 복사한다).
    """
    ranked: list[tuple[tuple[float, ...], dict[str, Any]]] = []
    for item in items:
        row = dict(item)
        meters = _item_distance_m(row, origin)
        if meters is not None:
            row["distance"] = int(round(meters))
        tier, score = _name_match(str(row.get("name") or ""), query)
        approx = 0 if row.get("precision", "exact") == "exact" else 1
        distance = row.get("distance")
        key = (-tier, -round(score, 4), approx, float(distance) if distance is not None else 1e7)
        ranked.append((key, row))
    ranked.sort(key=lambda pair: pair[0])
    return [row for _key, row in ranked]


def _region_for(item: PlaceCandidate) -> str | None:
    """이름·주소에서 내장 상권 사전에 있는 동네를 찾아 `region`으로 쓴다(없으면 None)."""
    text = " ".join(part for part in (item.name, item.road_address, item.address) if part)
    found = find_districts(text)
    return found[0][0] if found else None


def cached_search(
    query: str | None,
    *,
    limit: int = 5,
    setting: str | None = None,
    allow_network: bool | None = None,
    origin: tuple[float, float] | None = None,
) -> dict[str, Any] | None:
    """캐시에 이미 있는 검색 결과만 읽는다(없으면 `None`).

    레이트리밋이 캐시 히트를 세지 않도록, 라우트가 네트워크 호출 전에 먼저 물어본다.
    돌려주는 모양은 `search_places`와 같고 `cached=True`다.
    """
    text = clean_query(query)
    if not text or allow_network is False:
        return None
    chain = build_chain(setting)
    if not any(provider.name in ONLINE_PROVIDERS for provider in chain):
        return None
    key = _cache_key("|".join(provider.name for provider in chain), text)
    cached = _cache_read(key)
    if not cached:
        return None
    if origin is not None:
        try:
            origin = (float(origin[0]), float(origin[1]))
        except (TypeError, ValueError, IndexError):
            origin = None
    return {
        "query": text,
        **cached,
        "items": _rank(list(cached.get("items") or []), text, origin)[: max(1, int(limit))],
        "cached": True,
    }


def search_places(
    query: str | None,
    *,
    limit: int = 5,
    setting: str | None = None,
    allow_network: bool | None = None,
    address: str | None = None,
    origin: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """장소 후보 목록. `{query, provider, items, warnings, cached}`.

    `origin=(lat, lng)`은 내 위치나 지금 보고 있는 지도 중심이다. 거리 계산과
    정렬에만 쓰고 응답에는 거리(`distance`, m)만 돌려준다(좌표 자체는 돌려주지 않는다).
    """
    text = clean_query(query)
    if not text:
        return {"query": "", "provider": None, "items": [], "warnings": ["검색어를 입력해 주세요."], "cached": False}
    if allow_network is False:
        setting = "offline"
    if origin is not None:
        try:
            origin = (float(origin[0]), float(origin[1]))
        except (TypeError, ValueError, IndexError):
            origin = None

    chain = build_chain(setting)
    chain_names = "|".join(provider.name for provider in chain)
    cacheable = any(provider.name in ONLINE_PROVIDERS for provider in chain)
    key = _cache_key(chain_names, text)
    if cacheable:
        cached = _cache_read(key)
        if cached:
            # 캐시는 검색어로만 나눈다. 정렬은 지금 보고 있는 위치 기준으로 다시 한다.
            return {
                "query": text,
                **cached,
                "items": _rank(list(cached.get("items") or []), text, origin)[:limit],
            }

    warnings: list[str] = []
    for provider in chain:
        try:
            candidates = provider.search(text, address=address, limit=limit, origin=origin)
        except ProviderError as exc:
            warnings.append(f"{provider.label}을 쓰지 못했어요({_reason_label(exc.reason)}).")
            continue
        if not candidates:
            continue
        rows: list[dict[str, Any]] = []
        for item in candidates:
            row = item.as_dict()
            if row.get("region") is None:
                row["region"] = _region_for(item)
            rows.append(row)
        # 내장 동네 사전은 동네 순서를 그대로 쓴다(상호가 아니라 지역 이름이라 정렬할 것이 없다).
        ranked = rows if provider.name == "offline" else _rank(rows, text, origin)
        items = ranked[:limit]
        payload = {
            "provider": provider.name,
            "items": items,
            "warnings": list(dict.fromkeys(warnings)),
        }
        if cacheable:
            _cache_write(key, provider.name, text, payload)
        return {"query": text, "cached": False, **payload}

    warnings.append("장소 후보를 찾지 못했어요. 가게명에 동네를 함께 넣어 다시 찾아보세요.")
    return {
        "query": text,
        "provider": None,
        "items": [],
        # 앱은 첫 경고 한 줄을 그대로 보여 준다(`searchSummary`). 프로바이더 사정
        # ("네이버 지역 검색을 쓰지 못했어요(키 인증 실패)")보다 사용자가 할 일을 앞에 둔다.
        "warnings": list(dict.fromkeys([warnings[-1], *warnings[:-1]])),
        "cached": False,
    }


def geocode(
    name: str | None = None,
    region: str | None = None,
    address: str | None = None,
    allow_network: bool | None = None,
) -> tuple[float | None, float | None, str | None]:
    """(lat, lng, accuracy) 반환. accuracy: exact | approx | None."""
    queries: list[tuple[str, str | None]] = []
    if address:
        queries.append((address, address))
    if name and region:
        queries.append((f"{name} {region}", None))
    if name and not region:
        queries.append((name, None))

    for query, address_hint in queries:
        result = search_places(query, limit=5, allow_network=allow_network, address=address_hint)
        exact = next((item for item in result["items"] if item.get("precision") == "exact"), None)
        if exact:
            return exact["lat"], exact["lng"], "exact"

    coords = district_coords(region)
    if coords:
        return coords[0], coords[1], "approx"
    for district, _pos in find_districts(f"{name or ''} {address or ''}"):
        coords = DISTRICTS.get(district)
        if coords:
            return coords[0], coords[1], "approx"
    return None, None, None


def coord_quality(lat: float | None, lng: float | None) -> str:
    if lat is None or lng is None:
        return "none"
    return "ok"


def format_coord(lat: float | None, lng: float | None) -> str:
    if lat is None or lng is None:
        return "좌표 없음"
    return f"{lat:.4f}, {lng:.4f}"


def normalize_region(raw: str) -> str | None:
    """'성수' -> '성수동' 처럼 정식 표기로 보정한다."""
    if not raw:
        return None
    value = raw.strip().strip("[]()<>")
    value = re.sub(r"\s+", " ", value)
    if value in DISTRICTS:
        return value
    return ALIASES.get(value, value)


_SIDO_LEVEL = {
    "서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종",
    "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주",
}
# 긴 이름부터 본다(앞에서 짧은 이름이 먼저 걸리지 않게).
SIDO_NAMES = tuple(sorted(_SIDO_LEVEL, key=len, reverse=True))
_ADMIN_PART = re.compile(
    r"(?:^|\s)([가-힣]{1,10}(?:특별시|광역시|특별자치시|특별자치도|시|군|구|읍|면))(?=\s|$)"
)


def region_from_address(address: str | None) -> str | None:
    """주소에서 동네(region)를 채운다. 상권 사전에 없는 `강서구`·`서구`도 구/시 이름을 쓴다.

    내장 사전(127곳)에 없어서 `지역을 찾지 못했어요` 경고가 뜨던 주소를 살린다
    (7차 추출 보완 3). 시·도 이름만 남으면 동네로 쓰지 않는다.

    11차 C(2026-12-18): 상권 사전의 동네(성수동 등)가 있으면 그대로 쓰고, 찾은 것이
    시·도 이름뿐(`대전`·`제주`)이면 주소의 구·시(대덕구·유성구)를 우선한다. 도로명·건물
    주소를 근거로 지역 라벨을 만들 때 시·도보다 작은 행정구역이 맞기 때문이다(주소·좌표는
    맞는데 라벨만 `장충동`·`명동`처럼 틀리던 실측 #6·#9).
    """
    text = " ".join((address or "").split())
    if not text:
        return None
    found = find_districts(text)
    parts = [match.group(1) for match in _ADMIN_PART.finditer(text)]
    parts = [part for part in parts if re.sub(r"(?:특별시|광역시|특별자치시|특별자치도|도)$", "", part) not in _SIDO_LEVEL]
    if found and found[0][0] not in _SIDO_LEVEL:
        return found[0][0]
    if parts:
        return parts[-1]
    return found[0][0] if found else None
