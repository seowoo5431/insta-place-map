"""네이버 플레이스에서 가게 사진·메뉴·영업시간을 읽는다.

상세 화면은 원래 Google Places 사진 1장과 착한가격업소·헤이유미 메뉴만 보여 줬다. 구글에
사진·메뉴가 없는 동네 가게는 사진 자리가 비고 메뉴가 없었다. 네이버 플레이스 모바일 페이지는
가게 한 곳의 **사진(가게 공식 + 방문자)·메뉴(가격·설명·메뉴 사진)·영업시간(브레이크타임·
라스트오더·정기휴무)** 을 한 번의 응답(HTML 안 `window.__APOLLO_STATE__`)에 담고 있다
(2026-12-12 실측: 가게 10곳 10/10 성공).

운영 규칙 — 이 모듈은 요청을 아주 적게 내는 쪽으로 짜여 있다:
- 요청은 **사용자가 저장한 가게를 처음 열 때 한 번**만 나간다. 결과는 DB(`venue_cache`)에
  14일(영업시간 1일) 담고, 그 뒤로는 캐시만 읽는다.
- 429를 받으면 프로세스 전체가 10분간 요청을 멈춘다(같은 IP로 더 두드리지 않는다).
- 로그에는 결과(reason)만 남긴다. 가게 이름·주소·사진 주소는 남기지 않는다.

주의: 네이버는 `m.place.naver.com/robots.txt`에서 자동 수집을 전면 금지하고, 브라우저가 아닌
요청은 429로 돌려준다. 이 경로를 쓰기로 한 것은 서우 님의 결정(2026-12-12, "전부 적용")이며,
막히면 앱은 조용히 지금까지의 Google 경로로 돌아간다.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
import unicodedata
from datetime import date
from typing import Any
from urllib.parse import quote, urlsplit

import httpx

from ..http_retry import get_with_retry
from . import geocode
from .geo import distance_meters
from .venue_photos import same_venue_name, venue_address_key

MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)
SEARCH_URL = "https://m.place.naver.com/place/list"
DETAIL_URL = "https://m.place.naver.com/{place_type}/{place_id}/home"
TIMEOUT_SECONDS = 4.0
RETRY_ATTEMPTS = 2  # 첫 시도 + 1회. 429는 `http_retry` 정책대로 다시 보내지 않는다.
BLOCK_COOLDOWN_SECONDS = 10 * 60
PHOTO_LIMIT = 6
THUMBNAIL_URL = "https://search.pstatic.net/common/?src={src}&type=f640_480"
# 네이버 이미지 서버가 실제로 만들어 주는 썸네일 종류(2026-12-13 실측). 그 밖의 값(f400_320·
# f200_160·w400 등)은 404다. 작은 카드는 작은 것을 받아 바이트를 줄인다.
THUMB_TYPES = ((120, "f120_120"), (180, "f180_180"), (320, "f320_240"), (400, "f400_300"), (10**9, "f640_480"))
CARD_THUMB_TYPE = "f400_300"
IMAGE_MAX_WIDTH = 1200
IMAGE_CACHE_TTL_SECONDS = 24 * 60 * 60
IMAGE_CACHE_MAX_ITEMS = 48
_IMAGE_CACHE_MAX_BYTES = 12 * 1024 * 1024
_HEADERS = {
    "User-Agent": MOBILE_UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ko-KR,ko;q=0.9",
    "Referer": "https://m.place.naver.com/",
}
# 사진 원본은 모두 네이버 이미지 서버에 있다. 다른 호스트가 오면 사진으로 쓰지 않는다.
_PHOTO_HOSTS = {
    "ldb-phinf.pstatic.net",
    "pup-review-phinf.pstatic.net",
    "blogfiles.pstatic.net",
    "phinf.pstatic.net",
    "clip-service-phinf.pstatic.net",
    "search.pstatic.net",
}
_NAVER_SOURCE = re.compile(r"place\.naver\.com/(?:restaurant|place|cafe|bar|hairshop|attraction|accommodation)/(\d{4,})")
_MATCH_RADIUS_M = 400
_SAME_VENUE_RADIUS_M = 100
# 주소 어디에 있든 **도로명 + 건물번호**만 집는다. 앞에 붙은 시·도·시·군·구 표기가
# `광주 서구 …` / `전남광주통합특별시 서구 …`처럼 달라도 같은 건물로 비교하기 위해서다.
_ROAD_PART = re.compile(r"([가-힣A-Za-z0-9·.\-]+(?:로|길)\s*\d{1,5}(?:-\d{1,5})?)")
_DAY_INDEX = {"일": 0, "월": 1, "화": 2, "수": 3, "목": 4, "금": 5, "토": 6}
_DAY_FULL = ("일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일")
_PRICE = re.compile(r"[0-9]{1,3}(?:,[0-9]{3})*|[0-9]{1,7}", flags=re.ASCII)
_LOG = logging.getLogger("uvicorn.error.naver_place")

_blocked_until = 0.0
_last_reason = "disabled"
_image_cache: dict[tuple[str, int], tuple[float, bytes, str]] = {}
_image_cache_bytes = 0
_keepalive_lock = threading.Lock()
_keepalive_client: Any = None


def _client() -> Any | None:
    """네이버로 나가는 요청의 연결을 재사용하는 `httpx.Client`(없으면 `None`).

    예전에는 요청마다 `httpx.get`으로 새 TLS 연결을 맺었다. 검색 → 상세 두 번이면 왕복마다
    핸드셰이크가 붙어 cold 진입이 3초를 넘겼다. 연결을 60초 재사용해 그 비용을 없앤다.
    `NAVER_PLACE_KEEPALIVE=0`이면 예전처럼 요청마다 새 연결(문제 생길 때 바로 되돌리는 스위치).
    """
    global _keepalive_client
    if os.environ.get("NAVER_PLACE_KEEPALIVE", "1").strip().lower() in {"0", "false", "off", "no"}:
        return None
    with _keepalive_lock:
        if _keepalive_client is None:
            try:
                _keepalive_client = httpx.Client(
                    timeout=TIMEOUT_SECONDS,
                    follow_redirects=True,
                    limits=httpx.Limits(max_connections=4, max_keepalive_connections=4, keepalive_expiry=60.0),
                )
            except Exception:  # noqa: BLE001 - 연결 풀이 없으면 예전처럼 요청마다 새 연결
                return None
        return _keepalive_client


def close_client() -> None:
    """테스트·앱 종료 시 연결 풀을 닫는다."""
    global _keepalive_client
    with _keepalive_lock:
        client, _keepalive_client = _keepalive_client, None
    if client is not None:
        try:
            client.close()
        except Exception:  # noqa: BLE001
            pass


def enabled() -> bool:
    """네이버 경로를 쓸지. 오프라인(테스트)이나 끄기 설정이면 요청을 내지 않는다."""
    if os.environ.get("GEOCODE_PROVIDER") == "offline":
        return False
    return os.environ.get("NAVER_PLACE_ENABLED", "1").strip().lower() not in {"0", "false", "off", "no"}


def last_reason() -> str:
    """마지막 실패 이유(캐시의 `fail_reason`·로그용). 가게 이름은 담지 않는다."""
    return _last_reason


def blocked() -> bool:
    return time.monotonic() < _blocked_until


def reset_block() -> None:
    """테스트·운영 점검용: 429로 멈춘 상태를 푼다."""
    global _blocked_until
    _blocked_until = 0.0


def _compact(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text)).casefold()


def _clean(text: object, limit: int = 400) -> str | None:
    if not isinstance(text, str):
        return None
    value = " ".join(text.split())
    return value[:limit] if value else None


def _number(value: object) -> float | int | None:
    if type(value) in {int, float}:
        return value
    if isinstance(value, str):
        try:
            return float(value.replace(",", ""))
        except ValueError:
            return None
    return None


def _positive_int(value: object) -> int | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return int(number)


def _minute(value: object) -> int | None:
    """`"11:30"` → 자정 기준 분(690). `"24:00"`은 1440."""
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r"(\d{1,2}):(\d{2})", value.strip())
    if not match:
        return None
    hour, minute = int(match[1]), int(match[2])
    if not 0 <= hour <= 24 or not 0 <= minute <= 59 or (hour == 24 and minute):
        return None
    return hour * 60 + minute


def _clock(minute: int | None) -> str:
    if minute is None:
        return ""
    return f"{minute // 60:02d}:{minute % 60:02d}"


def _price(text: object) -> int | None:
    """`"9,200원"` → 9200. `"시가"`·`"변동"`처럼 숫자가 없으면 None."""
    if not isinstance(text, str):
        return None
    value = unicodedata.normalize("NFKC", text).strip().removesuffix("원").strip()
    if not _PRICE.fullmatch(value):
        return None
    price = int(value.replace(",", ""))
    return price if 0 < price <= 1_000_000 else None


def thumbnail(url: object) -> str | None:
    """네이버 사진 원본 → `search.pstatic.net` 640px 썸네일(원본 2.3MB → 70KB).

    원본은 Referer 없이도 열리지만 크다. 썸네일 주소는 네이버 이미지 서버 호스트일 때만 만든다.
    """
    if not isinstance(url, str):
        return None
    target = url.strip()
    parts = urlsplit(target)
    if parts.scheme != "https" or (parts.hostname or "") not in _PHOTO_HOSTS:
        return None
    # 이미 썸네일 주소면 그대로 쓴다(두 번 감싸면 깨진 주소가 된다).
    if parts.hostname == "search.pstatic.net":
        return target if "src=" in (parts.query or "") else None
    return THUMBNAIL_URL.format(src=quote(target, safe=""))


def thumb_type(max_width: int) -> str:
    """요청 폭(px)에 맞는 네이버 썸네일 종류. 서버가 만들어 주는 값 중 가장 작은 것을 고른다."""
    for limit, name in THUMB_TYPES:
        if max_width <= limit:
            return name
    return THUMB_TYPES[-1][1]


def thumbnail_sized(url: object, max_width: int) -> str | None:
    """썸네일 주소의 `type`을 요청 폭에 맞춰 바꿔 준다(작은 카드는 작은 이미지로).

    `search.pstatic.net` 썸네일 주소가 아니면 `thumbnail()`과 같다.
    """
    base = thumbnail(url)
    if base is None or max_width >= 640:
        return base
    parts = urlsplit(base)
    if parts.hostname != "search.pstatic.net":
        return base
    query = [part for part in (parts.query or "").split("&") if part and not part.startswith("type=")]
    query.append(f"type={thumb_type(max_width)}")
    return f"{parts.scheme}://{parts.netloc}{parts.path}?{'&'.join(query)}"


def _fetch(url: str, params: dict[str, Any] | None = None) -> tuple[int, str] | None:
    """HTML 한 장. 429면 프로세스 전체를 잠시 멈추고 `None`."""
    global _blocked_until, _last_reason
    if blocked():
        _last_reason = "blocked"
        return None
    try:
        response = get_with_retry(
            url, params=params, headers=_HEADERS, timeout=TIMEOUT_SECONDS, attempts=RETRY_ATTEMPTS,
            client=_client(),
        )
    except httpx.TransportError:
        _last_reason = "transport_error"
        return None
    if response.status_code == 429:
        _blocked_until = time.monotonic() + BLOCK_COOLDOWN_SECONDS
        _last_reason = "throttled"
        _LOG.info("naver_place reason=throttled cooldown=%s", BLOCK_COOLDOWN_SECONDS)
        return None
    if response.status_code != 200:
        _last_reason = f"http_{response.status_code}"
        return None
    _last_reason = "ok"
    return response.status_code, response.text


def _state(html: str) -> dict[str, Any]:
    """HTML 안 `window.__APOLLO_STATE__ = {...};` JSON을 그대로 읽는다."""
    marker = html.find("window.__APOLLO_STATE__")
    if marker < 0:
        return {}
    brace = html.find("{", marker)
    if brace < 0:
        return {}
    try:
        value, _end = json.JSONDecoder().raw_decode(html[brace:])
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _ref(state: dict[str, Any], entry: object) -> dict[str, Any]:
    """Apollo 참조(`{"__ref": …}`)나 인라인 객체를 같은 모양으로 돌려준다."""
    if isinstance(entry, dict):
        key = entry.get("__ref")
        if isinstance(key, str):
            target = state.get(key)
            return target if isinstance(target, dict) else {}
        return entry
    return {}


def _detail_state(state: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """(placeDetail, PlaceDetailBase). 상세 GraphQL 결과가 없으면 빈 dict."""
    root = state.get("ROOT_QUERY")
    if not isinstance(root, dict):
        return {}, {}
    key = next((name for name in root if name.startswith("placeDetail(")), None)
    detail = root.get(key) if key else None
    base = next((value for name, value in state.items() if name.startswith("PlaceDetailBase:")), {})
    return (detail if isinstance(detail, dict) else {}), (base if isinstance(base, dict) else {})


# --------------------------------------------------------------------------- #
# 가게 id 찾기 (이름 + 주소 + 좌표 → 네이버 placeId)
# --------------------------------------------------------------------------- #
def _building_key(address: str) -> str:
    """도로명+건물번호만 남긴 비교 키. 앞의 시·도·시·군·구 표기와 뒤의 건물명·층·호는 버린다.

    네이버는 같은 건물을 `대전광역시 서구 대덕대로 243 광신빌딩 1층`처럼 등록하는데,
    카카오는 `대전 서구 대덕대로 243`으로 준다. 건물번호까지만 보면 같은 곳이다
    (2026‑12‑12 실서버에서 이 차이 때문에 사진·메뉴가 비던 곳 5~6곳). 시·도 이름도
    비교에서 뺀다 — 네이버가 행정 통합 이름(`전남광주통합특별시`)으로 적고 저장 주소는
    `광주`로 적으면, 같은 도로·건물번호인데도 키가 갈렸다(2026‑12‑14 실서버 실측).
    """
    match = _ROAD_PART.search(_without_province(address))
    return venue_address_key(match[1]) if match else ""


# 지점 표기 — 상호 비교에서 지워도 되는 꼬리말(다른 가게 이름을 붙이지 않게 명시한 것만).
# `반점`은 중식당 이름 끝에 오는 말(`윤차이 이문반점`)이지만 네이버는 같은 가게를 `이문본점`으로
# 적는다(2026‑12‑14 실서버). 두 글자 상호(`홍콩반점`)는 `_strip_branch`의 길이 조건이 지켜 준다.
_BRANCH_TAIL = re.compile(r"(?:본점|지점|별관|본관|신관|직영점|직영|분점|반점|제?\d+호점)$")
# 저장 이름이 후보 이름의 앞부분일 때 허용하는 꼬리말(예: `성심당` ↔ `성심당 본점`).
_BRANCH_REST = re.compile(r"(?:[가-힣0-9a-z]{0,10}점|별관|본관|신관|직영점|직영|분점|제?\d+호점)")
# 검색어를 짧게 만들 때 지우는 지점 표기(`성심당 DCC점` → `성심당`). 질의에만 쓴다.
_QUERY_BRANCH = re.compile(r"(?:본점|지점|별관|본관|신관|직영점|직영|분점|제?\d+호점|[가-힣A-Za-z0-9]{1,10}점)$")
_QUERY_SYMBOLS = re.compile(r"[&·,/\\+|_'\"()\[\]]+")


def _strip_branch(name: str) -> str:
    """상호 끝의 지점 표기를 지운 기본 상호(`원조태평소국밥본점` → `원조태평소국밥`)."""
    stripped = _BRANCH_TAIL.sub("", name)
    return stripped if len(stripped) >= 3 else name


def _drop_region(word: str) -> str:
    """낱말 앞에 붙은 지역 이름을 뗀다(`광주화정점` → `화정점`). 검색 질의에만 쓴다."""
    for region in _REGION_WORDS:
        if word.startswith(region) and len(word) > len(region):
            return word[len(region):]
    return word


def _search_queries(name: str, address: str = "") -> list[str]:
    """검색 질의 후보(첫 번째가 저장 이름 그대로, 그다음이 짧게 바꾼 것).

    네이버는 `원조태평소국밥 본점`처럼 지점명이 붙은 질의에 **0건**을 돌려주는 때가 있고,
    공공 상가데이터의 영업신고 상호는 브랜드 뒤에 메뉴를 붙여 길게 적는다
    (`찜의정석돼지김치찜` — 네이버는 `찜의정석`으로만 찾아 준다, 2026-12-13 실측). 그래서
    지점명 제거 → 특수문자 정리 → 핵심 상호 → **띄어쓰기 없는 긴 상호의 앞부분** 순으로
    몇 번만 더 물어본다(성공하면 더 묻지 않는다). 주소가 있으면 마지막에 **상호 + 도로명**과
    **지역 이름을 뺀 상호**도 물어본다 — 동·구가 상호에 섞여 들어온 글이나(`대전 중리동 맛집 …`)
    지점명이 붙은 질의에 0건이 오는 때를 건너뛰기 위해서다. 후보는 어느 질의든 주소·좌표·
    이름으로 다시 걸러 내므로(`_pick_from_query`) 질의를 바꾼다고 다른 가게가 붙지 않는다.
    """
    base = " ".join((name or "").split())
    queries: list[str] = [base] if base else []

    def add(value: str) -> None:
        value = " ".join(value.split())
        if len(value) >= 2 and value not in queries:
            queries.append(value)

    if base and " " in base:
        add(_QUERY_BRANCH.sub("", base))
    cleaned = _QUERY_SYMBOLS.sub(" ", queries[-1] if queries else base)
    add(cleaned)
    if cleaned:
        add(cleaned.split(" ")[0])
    # 브랜드+메뉴를 붙여 쓴 긴 상호(`찜의정석돼지김치찜`). 앞에서부터 6·4글자로 줄여 본다.
    # 후보는 주소·좌표로 다시 걸러 내므로(`_pick_from_query`) 짧은 질의가 곧 오매칭은 아니다.
    compact = cleaned.replace(" ", "")
    if base and " " not in base and len(compact) >= 6:
        for size in (6, 4):
            if len(compact) > size:
                add(compact[:size])
    if base and " " in base:
        # 지역 이름이 상호에 섞인 글(`댄싱컵 광주화정점` → `댄싱컵 화정점`)은 지역을 뺀 상호로 한 번 더.
        core = _strip_branch(base)
        regionless = " ".join(
            _drop_region(word) for word in core.split()
            if word not in _REGION_WORDS and not _PROVINCE_TOKEN.fullmatch(word)
        )
        if regionless and regionless != core:
            add(regionless)
    # 해시태그 하나가 통째로 이름이 된 글(`bd버거성수역점심저녁`·`bd버거맛집`)은 뒤에 붙은 동네·
    # 불용어를 떼어 낸 순수 상호로 한 번 더 물어본다(2026‑12‑14 실서버: 네이버 검색이 `bd버거`
    # 로만 가게를 찾아 주었다).
    pure = _strip_place_tail(base)
    if pure != base and len(pure) >= 3 and not _is_place_tail(pure):
        add(pure)
    if base and address:
        road = _road_name(address)
        # "싸인 상무대로916번길"처럼 상호+도로명으로 물으면 같은 이름의 다른 지점이
        # 100건 섞여 오는 흔한 상호(`싸인`·`퀴비`)도 한 곳으로 좁혀진다.
        if road:
            add(f"{_strip_branch(cleaned) if cleaned else base} {road}")
    return queries[:6]


def _coordinates(place: dict[str, Any]) -> tuple[float, float] | None:
    lat, lng = place.get("lat"), place.get("lng")
    if type(lat) in {int, float} and type(lng) in {int, float} and -90 <= lat <= 90 and -180 <= lng <= 180:
        return float(lat), float(lng)
    return None


def can_lookup(place: dict[str, Any]) -> bool:
    """사진·메뉴를 네이버에서 찾아볼 수 있는 장소인지: 이름 + (좌표 또는 주소).

    링크에서 담아 주소가 비어 있어도 좌표가 있으면 찾아본다(그전에는 주소가 없으면
    사진·메뉴를 아예 묻지 않아 상세 화면이 조용히 비었다).
    """
    if not enabled() or place.get("is_sample"):
        return False
    if not str(place.get("name") or "").strip():
        return False
    return _coordinates(place) is not None or bool(str(place.get("address") or "").strip())


def known_place_id(place: dict[str, Any]) -> str | None:
    """이미 네이버 장소로 저장한 가게는 조회 없이 바로 상세로 간다."""
    key = place.get("canonical_place_key")
    if isinstance(key, str) and key.startswith("naver:") and key[6:].isdigit():
        return key[6:]
    source = place.get("source_url")
    if isinstance(source, str):
        match = _NAVER_SOURCE.search(source)
        if match:
            return match[1]
    return None


def search_candidates(name: str, coordinates: tuple[float, float]) -> list[dict[str, Any]]:
    """`/place/list` 결과(최대 100건)를 정규화한 목록. 실패하면 빈 목록."""
    lat, lng = coordinates
    result = _fetch(SEARCH_URL, {"query": name, "x": f"{lng:.7f}", "y": f"{lat:.7f}"})
    if result is None:
        return []
    state = _state(result[1])
    return [
        value for key, value in state.items()
        if key.startswith("PlaceListBusinessesItem") and isinstance(value, dict)
    ]


def _name_matches(saved: str, candidate: str) -> bool:
    """상호 비교. 주소가 같은 후보에서만 쓰므로 지점 표기 정도의 차이는 받아 준다.

    예: 저장 "성심당" ↔ 네이버 "성심당 본점"(같은 도로명 주소). 서로 다른 가게 이름이
    한쪽의 앞부분일 뿐이면(`성심당` ↔ `성심당 시루케익 전문점`) 주소가 달라 후보에서 빠진다.
    """
    return _name_score(saved, candidate) > 0


# 상호 비교에서 흔한 꼬리말·머리말(지역·업종). 이 말만 남는다면 같은 가게로 본다.
_GENERIC_WORDS = frozenset({
    "본점", "지점", "분점", "직영점", "직영", "전문점", "별관", "본관", "신관", "호점", "점",
    "식당", "분식", "제과", "제과점", "베이커리", "카페", "커피", "맛집", "숍",
})
_REGION_WORDS = (
    "대전광역시", "서울특별시", "부산광역시", "대구광역시", "광주광역시", "인천광역시", "울산광역시",
    "대전", "서울", "부산", "대구", "광주", "인천", "울산", "세종",
)


# 상호 뒤에 이어 붙은 소개말·동네·거리 이름. 네이버 이름은 매장주가 쓴 소개말을 그대로 담기도
# 한다(`bd버거 성수역연무장길 점심저녁`). 해시태그 하나에 상호와 동네·불용어가 뭉쳐 있을 때도
# (`#bd버거성수역점심저녁`) 이 말들을 떼어 내야 순수 상호로 찾을 수 있다(2026‑12‑14 실서버).
_TAG_TAIL_WORDS = (
    "맛스타그램", "카페투어", "브이로그", "브런치", "웨이팅", "가성비", "인스타그램",
    "점심", "저녁", "런치", "디너", "야식", "맛집", "핫플", "데이트", "추천", "투어", "술집",
    "야경", "존맛", "인스타",
)
# 동네 이름 뒤에 오는 거리·역 이름(`성수역`, `연무장길`). 동네 이름 뒤에서만 떼어 낸다 —
# 아무 글자나 거리 이름으로 보면 상호 끝 글자까지 먹힌다(`성심당대전역` → `성심`).
_STREET_TAIL = re.compile(r"^[가-힣]{0,7}(?:번길|번지|거리|대로|길|로|역|동|가|읍|면|리)")
# 상호 뒤에 붙은 **건물·시설 이름**(`파리바게뜨 둔산점` ↔ `파리바게뜨 둔산타임월드점`).
# 지점명을 동네 이름만으로 적은 글도 네이버의 정식 상호로 찾기 위해서다. 건물 이름이
# 한 낱말로 끝날 때만 받아 준다 — 아무 글자나 받으면 다른 지점(`둔산3동점`)이 붙는다.
_BUILDING_TAIL = (
    "타워", "빌딩", "몰", "플라자", "프라자", "스퀘어", "백화점", "아울렛", "센터",
    "월드", "시티", "파크", "랜드", "마트", "스토어", "타운", "역사", "아파트", "캠퍼스",
    "터미널", "호텔", "프리미엄", "직영",
)
# 브랜드 뒤에 업종 낱말을 붙여 적은 이름(`BBQ` ↔ `BBQ치킨`). 같은 도로명 주소에서만 쓴다.
_BRAND_TAIL_WORDS = frozenset({
    "치킨", "커피", "카페", "피자", "버거", "분식", "호프", "주점", "술집", "국밥", "식당",
    "한식", "중식", "일식", "양식", "제과", "베이커리", "디저트", "떡집", "마라탕", "곱창",
    "삼겹살", "고기", "반점", "돈까스", "냉면", "칼국수", "쌀국수", "김밥", "토스트", "샌드위치",
})
# 저장할 때 흔히 쓰는 일반 지점 표기. 네이버는 여기에 동네 이름을 덧붙인다(`본점` ↔ `연남본점`).
_GENERIC_BRANCHES = frozenset({"본점", "지점", "분점", "직영점", "직영", "전문점", "호점"})
_AREA_TAIL_WORDS: tuple[str, ...] | None = None


def _area_tail_words() -> tuple[str, ...]:
    """꼬리에서 떼어 낼 동네·지역 이름(긴 말부터). 첫 호출 때 한 번만 만든다."""
    global _AREA_TAIL_WORDS
    if _AREA_TAIL_WORDS is None:
        words: set[str] = set(_REGION_WORDS) | set(_SHORT_PROVINCES) | set(_PROVINCE_LONG)
        words.update(geocode.ALIASES)
        for name in geocode.DISTRICT_NAMES:
            compact = name.replace(" ", "")
            words.add(compact)
            words.add(compact.removesuffix("동"))
        _AREA_TAIL_WORDS = tuple(sorted(words, key=len, reverse=True))
    return _AREA_TAIL_WORDS


def _is_place_tail(text: str) -> bool:
    """상호 뒤에 붙은 말이 동네·거리·소개말뿐인가(`성수역연무장길점심저녁` → True).

    이름 안에 상호일 수 있는 글자가 하나라도 남으면 False다(`우동야`·`역삼점`). 그래야
    `성심당` ↔ `성심당 우동야`(같은 건물 다른 가게)를 붙이지 않는다.
    """
    rest = text
    after_area = False
    while rest:
        if after_area:
            match = _STREET_TAIL.match(rest)
            if match:
                rest = rest[match.end():]
                after_area = False
                continue
        for word in _TAG_TAIL_WORDS:
            if rest.startswith(word):
                rest = rest[len(word):]
                after_area = False
                break
        else:
            for word in _area_tail_words():
                if len(word) >= 2 and rest.startswith(word):
                    rest = rest[len(word):]
                    after_area = True
                    break
            else:
                return False
    return True


def _strip_place_tail(name: str) -> str:
    """상호 뒤에 이어 붙은 동네·거리·소개말을 떼어 낸 순수 상호.

    `bd버거성수역점심저녁` → `bd버거`, `성심당대전역맛집` → `성심당`. 떼어 낼 것이 없으면
    이름 그대로 돌려준다.
    """
    compact = _compact(name)
    for size in range(2, len(compact)):
        head, tail = compact[:size], compact[size:]
        if _is_place_tail(tail):
            return head
    return name


def _strip_name_marks(name: str) -> str:
    """이름 끝의 소개말(`맛집`·`점심`…)과 지점 표기 `점`만 떼어 낸 모양.

    해시태그 하나가 통째로 이름이 된 글(`성심당대전역맛집`)을 네이버의 정식 상호
    (`성심당 대전역점`)와 같은 가게로 보기 위해서다. 이 두 가지만 떼므로 다른 가게
    이름이 남으면(`성심당` ↔ `성심당 우동야`) 여전히 다르다.
    """
    text = _compact(name)
    changed = True
    while changed and len(text) > 3:
        changed = False
        for word in _TAG_TAIL_WORDS:
            if text.endswith(word) and len(text) - len(word) >= 3:
                text = text[: -len(word)]
                changed = True
                break
        else:
            if text.endswith("점"):
                text = text[:-1]
                changed = True
    return text


def _without_ampersand(name: str) -> str:
    """`&`로 이어 붙인 업종·메뉴 낱말을 뗀 이름(`본 죽&비빔밥 대전둔산점` → `본 죽 대전둔산점`).

    네이버 상호는 같은 가게를 브랜드 뒤에 메뉴를 붙여 적는다(실측). 붙인 말을 뗀 이름이
    저장 이름과 같을 때만 같은 가게로 보므로 다른 가게가 붙지 않는다.
    """
    dropped = re.sub(r"&\S*", "", name)
    return " ".join(dropped.split()) or name


def _name_tokens(name: str) -> list[str]:
    """상호를 낱말로 나누고 흔한 꼬리말·머리말을 지운 핵심 낱말.

    `맛대맛 중리점` → [`맛대맛`], `대전 중리동 맛집 맛대맛` → [`맛대맛`],
    `오토오아시스 대전중리점` → [`오토오아시스`, `중리`].
    2글자 이하 낱말은 남기되, 판정에서는 "핵심 낱말"(3글자 이상)이 더 중요하다.
    """
    words = [
        word for word in re.split(r"[\s&·,/\\+|_'\"()\[\]]+", unicodedata.normalize("NFKC", name or ""))
        if word
    ]
    cleaned: list[str] = []
    for word in words:
        # 지점 표기·지역 이름이 한 낱말에 붙어 있는 경우(`대전중리점`)를 떼어 낸다.
        word = word.removesuffix("점") if len(word) > 2 else word
        for region in _REGION_WORDS:
            if word.startswith(region) and len(word) > len(region):
                word = word[len(region):]
                break
        if word.endswith(("동", "읍", "면", "리")) and len(word) <= 4:
            continue
        if word and word not in _GENERIC_WORDS:
            cleaned.append(word)
    return cleaned


def _name_score(saved: str, candidate: str) -> int:
    """두 상호가 같은 가게 이름인 정도: 4 같음, 3 꼬리말만 다름, 2 핵심 낱말이 같음, 0 다름.

    네이버 이름은 매장주가 직접 쓴 소개말이 섞이기도 한다(실측: `대전 중리동 맛집 맛대맛`).
    그래서 글자 그대로 비교하는 것 말고 **낱말 단위**로도 본다. 다만 남는 낱말이 다른 가게
    이름이면(`성심당` ↔ `성심당 시루케익 전문점`) 같은 가게로 보지 않는다.
    """
    if same_venue_name(saved, candidate):
        return 4
    # 지점 번호가 둘 다 있고 서로 다르면 다른 지점이다(`교촌치킨 둔산1호점` ↔ `…둔산2호점`).
    # 번호를 지운 상호가 같다는 이유로 다른 지점 사진을 붙이지 않게 여기서 먼저 끊는다.
    number_a, number_b = _branch_parts(saved)[1], _branch_parts(candidate)[1]
    if number_a is not None and number_b is not None and number_a != number_b:
        return 0
    a, b = _compact(saved), _compact(candidate)
    if not a or not b:
        return 0
    if a == b:
        return 4
    short, long = (a, b) if len(a) <= len(b) else (b, a)
    # 짧은 이름이 긴 이름의 앞부분이고 남는 말이 동네·거리·소개말뿐이면 같은 가게다
    # (`bd버거` ↔ `bd버거 성수역연무장길 점심저녁`). 남는 말에 상호일 수 있는 글자가 있으면
    # (`성심당` ↔ `성심당 우동야`) 붙이지 않는다.
    if len(short) >= 3 and long.startswith(short) and _is_place_tail(long[len(short):]):
        return 4
    # 양쪽에 해시태그 꼬리(동네·소개말)가 붙어 이름이 서로 다른 경우(`bd버거성수역점심저녁` ↔
    # `bd버거 성수역연무장길 점심저녁`). 꼬리를 떼어 낸 순수 상호가 같으면 같은 가게다.
    pure_a, pure_b = _compact(_strip_place_tail(saved)), _compact(_strip_place_tail(candidate))
    if len(pure_a) >= 3 and pure_a == pure_b and (pure_a != a or pure_b != b):
        return 4
    # 이름 끝의 소개말·지점 `점`만 다른 경우(`성심당대전역맛집` ↔ `성심당 대전역점`). 좌표·주소로
    # 한 곳이 정해졌을 때 이 한 글자들 때문에 사진이 비지 않게 한다.
    mark_a, mark_b = _strip_name_marks(saved), _strip_name_marks(candidate)
    if len(mark_a) >= 3 and mark_a == mark_b and (mark_a != a or mark_b != b):
        return 4
    # `&`로 이어 붙인 업종·메뉴 낱말만 다른 경우(`본죽 대전둔산점` ↔ `본 죽&비빔밥 대전둔산점`).
    amp_a, amp_b = _compact(_without_ampersand(saved)), _compact(_without_ampersand(candidate))
    if len(amp_a) >= 3 and amp_a == amp_b and (amp_a != a or amp_b != b):
        return 4
    # 남는 말이 "본점"·"대전역점"·"별관" 같은 지점 표기일 때만. "성심당 우동야"처럼 다른
    # 가게면 붙이지 않는다(같은 건물에 있는 다른 가게).
    rest = long[len(short):] if long.startswith(short) else ""
    if len(short) >= 2 and _BRANCH_REST.fullmatch(rest):
        return 3
    # 지점 표기를 지운 기본 상호가 같으면 같은 가게(`원조태평소국밥 본점` ↔ `원조태평소국밥별관`).
    # `전문점`·`우동야`처럼 업종·다른 메뉴 이름은 지우지 않으므로 다른 가게에 붙지 않는다.
    base_a, base_b = _strip_branch(a), _strip_branch(b)
    if base_a == base_b and len(base_a) >= 3 and (base_a != a or base_b != b):
        return 4
    # 짧은 쪽이 긴 쪽의 **띄어쓰기 없는 앞부분**이면 같은 브랜드다(공공 상가데이터는
    # `찜의정석돼지김치찜`처럼 브랜드 뒤에 메뉴를 붙여 적고, 네이버는 `찜의정석`으로 적는다).
    # 띄어 쓴 다른 낱말이 붙으면(`성심당 우동야`) 다른 가게일 수 있어 붙이지 않는다.
    raw_a, raw_b = " ".join(saved.split()), " ".join(candidate.split())
    raw_short, raw_long = (raw_a, raw_b) if len(a) <= len(b) else (raw_b, raw_a)
    rest_raw = raw_long[len(raw_short):]
    if len(_compact(raw_short)) >= 3 and raw_long.startswith(raw_short) and rest_raw and " " not in rest_raw:
        return 2
    # 낱말 단위: 한쪽 낱말이 모두 다른 쪽에 들어 있고, 남는 낱말이 2글자 이하이거나 흔한 말일 때.
    tokens_a, tokens_b = _name_tokens(saved), _name_tokens(candidate)
    if not tokens_a or not tokens_b:
        return 0
    short_tokens, long_tokens = (tokens_a, tokens_b) if len(a) <= len(b) else (tokens_b, tokens_a)
    core = [token for token in short_tokens if len(_compact(token)) >= 3]
    if not core:
        return 0
    other = _compact(" ".join(long_tokens))
    if not all(_compact(token) in other for token in core):
        return 0
    leftover = [token for token in long_tokens if not any(_compact(token) in _compact(part) for part in short_tokens)]
    if all(len(_compact(token)) <= 2 for token in leftover):
        return 2
    # 낱말 순서만 바뀐 같은 이름(`성심당 롯데백화점 대전점` ↔ `성심당롯데대전점 백화점`).
    # 글자 짜임새가 완전히 같아야 하므로 짧은 이름에는 쓰지 않는다.
    if len(a) >= 5 and sorted(a) == sorted(b):
        return 2
    # 아래 두 판정은 **같은 도로명 주소의 후보**에만 쓰인다(find_place_id 가 주소를 먼저 맞춘다).
    # 그래서 이름 한 낱말 차이를 조금 넓게 받아도 다른 가게가 붙지 않는다.
    #
    # 1) 브랜드 뒤에 업종 낱말을 붙인 이름(`BBQ 패밀리타운점` ↔ `BBQ치킨 패밀리타운점`).
    # 2) 저장 쪽이 일반 지점 표기일 때 네이버가 동네를 덧붙인 이름(`삼국정 본점` ↔ `삼국정 연남본점`).
    if _same_brand_with_extra_word(saved, candidate):
        return 3
    if _same_core_with_named_branch(saved, candidate):
        return 3
    return 0


# 시·도 긴 이름 → 짧은 이름(주소 비교에서 같은 곳으로 접는다).
_PROVINCE_LONG = {
    "서울특별시": "서울", "부산광역시": "부산", "대구광역시": "대구", "인천광역시": "인천",
    "광주광역시": "광주", "대전광역시": "대전", "울산광역시": "울산", "세종특별자치시": "세종",
    "경기도": "경기", "강원특별자치도": "강원", "강원도": "강원",
    "충청북도": "충북", "충청남도": "충남", "전북특별자치도": "전북", "전라북도": "전북",
    "전라남도": "전남", "경상북도": "경북", "경상남도": "경남", "제주특별자치도": "제주",
}
# 시·도 표기는 주소 비교에서 통째로 뺀다. 저장 주소는 `광주`, 네이버는 `전남광주통합특별시`처럼
# 같은 곳을 다른 이름으로 적고(2026‑12‑14 실서버 실측), 행정 통합 이름은 목록에 넣어 두면
# 또 바뀐다. `_PROVINCE_TOKEN`은 목록에 없는 새 시·도 이름(`…특별시`·`…광역시`·`…도`)도 잡는다.
_SHORT_PROVINCES = frozenset(_PROVINCE_LONG.values())
_PROVINCE_TOKEN = re.compile(r"[가-힣]{2,12}(?:특별시|광역시|특별자치시|특별자치도|도)$")


def _without_province(address: str) -> str:
    """주소 앞의 시·도 낱말을 뗀 나머지(`전남광주통합특별시 서구 풍금로 25` → `서구 풍금로 25`).

    시·도가 없는 주소(`동계천로 143-5 1층`)는 그대로 둔다.
    """
    text = re.sub(r"^대한민국[,\s]+", "", unicodedata.normalize("NFKC", address or "").strip())
    province, space, rest = text.partition(" ")
    if space and province and (province in _SHORT_PROVINCES or _PROVINCE_TOKEN.fullmatch(province)):
        return rest
    return text


def _road_name(address: str) -> str:
    """주소에서 도로명만(`상무대로916번길 8` → `상무대로916번길`). 없으면 빈 문자열."""
    match = _ROAD_PART.search(_without_province(address))
    return re.sub(r"\s*\d{1,5}(?:-\d{1,5})?$", "", match[1]).strip() if match else ""


def _districts(address: str) -> set[str]:
    """주소의 시·군·구 낱말(`전남광주통합특별시 서구 풍금로 25` → `{서구}`)."""
    return {
        word for word in _without_province(address).split()
        if len(word) >= 2 and word.endswith(("시", "군", "구"))
    }
# 층·호 표기는 주소 비교에서 의미가 없다(`…84 1층` ↔ `…84`).
_FLOOR_NOISE = re.compile(r"(?:지하\s*)?\d{1,3}\s*층|\d{1,4}\s*호")
_ROAD_NUMBER = re.compile(r"(?:로|길)\s*\d")
_PAREN = re.compile(r"\([^)]*\)")


def _address_signature(address: str) -> str:
    """주소 비교용 서명: 시·도 이름을 짧게, 층·호·괄호·띄어쓰기를 지운다.

    `대전 대덕구 계족로 489번길 84` 와 `대전광역시 대덕구 계족로489번길 84 1층` 은
    같은 가게다(2026-12-12 실서버에서 두 표기가 갈려 사진·메뉴가 비던 원인).
    """
    text = _without_province(address)
    text = _PAREN.sub("", _FLOOR_NOISE.sub("", text))
    text = re.sub(r"\s+", "", text).casefold()
    for long_name, short_name in _PROVINCE_LONG.items():
        if text.startswith(long_name):
            text = short_name + text[len(long_name):]
            break
    return text


def _address_matches(saved: str, candidate: str) -> bool:
    """저장한 주소와 네이버 후보 주소가 같은 곳인지(띄어쓰기·층·건물명·시도 표기 무시).

    1) 서명이 같거나 한쪽이 다른 쪽의 앞부분 + 번길·번지 숫자면 같은 주소.
    2) 아니면 **도로명 + 건물번호**까지만 비교한다. 네이버가 뒤에 `광신빌딩 1층`,
       `1,2층`, `수정빌딩 4층`, `지상 1층`, `대전역사 2F`를 붙여도 같은 건물이다.
       건물번호가 다르면(`계족로489번길 84` ↔ `90`) 여전히 다른 곳으로 본다.
       도로명이 같아도 시·군·구가 둘 다 적혀 있는데 서로 다르면 다른 곳이다(같은 도로명이
       다른 구에도 있다) — 좌표가 400m 안이어도 다른 동네일 수 있어 이 확인을 남긴다.
    """
    left, right = _address_signature(saved), _address_signature(candidate)
    if left and right:
        if left == right:
            return True
        short, long = (left, right) if len(left) <= len(right) else (right, left)
        # 남는 말이 번길·번지 숫자일 때만 같은 주소로 본다(저장 주소에 번길이 빠졌을 때).
        # 건물번호만 다른 곳(`대덕대로 243` ↔ `2430`)은 같은 주소가 아니다.
        if long.startswith(short) and re.fullmatch(r"(?:번길|번지)\d{0,5}", long[len(short):]):
            return True
    saved_key, candidate_key = _building_key(saved), _building_key(candidate)
    if not saved_key or saved_key != candidate_key:
        return False
    saved_districts, candidate_districts = _districts(saved), _districts(candidate)
    return not (saved_districts and candidate_districts and not saved_districts & candidate_districts)


def _candidate_address(candidate: dict[str, Any]) -> str:
    value = candidate.get("fullAddress") or candidate.get("roadAddress") or candidate.get("address")
    return value if isinstance(value, str) else ""


# 지점 번호(`1호점`·`제2호점`). 같은 번호의 지점은 같은 가게로 볼 수 있는 단서다.
_BRANCH_NUMBER = re.compile(r"제?(\d{1,3})\s*호점$")


def _branch_parts(name: str) -> tuple[str, int | None]:
    """상호에서 지점 표기를 띤 핵심과 지점 번호(`차백도 부산1호점` → (`차백도부산`, 1))."""
    text = _compact(name)
    number = None
    match = _BRANCH_NUMBER.search(text)
    if match:
        number = int(match[1])
        text = text[: match.start()]
    return (_BRANCH_TAIL.sub("", text) or text), number


def _raw_name_parts(name: str) -> tuple[list[str], list[str]]:
    """상호를 (핵심 낱말들, 지점 표기 낱말들)로 나눈다. 지점 표기는 `점`으로 끝나는 낱말이다."""
    words = [word for word in unicodedata.normalize("NFKC", name or "").split() if word]
    branches = [_compact(word) for word in words if _compact(word).endswith("점") and len(_compact(word)) <= 12]
    cores = [_compact(word) for word in words if _compact(word) not in set(branches)]
    return cores, branches


def _same_brand_with_extra_word(saved: str, candidate: str) -> bool:
    """지점 표기는 같고 브랜드 낱말 하나에만 업종 말이 붙은 이름인가.

    `BBQ 패밀리타운점` ↔ `BBQ치킨 패밀리타운점`. 지점 이름이 다르면(`…패밀리타운점` ↔ `…강남점`)
    이 규칙을 쓰지 않는다 — 다른 지점일 수 있다.
    """
    cores_a, branches_a = _raw_name_parts(saved)
    cores_b, branches_b = _raw_name_parts(candidate)
    if not cores_a or not cores_b or branches_a != branches_b:
        return False
    if len(cores_a) != len(cores_b):
        return False
    differs = [(x, y) for x, y in zip(cores_a, cores_b, strict=True) if x != y]
    if len(differs) != 1:
        return False
    first, second = differs[0]
    short, long = (first, second) if len(first) < len(second) else (second, first)
    if len(short) < 2 or not long.startswith(short):
        return False
    return long[len(short):] in _BRAND_TAIL_WORDS


def _same_core_with_named_branch(saved: str, candidate: str) -> bool:
    """핵심 낱말은 같고, 저장한 지점 표기를 네이버가 동네 이름으로 늘여 쓴 이름인가.

    `삼국정 본점` ↔ `삼국정 연남본점`. 저장한 지점 표기가 일반 표기(본점·지점…)이고 후보 지점이
    그 표기로 끝날 때만 받아 준다(`본점` ↔ `2호점`처럼 번호가 다르면 붙이지 않는다).
    """
    cores_a, branches_a = _raw_name_parts(saved)
    cores_b, branches_b = _raw_name_parts(candidate)
    if not cores_a or cores_a != cores_b:
        return False
    if len(branches_a) > 1 or len(branches_b) > 1:
        return False
    branch_a = branches_a[0] if branches_a else None
    branch_b = branches_b[0] if branches_b else None
    if branch_a is None or branch_b is None or branch_a == branch_b or branch_a not in _GENERIC_BRANCHES:
        return False
    return branch_b.endswith(branch_a) and len(branch_b) > len(branch_a)


def _is_building_extra(extra: str) -> bool:
    """이름 끝에 더 붙은 말이 건물·시설 이름인가(`타임월드점` → True, `3동점` → False)."""
    text = extra[:-1] if extra.endswith("점") else extra
    return len(text) >= 2 and text.endswith(_BUILDING_TAIL)


def _same_branch_number(saved: str, candidate: str) -> bool:
    """두 이름의 지점 번호가 **둘 다 있고 같을** 때만 True(`…1호점` ↔ `…서면1호점`)."""
    saved_number = _branch_parts(saved)[1]
    return saved_number is not None and saved_number == _branch_parts(candidate)[1]


def _variant_name_score(
    saved: str,
    candidate: str,
    *,
    same_address: bool,
    distance: float | None,
    context: str,
    category: str,
) -> int:
    """지점명·수식어만 다른 같은 가게인 정도(3). 확실한 단서가 있을 때만 붙인다.

    - 같은 번호의 지점인데 동네 이름이 더 붙은 이름: `차백도 부산1호점` ↔ `차백도 부산서면1호점`.
      더 붙은 동네 이름이 저장한 지역·주소에 있어야 한다(다른 동네 지점을 붙이지 않는다).
    - 업종·메뉴 수식어가 뒤에 붙은 이름: `남도항아리` ↔ `남도항아리보쌈`. 같은 주소이거나
      100m 안이고, 수식어가 후보 업종이나 저장 지역에 있어야 한다.
    """
    core_saved, _ = _branch_parts(saved)
    core_candidate, _ = _branch_parts(candidate)
    # 지점 `점`·소개말이 붙은 차이(`파리바게뜨 둔산점` ↔ `파리바게뜨 둔산타임월드점`)를
    # 비교할 수 있게 끝의 표기만 떼어 낸다.
    core_saved, core_candidate = _strip_name_marks(core_saved), _strip_name_marks(core_candidate)
    if not core_saved or not core_candidate or core_saved == core_candidate:
        return 0
    short, long = (
        (core_saved, core_candidate) if len(core_saved) <= len(core_candidate) else (core_candidate, core_saved)
    )
    if len(short) < 2 or not long.startswith(short):
        return 0
    extra = long[len(short):]
    if len(extra) < 2:
        return 0
    if _same_branch_number(saved, candidate) and extra in context:
        return 3
    near = same_address or (distance is not None and distance <= _SAME_VENUE_RADIUS_M)
    if near and (extra in context or extra in _compact(category)):
        return 3
    # 지점명을 동네 이름만 적어 네이버의 건물 이름이 더 붙은 이름(`파리바게뜨 둔산점` ↔
    # `파리바게뜨 둔산타임월드점`). 100m 안에 그 가게 하나뿐일 때만이다.
    if near and _is_building_extra(extra):
        return 3
    return 0


def find_place_id(place: dict[str, Any]) -> str | None:
    """상호가 맞는 네이버 장소 한 곳을 고른다(모호하면 None). 좌표가 없으면 검색이 빈다.

    주소는 두 단계로 본다.
    1) 저장한 주소와 **같은 주소**인 후보(띄어쓰기·층·건물명 표기 차이는 무시).
    2) 1)이 없으면 **같은 이름이 100m 안에 한 곳뿐**일 때 그 후보.
       링크에서 담아 주소가 지번·부분 표기이거나 아예 없는 장소도 사진·메뉴를 보여 주기 위해서다.
       (예전에는 도로명 주소가 없으면 곧바로 포기해 사진·메뉴가 조용히 비었다.)
    이름은 지점명·수식어 차이를 조금 받아 준다(`_variant_name_score`): 같은 번호의 지점인데
    동네 이름이 더 붙었거나(`부산1호점` ↔ `부산서면1호점`), 업종·메뉴 수식어가 붙은 정도
    (`남도항아리` ↔ `남도항아리보쌈`)다. 그때도 400m 안에 그 가게 하나뿐일 때만 고른다.
    저장 이름 그대로의 질의가 아무것도 못 고르면 `_search_queries`의 짧은 질의로 한두 번 더
    물어본다(네이버가 지점명이 붙은 질의에 0건을 돌려주는 때가 있다).
    """
    global _last_reason
    name = " ".join(str(place.get("name") or "").split())
    address = str(place.get("address") or "").strip()
    region = " ".join(str(place.get("region") or "").split())
    coordinates = _coordinates(place)
    if not name or coordinates is None:
        _last_reason = "no_coordinates"
        return None

    chosen, reason = _pick_from_query(name, name, address, coordinates, region)
    if chosen is not None:
        return chosen
    # 질의를 짧게·다르게 바꿔 몇 번만 더 물어본다(`원조태평소국밥 본점` → `원조태평소국밥`,
    # `싸인` → `싸인 상무대로916번길`). 429로 멈춘 상태면 더 두드리지 않는다.
    for query in _search_queries(name, address)[1:]:
        if blocked():
            break
        chosen, reason = _pick_from_query(query, name, address, coordinates, region)
        if chosen is not None:
            return chosen
    _last_reason = reason
    return None


def _pick_from_query(
    query: str, saved_name: str, address: str, coordinates: tuple[float, float], region: str = "",
) -> tuple[str | None, str]:
    """질의 한 번으로 (고른 네이버 id, 이유). 후보를 고르지 못하면 id는 `None`.

    같은 주소에 여러 후보가 있으면 **이름이 더 잘 맞는 쪽**을 고른다. 예전에는 이름이 조금만
    맞아도 모두 후보로 두고 하나뿐일 때만 골라서, 큰 병원처럼 건물 안에 딸린 시설(`…신관`,
    `…푸드코트점`)이 같이 검색되면 아무것도 고르지 못했다(2026-12-13 실측).
    """
    candidates: list[tuple[dict[str, Any], bool, float | None, int]] = []
    # 지점명·수식어 판정에 쓰는 단서 — 저장한 지역과 주소에 적힌 동네 이름.
    context = _compact(region) + _compact(_without_province(address))
    for candidate in search_candidates(query, coordinates):
        place_id = str(candidate.get("id") or "")
        display = candidate.get("name")
        if not place_id.isdigit() or not isinstance(display, str):
            continue
        cand_lat, cand_lng = _number(candidate.get("y")), _number(candidate.get("x"))
        has_coords = type(cand_lat) in {int, float} and type(cand_lng) in {int, float}
        distance = (
            distance_meters(coordinates[0], coordinates[1], cand_lat, cand_lng) if has_coords else None
        )
        if distance is not None and distance > _MATCH_RADIUS_M:
            continue
        same_address = bool(address) and _address_matches(address, _candidate_address(candidate))
        score = _name_score(saved_name, display)
        if not score:
            score = _variant_name_score(
                saved_name, display,
                same_address=same_address, distance=distance, context=context,
                category=str(candidate.get("category") or ""),
            )
        if not score:
            continue
        candidates.append((candidate, same_address, distance, score))

    by_address = [item for item in candidates if item[1]]
    if by_address:
        best = max(item[3] for item in by_address)
        top = [item for item in by_address if item[3] == best]
        # 같은 주소·같은 정도로 맞는 후보가 여럿이면(큰 병원 건물 안 시설) 이름이 저장한 이름과
        # 가장 가까운 곳 → 짧은 곳 → 가까운 곳 순으로 고른다.
        saved_compact = _compact(saved_name)

        def rank(item: tuple[dict[str, Any], bool, float | None, int]) -> tuple[Any, ...]:
            compact = _compact(str(item[0].get("name") or ""))
            return (
                compact != saved_compact,
                max(0, len(compact) - len(saved_compact)),
                item[2] is None,
                item[2] if item[2] is not None else 0.0,
            )

        top.sort(key=rank)
        if len(top) == 1 or rank(top[0]) < rank(top[1]):
            return str(top[0][0]["id"]), "matched"
        return None, "ambiguous_match"
    # 저장한 주소가 도로명 주소면, 주소가 맞는 후보가 없을 때 다른 지점을 붙이지 않는다.
    # (같은 이름이 100m 안에 있다는 것만으로 고르면 옆 건물 다른 지점의 사진이 붙는다.)
    if _ROAD_NUMBER.search(_address_signature(address)):
        return None, "no_match"
    # 지번·부분 표기이거나 주소가 없는 저장만 이름 + 좌표(100m)로 한 곳을 고른다.
    near = [
        item for item in candidates
        if item[2] is not None and item[2] <= _SAME_VENUE_RADIUS_M
    ]
    if len(near) == 1:
        return str(near[0][0]["id"]), "matched"
    # 이름이 사실상 같은데(동네·소개말만 더 붙은 `bd버거` ↔ `bd버거 성수역연무장길 점심저녁`)
    # 좌표가 400m 안에 그 하나뿐이면 고른다. 링크에서 담은 좌표는 동네 중심으로 찍히기도 한다.
    same_name = [item for item in candidates if item[3] == 4 and item[2] is not None]
    if len(same_name) == 1:
        return str(same_name[0][0]["id"]), "matched"
    # 같은 번호의 지점이 하나뿐이면( `부산1호점` ↔ `부산서면1호점` ) 그 지점으로 본다.
    branch_like = [
        item for item in candidates
        if item[2] is not None and _same_branch_number(saved_name, str(item[0].get("name") or ""))
    ]
    if len(branch_like) == 1:
        return str(branch_like[0][0]["id"]), "matched"
    return None, "ambiguous_match" if near or same_name or branch_like else "no_match"


# --------------------------------------------------------------------------- #
# 상세 → 정규화(사진·메뉴·영업시간)
# --------------------------------------------------------------------------- #
def _photos(detail: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    photos: list[dict[str, Any]] = []
    seen: set[str] = set()

    def add(url: object, *, source: object = None, width: object = None, height: object = None) -> None:
        if len(photos) >= PHOTO_LIMIT:
            return
        thumb = thumbnail(url)
        if thumb is None or thumb in seen:
            return
        seen.add(thumb)
        item: dict[str, Any] = {"url": thumb, "source": source if isinstance(source, str) else None}
        size = (_positive_int(width), _positive_int(height))
        if size[0] and size[1]:
            item["width"], item["height"] = size
        photos.append(item)

    top = detail.get("topPhotos") if isinstance(detail.get("topPhotos"), dict) else {}
    items = [_ref(state, entry) for entry in top.get("items") or []]
    # 가게가 직접 올린 사진(business)을 먼저. 영상(clip)은 한 장의 사진이 아니라 뺀다.
    items.sort(key=lambda item: 0 if item.get("mediaSource") == "business" else 1)
    for item in items:
        if item.get("mediaFormat") not in {None, "image"}:
            continue
        add(item.get("originalUrl"), source=item.get("mediaSource"), width=item.get("width"), height=item.get("height"))
    if not photos:
        images = detail.get("images") if isinstance(detail.get("images"), dict) else {}
        for entry in images.get("images") or []:
            item = _ref(state, entry)
            add(item.get("origin"), source="place", width=item.get("width"), height=item.get("height"))
    for entry in detail.get("menuImages") or []:
        item = _ref(state, entry)
        add(item.get("imageUrl"), source="menu")
    total = _positive_int(top.get("total")) or _positive_int(
        (detail.get("images") or {}).get("total") if isinstance(detail.get("images"), dict) else None,
    )
    return {"items": photos, "total": total}


def _menus(detail: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    block = detail.get("placeMenus") if isinstance(detail.get("placeMenus"), dict) else {}
    menus: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in block.get("items") or []:
        item = _ref(state, entry)
        name = _clean(item.get("name"), 60)
        if not name:
            continue
        key = _compact(name)
        if key in seen:
            continue
        seen.add(key)
        price_info = item.get("price") if isinstance(item.get("price"), dict) else {}
        price_text = _clean(price_info.get("displayText"), 20)
        menus.append({
            "name": name,
            "price": _price(price_text),
            "price_text": price_text,
            "description": _clean(item.get("description"), 200),
            "image": thumbnail(item.get("thumbnailUrl")),
        })
    return {
        "items": menus,
        "updated_at": _clean(block.get("updatedAt"), 20),
        "total": _positive_int(block.get("menuCount")),
    }


def _hours(detail: dict[str, Any]) -> dict[str, Any] | None:
    rows: list[dict[str, Any]] = []
    status_label: str | None = None
    for group in detail.get("newBusinessHours") or []:
        if not isinstance(group, dict):
            continue
        description = group.get("businessStatusDescription")
        if isinstance(description, dict) and status_label is None:
            status_label = _clean(description.get("description"), 40)
        rows.extend(row for row in group.get("businessHours") or [] if isinstance(row, dict))
    if not rows:
        return None

    periods: list[dict[str, Any]] = []
    breaks: dict[str, list[list[int]]] = {}
    last_order: dict[str, list[str]] = {}
    notes: dict[str, str] = {}
    day_windows: dict[int, list[tuple[int, int]]] = {}
    for row in rows:
        day = _DAY_INDEX.get(str(row.get("day") or "").strip())
        if day is None:
            continue
        note = _clean(row.get("description"), 60)
        if note:
            notes[str(day)] = note
        times = [
            item.get("time") for item in row.get("lastOrderTimes") or []
            if isinstance(item, dict) and isinstance(item.get("time"), str)
        ]
        if times:
            last_order[str(day)] = times[:2]
        hours_rows: list[list[int]] = []
        for item in row.get("breakHours") or []:
            if not isinstance(item, dict):
                continue
            start, end = _minute(item.get("start")), _minute(item.get("end"))
            if start is not None and end is not None and end > start:
                hours_rows.append([start, end])
        if hours_rows:
            breaks[str(day)] = hours_rows
        working = row.get("businessHours") if isinstance(row.get("businessHours"), dict) else {}
        start, end = _minute(working.get("start")), _minute(working.get("end"))
        if start is None or end is None or end == start:
            continue
        # 자정을 넘기는 영업(18:00–02:00)은 닫는 요일을 다음 날로 둔다.
        close_day = (day + 1) % 7 if end < start else day
        periods.append({"open_day": day, "open_minute": start, "close_day": close_day, "close_minute": end})
        day_windows.setdefault(day, []).append((start, end))

    if not periods:
        return None
    descriptions: list[str] = []
    for day in (1, 2, 3, 4, 5, 6, 0):
        windows = day_windows.get(day)
        if not windows:
            descriptions.append(notes.get(str(day)) or "휴무")
            continue
        text = ", ".join(f"{_clock(start)}–{_clock(end)}" for start, end in windows)
        extras: list[str] = []
        day_breaks = breaks.get(str(day))
        if day_breaks:
            extras.append("브레이크 " + ", ".join(f"{_clock(start)}–{_clock(end)}" for start, end in day_breaks))
        if last_order.get(str(day)):
            extras.append("라스트오더 " + ", ".join(last_order[str(day)]))
        descriptions.append(f"{text} ({', '.join(extras)})" if extras else text)
    return {
        "periods": periods,
        "weekday_descriptions": descriptions,
        "breaks": breaks,
        "last_order": last_order,
        "status_label": status_label,
    }


def _normalize(place_id: str, detail: dict[str, Any], base: dict[str, Any], state: dict[str, Any]) -> dict[str, Any]:
    coordinate = base.get("coordinate") if isinstance(base.get("coordinate"), dict) else {}
    latitude, longitude = _number(coordinate.get("y")), _number(coordinate.get("x"))
    rating = _number(base.get("visitorReviewsScore"))
    review_count = _positive_int(base.get("visitorReviewsTotal"))
    source_url = DETAIL_URL.format(place_type="restaurant", place_id=place_id)
    photos = _photos(detail, state)
    photos["place_id"] = place_id
    photos["source_url"] = source_url
    menus = _menus(detail, state)
    menus["source_url"] = source_url
    hours = _hours(detail)
    return {
        "place_id": place_id,
        "name": _clean(base.get("name"), 80),
        "category": _clean(base.get("category"), 40),
        "road_address": _clean(base.get("roadAddress"), 200),
        "address": _clean(base.get("address"), 200),
        "latitude": float(latitude) if type(latitude) in {int, float} and -90 <= latitude <= 90 else None,
        "longitude": float(longitude) if type(longitude) in {int, float} and -180 <= longitude <= 180 else None,
        "phone": _clean(base.get("phone"), 30),
        "rating": float(rating) if type(rating) in {int, float} and 0 < rating <= 5 else None,
        "review_count": int(review_count) if review_count else None,
        "description": _clean(detail.get("description"), 300),
        "source_url": source_url,
        "photos": photos,
        "menus": menus,
        "hours": hours,
    }


def detail(place_id: str, *, place_type: str = "restaurant") -> dict[str, Any] | None:
    """네이버 상세 1회 → 정규화한 가게 자료. 없거나 막히면 `None`."""
    global _last_reason
    if not place_id.isdigit():
        _last_reason = "invalid_place_id"
        return None
    for current in dict.fromkeys((place_type, "restaurant", "place")):
        result = _fetch(DETAIL_URL.format(place_type=current, place_id=place_id))
        if result is None:
            return None
        state = _state(result[1])
        parsed, base = _detail_state(state)
        if parsed:
            return _normalize(place_id, parsed, base, state)
    _last_reason = "no_place_detail"
    _LOG.info("naver_place reason=no_place_detail")
    return None


def lookup_label(caption: str, latitude: float, longitude: float) -> dict[str, Any] | None:
    """지도 이름표(상호) + 좌표 → 네이버 가게(사진·메뉴·영업시간 포함). 없으면 `None`.

    지도에서 이름표를 눌렀는데 공공 상가데이터에 그 가게가 없으면, 화면에는 이름·주소만
    있고 사진·메뉴가 통째로 비었다(2026-12-13 실서버: 대전 이름표 1,523곳 중 27%가 그랬다).
    지도 이름표는 대개 네이버 지도의 상호와 같으므로, **이름 + 좌표**로 네이버에서 바로 찾는다
    (주소가 없어도 100m 안에 같은 이름이 한 곳뿐이면 고른다 — `find_place_id`).
    """
    place = {"name": " ".join((caption or "").split()), "address": "", "lat": latitude, "lng": longitude}
    if not can_lookup(place):
        return None
    place_id = find_place_id(place)
    if place_id is None:
        return None
    return detail(place_id)


def resolve(place: dict[str, Any]) -> dict[str, Any] | None:
    """저장한 가게 → 네이버 자료. 이미 네이버 장소면 검색 없이 상세만 읽는다."""
    global _last_reason
    if not enabled():
        _last_reason = "disabled"
        return None
    place_id = known_place_id(place)
    if place_id is None:
        place_id = find_place_id(place)
    if place_id is None:
        _LOG.info("naver_place reason=%s", _last_reason)
        return None
    venue = detail(place_id)
    if venue is None:
        _LOG.info("naver_place reason=%s", _last_reason)
    return venue


def menu_as_of(value: object) -> str:
    """네이버 메뉴 갱신일(`26.11.22`) → ISO 날짜. 못 읽으면 오늘."""
    match = re.fullmatch(r"(\d{2})\.(\d{2})\.(\d{2})", str(value or "").strip())
    if not match:
        return date.today().isoformat()
    year, month, day = (int(part) for part in match.groups())
    return f"20{year:02d}-{month:02d}-{day:02d}"


def opening_hours(hours: dict[str, Any] | None, *, fetched_at: str) -> dict[str, Any] | None:
    """네이버 영업시간 → 앱이 쓰는 `opening_hours` 모양(Google 경로와 같은 필드).

    `{"absent": True}`는 "네이버에 영업시간이 없음"을 캐시에 담아 둔 표식이다(배지 없음).
    """
    if not isinstance(hours, dict) or hours.get("absent") or not hours.get("periods"):
        return None
    return {
        "source": "naver_place",
        "fetched_at": fetched_at,
        "business_status": None,
        "open_now": None,
        "utc_offset_minutes": 540,
        "periods": hours["periods"],
        "current_periods": None,
        "weekday_descriptions": hours.get("weekday_descriptions"),
    }


# --------------------------------------------------------------------------- #
# 사진 바이트(예전 앱이 쓰는 `/venue-photos/{token}/image` 경로)
# --------------------------------------------------------------------------- #
def _image_cache_get(key: tuple[str, int]) -> tuple[bytes, str] | None:
    entry = _image_cache.get(key)
    if entry is None:
        return None
    stored_at, data, mime = entry
    if time.time() - stored_at > IMAGE_CACHE_TTL_SECONDS:
        _image_cache.pop(key, None)
        return None
    return data, mime


def _image_cache_put(key: tuple[str, int], data: bytes, mime: str) -> None:
    global _image_cache_bytes
    previous = _image_cache.get(key)
    if previous is not None:
        _image_cache_bytes -= len(previous[1])
    _image_cache[key] = (time.time(), data, mime)
    _image_cache_bytes += len(data)
    while _image_cache and (len(_image_cache) > IMAGE_CACHE_MAX_ITEMS or _image_cache_bytes > _IMAGE_CACHE_MAX_BYTES):
        oldest = next(iter(_image_cache))
        _image_cache_bytes -= len(_image_cache.pop(oldest)[1])


def clear_image_cache() -> None:
    global _image_cache_bytes
    _image_cache.clear()
    _image_cache_bytes = 0


def thumbnail_image(url: str, max_width: int = 800) -> tuple[bytes, str] | None:
    """네이버 사진(썸네일 주소) 바이트와 MIME. 24시간 메모리 캐시.

    요청 폭이 작으면(카드 400px 등) 네이버가 만들어 주는 작은 썸네일을 받는다
    (f640_480 124KB → f400_300 70KB). 폭이 640 이상이면 원래 썸네일 그대로다.
    """
    safe = thumbnail_sized(url, max_width)
    if safe is None:
        return None
    width = max(80, min(int(max_width), IMAGE_MAX_WIDTH))
    cached = _image_cache_get((safe, width))
    if cached is not None:
        return cached
    try:
        response = get_with_retry(
            safe, headers={"User-Agent": MOBILE_UA}, timeout=TIMEOUT_SECONDS, attempts=RETRY_ATTEMPTS,
            client=_client(),
        )
    except httpx.TransportError:
        _LOG.info("naver_place_image reason=transport_error")
        return None
    if response.status_code != 200:
        _LOG.info("naver_place_image reason=http_%s", response.status_code)
        return None
    data = response.content
    mime = (response.headers.get("content-type") or "").split(";")[0].strip().lower()
    if not data or not mime.startswith("image/"):
        return None
    _image_cache_put((safe, width), data, mime)
    return data, mime
