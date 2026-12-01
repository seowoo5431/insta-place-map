"""자연어 코스 추천 — "오늘 대전 둔산동 데이트 코스 짜줘" 한 줄로 코스 2~3개.

트리플·마이로·데이트립처럼 **말로 물으면 코스가 카드로 뜨는** 흐름을 위한 계산 모듈이다.

1) 문장에서 동네(예: `대전 둔산동`, `성수동`)와 테마(데이트·카페·맛집·술집·산책), 분위기 태그를 읽는다.
2) ① 내가 저장한 곳 중 그 동네/키워드에 맞는 곳 + ② 카카오·네이버 장소 검색 결과를 모은다.
   - 검색은 `geocode.search_places`를 그대로 쓴다. 키가 없거나 실패하면 그 프로바이더만 건너뛰고
     저장한 곳만으로 코스를 만든다(오프라인·테스트에서도 동작).
   - 검색 결과 중 `precision=exact`(상호 단위 좌표)만 쓴다. 동네 중심 근사 좌표를 가게처럼 보여 주지 않는다.
3) 테마가 다른 코스 2~3개를 만들고, 각 코스의 방문 순서는 `route_planner`(최근접 이웃 + 2-opt)가 정한다.

응답의 코스 한 개는 화면이 그대로 그릴 수 있는 값만 담는다.
`title`·`description`·`total`·`stops[]`(이름·카테고리·주소·좌표·내 저장 여부·카카오/네이버 링크)·`polyline`.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from . import geo, geocode, map_links, route_planner

# 테마 키 → 화면에 쓰는 이름·검색어·코스 슬롯(카테고리 순서).
THEMES: dict[str, dict[str, Any]] = {
    "date": {
        "label": "데이트",
        "title": "{region} 데이트 코스",
        "description": "맛집에서 한 끼 하고 카페에서 쉬고, 마지막은 가볍게 걷는 순서예요.",
        "slots": ["맛집", "카페", "기타"],
        "queries": ["맛집", "카페"],
        "keywords": ["데이트", "연인", "커플", "기념일", "소개팅", "분위기"],
    },
    "cafe": {
        "label": "카페투어",
        "title": "{region} 카페 투어",
        "description": "커피와 디저트를 번갈아 들르는, 천천히 걷는 코스예요.",
        "slots": ["카페", "카페", "맛집"],
        "queries": ["카페", "디저트"],
        "keywords": ["카페투어", "카페", "커피", "디저트", "브런치", "베이커리"],
    },
    "food": {
        "label": "맛집탐방",
        "title": "{region} 맛집 탐방",
        "description": "한 끼로 아쉬우면 한 곳 더. 맛집 사이에 카페를 끼운 코스예요.",
        "slots": ["맛집", "맛집", "카페"],
        "queries": ["맛집", "식당"],
        "keywords": ["맛집탐방", "맛집", "식당", "먹방", "한끼", "밥", "고기", "국물"],
    },
    "drinks": {
        "label": "저녁술집",
        "title": "{region} 저녁 술집 코스",
        "description": "안주 맛집에서 시작해 한 잔, 한 잔 더. 밤에 어울리는 순서예요.",
        "slots": ["맛집", "술집", "술집"],
        "queries": ["술집", "맛집"],
        "keywords": ["저녁술집", "술집", "술", "한잔", "이자카야", "와인", "칵테일", "야식"],
    },
    "walk": {
        "label": "혼자산책",
        "title": "{region} 혼자 산책 코스",
        "description": "카페에서 한 잔 하고, 사람 적은 길을 천천히 걷는 코스예요.",
        "slots": ["카페", "기타", "기타"],
        "queries": ["카페", "공원"],
        "keywords": ["혼자산책", "산책", "혼자", "조용", "걷기", "공원", "전시"],
    },
}

# 요청의 `theme`은 화면 칩과 같은 한국어 라벨로 받는다.
THEME_BY_LABEL = {"데이트": "date", "카페투어": "cafe", "맛집탐방": "food", "저녁술집": "drinks", "혼자산책": "walk"}
THEME_LABELS = [key for key in THEME_BY_LABEL]

# 테마를 말하지 않았을 때 만드는 기본 조합(앞의 것부터).
DEFAULT_THEMES = ["date", "food", "cafe"]

# 분위기 태그. 저장한 곳의 태그와 겹치면 점수를 더한다.
MOOD_KEYWORDS: dict[str, list[str]] = {
    "조용한": ["조용", "한적", "차분", "혼자"],
    "야경": ["야경", "밤", "루프탑"],
    "가성비": ["가성비", "저렴", "가격"],
    "사진맛집": ["사진", "인생샷", "핫플"],
    "데이트": ["분위기", "로맨틱", "데이트"],
    "웨이팅": ["웨이팅", "줄 서"],
}
MOOD_TAGS = list(MOOD_KEYWORDS)

# 동네 정규식: "둔산동"·"성수동"·"합정동"·"행궁동". "이동" 같은 일반 단어는 뺀다.
SUB_AREA_RE = re.compile(r"[가-힣]{2,6}(?:동|읍|면)")
SUB_AREA_BLOCK = {"이동", "활동", "공동", "운동", "노동", "부동", "충동", "감동", "변동"}

CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "카페": ("카페", "커피", "디저트", "베이커리", "브런치"),
    "술집": ("술집", "주점", "호프", "이자카야", "포차", "와인", "칵테일", "바"),
    "맛집": ("음식점", "식당", "한식", "양식", "일식", "중식", "분식", "고기", "치킨", "국밥", "레스토랑"),
    "쇼핑": ("쇼핑", "시장", "백화점", "아울렛", "편집숍", "마켓"),
    "숙소": ("숙박", "호텔", "모텔", "펜션", "게스트하우스"),
    "기타": ("공원", "전시", "미술관", "산책", "문화", "관광"),
}

# 동네가 있을 때 저장한 곳을 이 반경 안으로 제한한다(다른 도시 장소가 섞이지 않게).
REGION_RADIUS_M = 6_000.0

# 코스 한 개의 최소·최대 경유지. 화면에서 3~4곳이 가장 읽기 좋다.
MIN_STOPS = 2
MAX_STOPS = 4

SearchFn = Callable[..., dict[str, Any]]


@dataclass
class Candidate:
    """코스에 넣을 수 있는 장소 한 곳(저장한 곳 또는 검색 결과)."""

    key: str
    name: str
    category: str
    lat: float
    lng: float
    address: str | None = None
    region: str | None = None
    place_id: str | None = None
    is_saved: bool = False
    source: str = "saved"
    source_url: str | None = None
    tags: tuple[str, ...] = ()
    rating: int = 0
    status: str | None = None
    distance_m: float | None = field(default=None, compare=False)

    def as_row(self) -> dict[str, Any]:
        """`route_planner.plan_route`가 기대하는 장소 모양."""
        return {
            "id": self.key,
            "name": self.name,
            "lat": self.lat,
            "lng": self.lng,
            "address": self.address,
            "region": self.region,
            "category": self.category,
        }


# --------------------------------------------------------------------------- #
# 문장 읽기
# --------------------------------------------------------------------------- #
def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip())


def parse_sub_area(prompt: str) -> str | None:
    """문장에서 동 단위 이름(`둔산동`)을 찾는다. 없으면 None."""
    for match in SUB_AREA_RE.finditer(prompt or ""):
        token = match.group(0)
        if token in SUB_AREA_BLOCK:
            continue
        return token
    return None


def parse_region(prompt: str) -> tuple[str | None, str | None]:
    """(화면에 쓰는 지역 이름, 제목에 쓰는 짧은 이름).

    예: "오늘 대전 둔산동 데이트 코스 짜줘" → ("대전 둔산동", "둔산동")
    사전에 있는 동네면 그 이름을, 없으면 시·구 이름 + 동 이름을 붙인다.
    """
    text = _clean(prompt)
    districts = geocode.find_districts(text)
    city = districts[0][0] if districts else None
    sub = parse_sub_area(text)
    if sub and city and sub != city and sub not in city:
        label = f"{city} {sub}"
        return label, sub
    if sub:
        return sub, sub
    if city:
        return city, city
    return None, None


def parse_themes(prompt: str, theme: str | None = None) -> list[str]:
    """테마를 읽는다. 요청의 `theme`(칩)이 있으면 그것이 먼저다."""
    keys: list[str] = []
    if theme:
        key = THEME_BY_LABEL.get(theme.strip(), theme.strip())
        if key in THEMES:
            keys.append(key)
    text = _clean(prompt)
    for key, config in THEMES.items():
        if key in keys:
            continue
        if any(word in text for word in config["keywords"]):
            keys.append(key)
    return keys


def parse_moods(prompt: str) -> list[str]:
    text = _clean(prompt)
    return [tag for tag, words in MOOD_KEYWORDS.items() if any(word in text for word in words)]


def category_from_kakao(raw: str | None) -> str:
    """카카오 `category_name`("음식점 > 한식 > 국밥")을 6종 카테고리로 접는다."""
    text = (raw or "").lower()
    for category, words in CATEGORY_KEYWORDS.items():
        if any(word in text for word in words):
            return category
    return "기타"


# --------------------------------------------------------------------------- #
# 후보 모으기
# --------------------------------------------------------------------------- #
def _saved_candidates(
    places: list[dict[str, Any]],
    *,
    center: tuple[float, float] | None,
    region_names: list[str],
) -> list[Candidate]:
    out: list[Candidate] = []
    for place in places:
        lat, lng = place.get("lat"), place.get("lng")
        if lat is None or lng is None:
            continue
        distance = geo.distance_meters(center[0], center[1], float(lat), float(lng)) if center else None
        haystack = " ".join(str(place.get(key) or "") for key in ("region", "address", "name"))
        matches = any(name.replace(" ", "") in haystack.replace(" ", "") for name in region_names)
        # 동네를 말했는데 그 동네 저장한 곳이 없으면, 반경 안의 저장한 곳까지는 쓴다.
        if center is not None and distance is not None and distance > REGION_RADIUS_M and not matches:
            continue
        out.append(
            Candidate(
                key=f"saved:{place.get('id')}",
                name=str(place.get("name") or "").strip() or "이름 없는 장소",
                category=str(place.get("category") or "기타"),
                lat=float(lat),
                lng=float(lng),
                address=place.get("address"),
                region=place.get("region"),
                place_id=place.get("id"),
                is_saved=True,
                source="saved",
                source_url=place.get("source_url"),
                tags=tuple(place.get("tags") or ()),
                rating=int(place.get("rating") or 0),
                status=place.get("status"),
                distance_m=distance,
            )
        )
    return out


def _external_candidates(
    region_label: str | None,
    themes: list[str],
    *,
    limit_per_query: int = 4,
    search: SearchFn | None = None,
) -> tuple[list[Candidate], list[str], int]:
    """카카오·네이버 검색으로 테마별 후보를 모은다.

    동네 이름이 없으면 검색하지 않는다(전국 검색 결과가 코스에 섞이는 것을 막는다).
    반환: (후보, 경고, 시도한 검색 횟수)
    """
    if not region_label:
        return [], [], 0
    search_fn = search or geocode.search_places
    queries: list[str] = []
    for key in themes or DEFAULT_THEMES:
        for word in THEMES[key]["queries"]:
            query = f"{region_label} {word}"
            if query not in queries:
                queries.append(query)
    warnings: list[str] = []
    out: list[Candidate] = []
    attempted = 0
    for query in queries[:3]:
        attempted += 1
        try:
            result = search_fn(query, limit=limit_per_query)
        except Exception:  # noqa: BLE001 - 검색 실패는 저장한 곳으로 계속한다
            warnings.append("장소 검색을 쓰지 못해 저장한 곳으로만 코스를 짰어요.")
            continue
        for item in result.get("items") or []:
            if item.get("precision") != "exact":
                continue
            lat, lng = item.get("lat"), item.get("lng")
            if lat is None or lng is None:
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            address = item.get("road_address") or item.get("address")
            out.append(
                Candidate(
                    key=f"web:{(item.get('source') or 'search')}:{name}:{round(float(lat), 5)},{round(float(lng), 5)}",
                    name=name,
                    category=category_from_kakao(item.get("category")),
                    lat=float(lat),
                    lng=float(lng),
                    address=address,
                    region=region_label,
                    is_saved=False,
                    source=str(item.get("source") or "search"),
                    source_url=item.get("place_url"),
                )
            )
        for warning in result.get("warnings") or []:
            if "찾지 못했" not in warning:
                warnings.append(str(warning))
    return out, list(dict.fromkeys(warnings)), attempted


def _dedupe(candidates: list[Candidate]) -> list[Candidate]:
    """같은 가게(이름+좌표 100m 이내)는 한 번만. 저장한 곳을 우선한다."""
    out: list[Candidate] = []
    for candidate in sorted(candidates, key=lambda item: (not item.is_saved, item.distance_m or 0)):
        duplicate = None
        for kept in out:
            same_name = kept.name.replace(" ", "") == candidate.name.replace(" ", "")
            close = geo.distance_meters(kept.lat, kept.lng, candidate.lat, candidate.lng) < 100
            if same_name and close:
                duplicate = kept
                break
        if duplicate is None:
            out.append(candidate)
        elif candidate.is_saved and not duplicate.is_saved:
            out[out.index(duplicate)] = candidate
    return out


# --------------------------------------------------------------------------- #
# 코스 만들기
# --------------------------------------------------------------------------- #
def _slot_score(candidate: Candidate, slot: str, moods: list[str], previous: Candidate | None) -> float:
    score = 0.0
    if candidate.category == slot:
        score += 4.0
    elif slot == "기타":
        score += 1.0 if candidate.category in ("쇼핑", "기타") else 0.0
    else:
        score -= 1.5
    if candidate.is_saved:
        score += 3.0
    if candidate.status == "before":
        score += 0.4
    score += 0.2 * candidate.rating
    score += 0.6 * sum(1 for tag in moods if tag in candidate.tags)
    if previous is not None:
        # 앞 장소에서 가까운 곳을 우선해 걷는 거리를 줄인다.
        score -= geo.distance_meters(previous.lat, previous.lng, candidate.lat, candidate.lng) / 1_000.0
    return score


def _pick_for_slot(
    pool: list[Candidate], slot: str, used: set[str], moods: list[str], previous: Candidate | None
) -> Candidate | None:
    options = [candidate for candidate in pool if candidate.key not in used]
    if not options:
        return None
    exact = [candidate for candidate in options if candidate.category == slot]
    if slot == "기타":
        exact = [candidate for candidate in options if candidate.category in ("쇼핑", "기타")]
    if not exact:
        return None
    return max(exact, key=lambda item: _slot_score(item, slot, moods, previous))


def _course_stops(
    chosen: list[Candidate],
    *,
    start: dict[str, Any] | None,
    mode: str,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[list[float]], list[Candidate]]:
    plan = route_planner.plan_route([candidate.as_row() for candidate in chosen], start=start, mode=mode)
    by_key = {candidate.key: candidate for candidate in chosen}
    stops: list[dict[str, Any]] = []
    ordered: list[Candidate] = []
    for stop in plan["stops"]:
        candidate = by_key[stop["place_id"]]
        ordered.append(candidate)
        stops.append(
            {
                "order": stop["order"],
                "place_id": candidate.place_id,
                "name": candidate.name,
                "category": candidate.category,
                "address": candidate.address,
                "region": candidate.region,
                "lat": candidate.lat,
                "lng": candidate.lng,
                "is_saved": candidate.is_saved,
                "source": candidate.source,
                "source_url": candidate.source_url,
                "segment_from_prev": stop["segment_from_prev"],
                "links": map_links.route_links(candidate.name, candidate.lat, candidate.lng),
            }
        )
    return stops, plan["total"], plan["polyline"], ordered


def _stop_summary(stops: list[dict[str, Any]]) -> str:
    names = [stop["name"] for stop in stops]
    if len(names) <= 2:
        return " · ".join(names)
    return f"{names[0]} → {names[1]} → … {len(names)}곳"


def recommend_courses(
    prompt: str,
    *,
    places: list[dict[str, Any]],
    theme: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    limit: int = 3,
    mode: str = "walk",
    search: SearchFn | None = None,
) -> dict[str, Any]:
    """문장 하나로 서로 다른 테마의 코스 2~3개를 만든다.

    `places`는 내가 저장한 장소 목록(소유자 범위). 네트워크 없이도 이 목록만으로 동작한다.
    """
    text = _clean(prompt)
    region_label, short_region = parse_region(text)
    themes = parse_themes(text, theme)
    moods = parse_moods(text)
    center: tuple[float, float] | None = None
    if lat is not None and lng is not None:
        center = (float(lat), float(lng))
    elif region_label:
        coords = geocode.district_coords(short_region) or geocode.district_coords(region_label)
        if coords:
            center = coords

    region_names = [name for name in (short_region, region_label) if name]
    saved = _saved_candidates(places, center=center, region_names=region_names)

    # 테마 순서: 요청한 테마 → 문장에서 읽은 테마 → 기본 조합.
    order: list[str] = []
    for key in [*themes, *(DEFAULT_THEMES if not themes else []), *DEFAULT_THEMES]:
        if key not in order:
            order.append(key)
    top_themes = order[: max(MIN_STOPS, min(limit, 3) + 1)]

    external, search_warnings, attempted = _external_candidates(region_label, top_themes, search=search)
    pool = _dedupe([*saved, *external])
    warnings = list(search_warnings)
    if region_label and attempted and not external:
        warnings.append(f"{region_label} 장소 검색 결과가 없어 내가 저장한 곳으로만 짰어요.")
    if not region_label:
        warnings.append("동네 이름을 함께 적으면 더 가까운 곳으로 짜 드려요. (예: 성수동, 연남동)")

    # 출발지는 사용자가 실제로 보낸 현재 위치만 쓴다. 동네 중심을 출발지로 삼으면
    # 실제로 그 자리에 서 있지 않은데 걸어온 것처럼 보인다.
    start = (
        {"lat": float(lat), "lng": float(lng), "label": "현재 위치"}
        if lat is not None and lng is not None
        else None
    )

    courses: list[dict[str, Any]] = []
    seen_stop_sets: set[frozenset[str]] = set()
    for theme_key in order:
        if len(courses) >= max(2, min(limit, 3)):
            break
        config = THEMES[theme_key]
        used: set[str] = set()
        chosen: list[Candidate] = []
        for slot in config["slots"][:MAX_STOPS]:
            previous = chosen[-1] if chosen else None
            candidate = _pick_for_slot(pool, slot, used, moods, previous)
            if candidate is None:
                continue
            used.add(candidate.key)
            chosen.append(candidate)
        # 슬롯을 다 못 채웠으면 가까운 후보로 2곳까지 채운다.
        if len(chosen) < MIN_STOPS:
            for candidate in sorted(pool, key=lambda item: geo.distance_meters(center[0], center[1], item.lat, item.lng) if center else 0):
                if candidate.key in used:
                    continue
                used.add(candidate.key)
                chosen.append(candidate)
                if len(chosen) >= MIN_STOPS:
                    break
        if len(chosen) < MIN_STOPS:
            continue
        signature = frozenset(candidate.key for candidate in chosen)
        if signature in seen_stop_sets:
            continue
        seen_stop_sets.add(signature)

        stops, total, polyline, ordered = _course_stops(chosen, start=start, mode=mode)
        saved_count = sum(1 for stop in stops if stop["is_saved"])
        place_label = short_region or region_label or "오늘"
        courses.append(
            {
                "id": f"{theme_key}-{len(courses) + 1}",
                "theme": theme_key,
                "theme_label": config["label"],
                "title": config["title"].format(region=place_label),
                "description": config["description"],
                "summary": _stop_summary(stops),
                "stops": stops,
                "total": {
                    **total,
                    "saved_count": saved_count,
                    "new_count": len(stops) - saved_count,
                },
                "polyline": polyline,
                "mode": mode,
                "mode_label": route_planner.MODE_LABELS.get(mode, "도보"),
            }
        )

    if not courses:
        warnings.append("코스를 짜려면 이 동네에 저장한 곳이 2곳 이상이거나, 장소 검색이 가능해야 해요.")
    elif len(courses) < 2:
        warnings.append("지금은 코스 하나만 만들 수 있어요. 장소를 몇 곳 더 담으면 다른 테마도 짜 드려요.")

    return {
        "prompt": text,
        "theme": theme,
        "region": region_label,
        "region_short": short_region,
        "center": {"lat": center[0], "lng": center[1]} if center else None,
        "parsed": {"themes": themes, "moods": moods, "region_names": region_names},
        "courses": courses,
        "count": len(courses),
        "saved_used": len(saved),
        "external_found": len(external),
        "warnings": list(dict.fromkeys(warnings)),
        "warning": "직선 거리와 평균 속도로 계산한 어림값이에요. 실제 길찾기는 지도 앱에서 확인해 주세요.",
    }
