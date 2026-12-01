"""취향 매칭률 · 겹치는 찐맛집 계산 (순수 함수, DB·HTTP 없음).

파티원의 저장 장소와 내 저장 장소가 같은 가게인지 판단한다.

- **같은 가게**: 정규화 키(`canonical_place_key`)가 같거나, 좌표가 **정확한**(`exact`·`manual`)
  두 곳이 100m 안쪽으로 붙어 있으면 같은 곳으로 본다(같은 가게를 다른 링크로 저장해 키가 갈린 경우를 잡는다).
  동네 대표 좌표(`approx`)는 같은 동네 가게들이 모두 100m 안에 몰리므로 거리 판단에 쓰지 않는다.
- **매칭률**: `겹침 ÷ 합집합 × 100`(자카드 지수). 내가 10곳, 친구가 1곳인데 그 1곳이 겹친다고
  100%라고 말하면 과장이기 때문이다. 0~100 정수로 자른다.
- **겹치는 찐맛집**: 겹친 곳의 이름·동네·카테고리만 준다. 상대의 저장 id·메모는 넘기지 않는다.
"""

from __future__ import annotations

from typing import Any

from .geo import distance_meters

# 좌표만으로 같은 가게라고 볼 거리(m). 골목 안 같은 건물이면 이 안에 들어온다.
OVERLAP_RADIUS_M = 100


def _coords(place: dict[str, Any]) -> tuple[float, float] | None:
    lat, lng = place.get("lat"), place.get("lng")
    if lat is None or lng is None:
        return None
    try:
        return float(lat), float(lng)
    except (TypeError, ValueError):
        return None


def _precise(place: dict[str, Any]) -> bool:
    """좌표를 거리 판단에 써도 되는지. `approx`(동네 대표 좌표)면 쓰지 않는다.

    지오코딩이 동네 중심 좌표만 준 경우(`coord_accuracy="approx"`)에는 같은 동네의 다른 가게들이
    100m 안에 몰려 있어, 거리만으로 묶으면 전부 같은 곳이 된다. 그래서 이름·동네로 만든
    정규화 키가 같을 때만 같은 곳으로 보고, 거리 매칭은 좌표가 정확한 곳에만 적용한다.
    """
    return (place.get("coord_accuracy") or "").strip().lower() != "approx"


def _same_place(mine: dict[str, Any], theirs: dict[str, Any], radius_m: float) -> tuple[str, float | None] | None:
    """같은 가게면 (`same_place`|`nearby`, 거리) 아니면 None."""
    my_key = mine.get("canonical_place_key")
    their_key = theirs.get("canonical_place_key")
    if my_key and their_key and my_key == their_key:
        distance = None
        a, b = _coords(mine), _coords(theirs)
        if a and b:
            distance = distance_meters(a[0], a[1], b[0], b[1])
        return "same_place", distance
    a, b = _coords(mine), _coords(theirs)
    if a and b and _precise(mine) and _precise(theirs):
        distance = distance_meters(a[0], a[1], b[0], b[1])
        if distance <= radius_m:
            return "nearby", distance
    return None


def match_percent(overlap_count: int, mine_count: int, their_count: int) -> int:
    """자카드 지수(0~100 정수). 한쪽이 비어 있으면 0."""
    union = int(mine_count) + int(their_count) - int(overlap_count)
    if union <= 0 or overlap_count <= 0:
        return 0
    return max(0, min(100, round(int(overlap_count) / union * 100)))


def match_places(
    mine: list[dict[str, Any]],
    theirs: list[dict[str, Any]],
    *,
    radius_m: float = OVERLAP_RADIUS_M,
) -> dict[str, Any]:
    """내 저장 장소와 상대 저장 장소의 겹침·매칭률.

    반환: `{"overlap_count", "match_percent", "overlap_places": [...]}`.
    한 상대와 여러 곳이 겹쳐도 상대의 한 장소는 한 번만 센다(내 쪽도 마찬가지).
    """
    mine_list = [item for item in mine if item.get("name")]
    their_list = [item for item in theirs if item.get("name")]
    used_mine: set[int] = set()
    used_theirs: set[int] = set()
    overlaps: list[dict[str, Any]] = []

    for their_index, their_place in enumerate(their_list):
        for my_index, my_place in enumerate(mine_list):
            if my_index in used_mine or their_index in used_theirs:
                continue
            matched = _same_place(my_place, their_place, radius_m)
            if matched is None:
                continue
            kind, distance = matched
            used_mine.add(my_index)
            used_theirs.add(their_index)
            overlaps.append(
                {
                    "name": their_place.get("name"),
                    "region": their_place.get("region"),
                    "category": their_place.get("category"),
                    "lat": their_place.get("lat"),
                    "lng": their_place.get("lng"),
                    "match_type": kind,
                    "distance_m": int(round(distance)) if distance is not None else None,
                    "my_place_id": my_place.get("id"),
                    "their_place_id": their_place.get("id"),
                }
            )
            break

    count = len(overlaps)
    return {
        "overlap_count": count,
        "match_percent": match_percent(count, len(mine_list), len(their_list)),
        "overlap_places": overlaps,
    }
