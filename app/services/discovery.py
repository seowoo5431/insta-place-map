"""발견·취향(#29·#48·#57) — 계절 테마, 내 저장 밖 추천, '또 갈래요' 취향 재추천.

앱의 저장 목록(`recommender`)은 이미 담은 곳을 **다시 보여 주는** 기능이다. 여기서는
그 밖으로 넓힌다.

- `themes*`: 달마다 바뀌는 큐레이션 테마(겨울 데이트·연말 모임·성수 카페…). 장소를
  직접 갖지 않고 **조건**(카테고리·태그·지역·검색어)으로 고른다. 그래서 시드가 비어도
  사용자의 저장 장소와 공개 랭킹을 섞어 바로 채울 수 있다.
- `taste_profile`/`recommend_by_taste`: `visit_verdict='love'`(또 갈래요)에서 태그·카테고리·
  동네 취향을 뽑아, 아직 안 가 본 곳을 같은 취향으로 골라 준다.
- `discovery_reason`: 왜 보여 주는지 한 줄("성수동에서 많이 담긴 곳").

개인 식별자는 쓰지 않는다. 공개 집계(랭킹)만 재료로 삼는다.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from typing import Any

# --------------------------------------------------------------------------- #
# 계절·큐레이션 테마 (#29)
# --------------------------------------------------------------------------- #
THEMES: tuple[dict[str, Any], ...] = (
    {
        "id": "winter-date",
        "title": "겨울 데이트",
        "emoji": "❄️",
        "subtitle": "따뜻한 실내와 야경, 겨울에 어울리는 코스",
        "months": (12, 1, 2),
        "categories": ("카페", "맛집"),
        "tags": ("데이트", "분위기", "야경", "디저트"),
        "query": "데이트",
        "accent": "#FF6B57",
    },
    {
        "id": "year-end",
        "title": "연말 모임",
        "emoji": "🥂",
        "subtitle": "한 해를 마무리하는 술집·맛집",
        "months": (12, 1),
        "categories": ("술집", "맛집"),
        "tags": ("술집", "분위기", "노포", "루프탑"),
        "query": "모임",
        "accent": "#E08E45",
    },
    {
        "id": "seongsu-cafe",
        "title": "성수 카페",
        "emoji": "☕",
        "subtitle": "성수동에서 천천히 앉아 있기 좋은 곳",
        "months": (),
        "categories": ("카페",),
        "tags": ("커피", "디저트", "브런치"),
        "region": "성수동",
        "query": "카페",
        "accent": "#8B6B4A",
    },
    {
        "id": "rainy-day",
        "title": "비 오는 날",
        "emoji": "🌧️",
        "subtitle": "창가 자리, 조용한 실내",
        "months": (6, 7, 8, 9),
        "categories": ("카페",),
        "tags": ("분위기", "조용한", "커피", "브런치"),
        "query": "조용",
        "accent": "#5B7C99",
    },
    {
        "id": "cherry-walk",
        "title": "벚꽃 산책",
        "emoji": "🌸",
        "subtitle": "걷기 좋은 봄날의 길",
        "months": (3, 4),
        "categories": ("기타",),
        "tags": ("조용한", "사진맛집"),
        "query": "공원",
        "accent": "#E88AA8",
    },
    {
        "id": "summer-cool",
        "title": "여름엔 여기",
        "emoji": "🧊",
        "subtitle": "시원한 음료와 실내 위주",
        "months": (6, 7, 8),
        "categories": ("카페", "맛집"),
        "tags": ("가성비", "디저트", "커피"),
        "query": "냉면",
        "accent": "#4BA3C7",
    },
    {
        "id": "budget-meal",
        "title": "가성비 한 끼",
        "emoji": "💸",
        "subtitle": "만 원 안쪽으로 든든하게",
        "months": (),
        "categories": ("맛집",),
        "tags": ("가성비", "혼밥"),
        "query": "가성비",
        "accent": "#E0A83A",
    },
    {
        "id": "photo-spot",
        "title": "사진 맛집",
        "emoji": "📸",
        "subtitle": "인생샷 남기기 좋은 곳",
        "months": (),
        "categories": ("카페", "기타"),
        "tags": ("사진맛집", "분위기", "야경"),
        "query": "사진",
        "accent": "#7B61C9",
    },
)
THEME_BY_ID = {theme["id"]: theme for theme in THEMES}


def theme_view(theme: dict[str, Any], *, seasonal: bool = False) -> dict[str, Any]:
    """화면 카드에 쓰는 값만. 내부 조건(months·tags)은 카드에 그대로 넣지 않는다."""
    return {
        "id": theme["id"],
        "title": theme["title"],
        "emoji": theme["emoji"],
        "subtitle": theme["subtitle"],
        "accent": theme.get("accent"),
        "seasonal": seasonal,
        "region": theme.get("region"),
    }


def themes_for_month(month: int) -> list[dict[str, Any]]:
    """이번 달 테마를 먼저, 나머지는 뒤에. 화면은 앞의 4~6개만 쓴다."""
    month = int(month or 0)
    seasonal = [theme for theme in THEMES if month in theme.get("months", ())]
    others = [theme for theme in THEMES if month not in theme.get("months", ())]
    return [theme_view(theme, seasonal=True) for theme in seasonal] + [
        theme_view(theme, seasonal=False) for theme in others
    ]


def match_score(place: dict[str, Any], theme: dict[str, Any]) -> int:
    """테마에 얼마나 맞는지(0이면 안 맞음). 태그·카테고리·동네·검색어를 함께 본다."""
    score = 0
    tags = {str(tag) for tag in (place.get("tags") or [])}
    wanted_tags = set(theme.get("tags") or ())
    overlap = tags & wanted_tags
    score += len(overlap) * 3
    if theme.get("categories") and str(place.get("category")) in theme["categories"]:
        score += 2
    if theme.get("region") and str(parse_region(place.get("region"))) == theme["region"]:
        score += 2
    query = str(theme.get("query") or "").strip().lower()
    if query:
        haystack = " ".join(
            str(place.get(key) or "")
            for key in ("name", "summary", "sub_category", "region", "category")
        ).lower()
        if query in haystack:
            score += 2
        for menu in place.get("menus") or []:
            name = menu.get("name") if isinstance(menu, dict) else menu
            if name and query in str(name).lower():
                score += 1
                break
    return score


def parse_region(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def theme_places(
    theme: dict[str, Any],
    places: Iterable[dict[str, Any]],
    *,
    limit: int = 12,
    exclude_ids: Iterable[str] = (),
) -> list[dict[str, Any]]:
    """테마에 맞는 장소를 점수 순으로. `already_saved`는 호출부가 붙인다."""
    excluded = set(exclude_ids)
    scored: list[tuple[int, dict[str, Any]]] = []
    for place in places:
        if place.get("id") in excluded or place.get("is_sample"):
            continue
        score = match_score(place, theme)
        if score <= 0:
            continue
        scored.append((score, place))
    scored.sort(key=lambda pair: (-pair[0], str(pair[1].get("created_at") or "")))
    return [place for _, place in scored[:limit]]


# --------------------------------------------------------------------------- #
# '또 갈래요' 취향 (#57)
# --------------------------------------------------------------------------- #
def taste_profile(places: Iterable[dict[str, Any]], *, limit: int = 3) -> dict[str, Any]:
    """`또 갈래요`에서 태그·카테고리·동네를 뽑는다. 없으면 빈 프로필."""
    tag_counter: Counter[str] = Counter()
    category_counter: Counter[str] = Counter()
    region_counter: Counter[str] = Counter()
    loved = 0
    for place in places:
        if not place.get("visited") or place.get("visit_verdict") != "love":
            continue
        loved += 1
        for tag in place.get("tags") or []:
            tag_counter[str(tag)] += 1
        if place.get("category"):
            category_counter[str(place["category"])] += 1
        if place.get("region"):
            region_counter[str(place["region"])] += 1
    return {
        "loved_count": loved,
        "tags": [name for name, _ in tag_counter.most_common(limit)],
        "categories": [name for name, _ in category_counter.most_common(2)],
        "regions": [name for name, _ in region_counter.most_common(2)],
    }


def taste_score(place: dict[str, Any], profile: dict[str, Any]) -> tuple[int, list[str]]:
    """취향 점수와 이유. 이미 다녀온 곳·샘플은 후보에서 뺀다(호출부)."""
    score = 0
    reasons: list[str] = []
    tags = {str(tag) for tag in (place.get("tags") or [])}
    overlap = [tag for tag in profile.get("tags", []) if tag in tags]
    if overlap:
        score += len(overlap) * 3
        reasons.append(" · ".join(overlap))
    if place.get("category") and place["category"] in (profile.get("categories") or ()):
        score += 2
        reasons.append(str(place["category"]))
    if place.get("region") and place["region"] in (profile.get("regions") or ()):
        score += 2
        reasons.append(str(place["region"]))
    return score, reasons


def recommend_by_taste(
    places: Iterable[dict[str, Any]],
    profile: dict[str, Any],
    *,
    limit: int = 6,
) -> list[dict[str, Any]]:
    """아직 안 가 본 곳 중 취향에 맞는 곳. 반환 항목은 `{place, reason}`."""
    if not profile or not profile.get("loved_count"):
        return []
    scored: list[tuple[int, dict[str, Any], list[str]]] = []
    for place in places:
        if place.get("is_sample") or place.get("visited") or place.get("status") == "visited":
            continue
        score, reasons = taste_score(place, profile)
        if score <= 0:
            continue
        scored.append((score, place, reasons))
    scored.sort(key=lambda item: (-item[0], str(item[1].get("created_at") or "")))
    items: list[dict[str, Any]] = []
    for _, place, reasons in scored[:limit]:
        reason = " · ".join(dict.fromkeys(reasons)) if reasons else "또 갈래요 취향"
        items.append({"place": place, "reason": f"또 갈래요 {reason}", "source": "taste"})
    return items


# --------------------------------------------------------------------------- #
# 발견 추천 (#48)
# --------------------------------------------------------------------------- #
DISCOVERY_LABELS = {
    "hot": "요즘 많이 담긴 곳",
    "new": "새로 담긴 곳",
    "nearby": "이 근처에서 담긴 곳",
    "taste": "또 갈래요 취향",
}

# 한 사람만 저장한 장소를 남에게 보여 주면 그 사람의 취향이 드러난다.
# 공개 추천은 서로 다른 저장자가 이만큼은 있어야 노출한다(랭킹 가드와 같은 원칙, 더 보수적).
DISCOVERY_MIN_SAVERS = 2


def discovery_reason(kind: str, item: dict[str, Any]) -> str:
    label = DISCOVERY_LABELS.get(kind, "발견")
    region = item.get("region")
    if kind == "nearby" and region:
        return f"{region}에서 많이 담긴 곳"
    if kind == "hot":
        count = int(item.get("save_count") or 0)
        return f"{label} · {count}번 담김" if count else label
    return label
