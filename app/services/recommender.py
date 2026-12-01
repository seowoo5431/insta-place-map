"""취향·기분 기반 추천.

점수는 0~1로 정규화하고, 왜 추천했는지(reason)를 함께 돌려준다.
추천은 "내가 저장한 곳" 안에서만 고르므로 외부 API나 개인정보가 필요 없다.
"""

from __future__ import annotations

from typing import Any

TAG_VOCAB = [
    "혼밥", "데이트", "디저트", "가성비", "분위기", "조용한", "야경", "웨이팅",
    "사진맛집", "커피", "브런치", "술집", "노포", "루프탑", "야식", "건강식",
]

MOODS: dict[str, dict[str, Any]] = {
    "any": {"label": "지금 저장한 곳 전체", "tags": [], "reason": "내가 저장한 곳 중에서"},
    "rainy": {"label": "비 오는 날", "tags": ["분위기", "조용한", "커피", "브런치"], "reason": "비 오는 날 어울리는 {tags}"},
    "sweet": {"label": "달달한 게 땡길 때", "tags": ["디저트", "커피"], "reason": "달달한 메뉴가 있는 {tags}"},
    "solo": {"label": "혼자 가기 좋은 곳", "tags": ["혼밥", "조용한", "가성비"], "reason": "혼자 들르기 편한 {tags}"},
    "date": {"label": "데이트 코스", "tags": ["데이트", "분위기", "사진맛집", "야경"], "reason": "데이트에 잘 어울리는 {tags}"},
    "budget": {"label": "가성비로 한 끼", "tags": ["가성비", "혼밥"], "reason": "가격 부담 적은 {tags}"},
    "quiet": {"label": "조용히 있고 싶을 때", "tags": ["조용한", "분위기", "커피"], "reason": "조용한 {tags}"},
    "late_night": {"label": "늦은 밤 한 잔", "tags": ["술집", "야식", "노포", "루프탑"], "reason": "밤에 어울리는 {tags}"},
}

MOOD_ALIASES = {
    "비": "rainy", "비오는날": "rainy", "rain": "rainy",
    "달달": "sweet", "디저트": "sweet", "sweet": "sweet",
    "혼자": "solo", "혼밥": "solo", "solo": "solo",
    "연인": "date", "date": "date",
    "가성비": "budget", "budget": "budget",
    "조용": "quiet", "quiet": "quiet",
    "야식": "late_night", "밤": "late_night", "late_night": "late_night",
}


def normalize_mood(mood: str | None) -> str:
    if not mood:
        return "any"
    key = mood.strip().lower().replace(" ", "")
    if key in MOODS:
        return key
    return MOOD_ALIASES.get(key, "any")


def _tag_overlap(place_tags: list[str], wanted: list[str]) -> list[str]:
    return [tag for tag in wanted if tag in place_tags]


def score_place(place: dict[str, Any], mood: str = "any") -> tuple[float, list[str]]:
    """(score 0~1, 이유 조각들)"""
    tags = place.get("tags") or []
    mood_tags = MOODS[mood]["tags"]
    reasons: list[str] = []

    score = 0.30  # 기본 점수: 저장했다는 것 자체가 신호
    if mood_tags:
        overlap = _tag_overlap(tags, mood_tags)
        if overlap:
            ratio = len(overlap) / max(1, min(len(mood_tags), 3))
            score += 0.34 * min(1.0, ratio)
            reasons.append(" · ".join(overlap))
        else:
            score -= 0.12
    else:
        score += 0.08 * min(len(tags), 3) / 3

    rating = int(place.get("rating") or 0)
    if rating:
        score += 0.16 * (rating / 5)
        reasons.append(f"평점 {rating}")

    status = place.get("status")
    if status == "before":
        score += 0.12
        reasons.append("아직 안 가본 곳")
    elif status == "visited":
        score -= 0.10

    if place.get("coord_accuracy") == "exact":
        score += 0.02

    if place.get("note"):
        score += 0.03
        reasons.append("내 메모 있음")

    return max(0.0, min(1.0, score)), reasons


def recommend(
    places: list[dict[str, Any]],
    mood: str | None = None,
    limit: int = 3,
) -> dict[str, Any]:
    key = normalize_mood(mood)
    config = MOODS[key]
    scored: list[tuple[float, list[str], dict[str, Any]]] = []
    for place in places:
        score, reasons = score_place(place, key)
        scored.append((score, reasons, place))
    scored.sort(key=lambda item: (-item[0], -(item[2].get("rating") or 0)))
    top = scored[: max(1, min(limit, 10))]

    items = []
    for score, reasons, place in top:
        overlap = _tag_overlap(place.get("tags") or [], config["tags"])
        base = config["reason"].format(tags=" · ".join(overlap) if overlap else "장소")
        detail = ", ".join(reasons) if reasons else "저장한 장소"
        items.append(
            {
                "place": place,
                "score": round(score, 2),
                "reason": f"{base} · {detail}",
            }
        )
    return {"mood": key, "mood_label": config["label"], "items": items}


def mood_list() -> list[dict[str, str]]:
    return [{"key": key, "label": value["label"]} for key, value in MOODS.items()]
