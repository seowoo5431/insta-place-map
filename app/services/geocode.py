"""상권(동네) 사전과 좌표 매핑.

1) 내장 사전으로 즉시 근사 좌표를 잡는다(오프라인에서도 지도가 동작해야 하므로).
2) 네트워크가 있으면 Nominatim으로 정확한 좌표를 한 번 더 시도한다.
   - 실패/타임아웃은 조용히 무시하고 근사 좌표를 유지한다.
   - `GEOCODE_PROVIDER=offline` 이면 외부 요청을 하지 않는다(테스트 기본값).
"""

from __future__ import annotations

import os
import re
from functools import lru_cache
from typing import Any

USER_AGENT = "insta-place-map-mvp/0.1 (personal project; contact: dev@example.com)"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"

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


def find_districts(text: str) -> list[tuple[str, int]]:
    """텍스트에서 상권명을 찾아 (정식명, 등장 위치) 목록을 돌려준다."""
    found: list[tuple[str, int]] = []
    seen: set[str] = set()
    for name in DISTRICT_NAMES:
        if name in STOPWORDS:
            continue
        idx = text.find(name)
        if idx >= 0 and name not in seen:
            found.append((name, idx))
            seen.add(name)
    for alias, canonical in ALIASES.items():
        if canonical in seen:
            continue
        idx = text.find(alias)
        if idx >= 0 and alias not in seen:
            # "해운대" 처럼 정식명과 같은 경우는 이미 위에서 걸러졌다.
            found.append((canonical, idx))
            seen.add(canonical)
    return sorted(found, key=lambda item: item[1])


# --------------------------------------------------------------------------- #
# 외부 지오코딩 (선택)
# --------------------------------------------------------------------------- #
@lru_cache(maxsize=256)
def _nominatim(query: str) -> tuple[float, float] | None:
    if os.environ.get("GEOCODE_PROVIDER", "online").lower() == "offline":
        return None
    try:
        import httpx

        resp = httpx.get(
            NOMINATIM_URL,
            params={"q": query, "format": "jsonv2", "limit": 1, "countrycodes": "kr"},
            headers={"User-Agent": USER_AGENT, "Accept-Language": "ko"},
            timeout=3.0,
            follow_redirects=True,
        )
        if resp.status_code != 200:
            return None
        data: Any = resp.json()
        if not data:
            return None
        top = data[0]
        return float(top["lat"]), float(top["lon"])
    except Exception:  # 네트워크·파싱 실패는 치명적이지 않다.
        return None


def geocode(
    name: str | None = None,
    region: str | None = None,
    address: str | None = None,
    allow_network: bool | None = None,
) -> tuple[float | None, float | None, str | None]:
    """(lat, lng, accuracy) 반환. accuracy: exact | approx | None."""
    if allow_network is None:
        allow_network = os.environ.get("GEOCODE_PROVIDER", "online").lower() != "offline"

    # 1) 주소가 있으면 주소 우선
    if allow_network and address:
        hit = _nominatim(address)
        if hit:
            return hit[0], hit[1], "exact"

    # 2) 가게명 + 지역
    if allow_network and name and region:
        hit = _nominatim(f"{name} {region}")
        if hit:
            return hit[0], hit[1], "exact"

    # 3) 내장 상권 좌표
    coords = district_coords(region)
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
