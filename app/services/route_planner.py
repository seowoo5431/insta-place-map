"""동선 짜기: 저장한 장소들의 방문 순서를 최근접 이웃 + 2-opt로 정리한다.

핀맵(PindMap)의 '자동 동선'에 해당하는 계산만 모아 둔 순수 함수 모듈이다(DB·HTTP 없음).

- 출발지가 있으면 그 점에서 가장 가까운 곳부터 이어 붙인다(최근접 이웃).
- 그다음 두 구간을 뒤집어 보는 2-opt로 총 이동 거리를 줄인다(열린 경로, 출발점 고정).
- 이동 시간은 직선 거리 ÷ 속도다(도보 1.25m/s ≒ 4.5km/h, 차 5.5m/s ≒ 20km/h).
  실제 도로·대중교통과는 다르므로 화면에도 '직선 거리 기준'이라고 적는다.
"""

from __future__ import annotations

from typing import Any

from .geo import distance_label, distance_meters

MAX_STOPS = 12

# 이동 수단별 평균 속도(m/s)와 화면에 쓰는 이름. 도보는 신호 대기·골목을 감안해 조금 느리게 잡는다.
MODE_SPEED_MPS: dict[str, float] = {"walk": 1.25, "car": 5.5}
MODE_LABELS: dict[str, str] = {"walk": "도보", "car": "차"}
MODE_HINTS: dict[str, str] = {"walk": "시속 4.5km 기준", "car": "시속 20km 기준"}


def _point(place: dict[str, Any]) -> tuple[float, float]:
    return float(place["lat"]), float(place["lng"])


def _distance(a: tuple[float, float], b: tuple[float, float]) -> float:
    return distance_meters(a[0], a[1], b[0], b[1])


def nearest_neighbor_order(points: list[tuple[float, float]], start: tuple[float, float] | None) -> list[int]:
    """출발지(없으면 첫 번째 장소)에서 가장 가까운 곳을 차례로 고른다."""
    remaining = list(range(len(points)))
    order: list[int] = []
    if start is None:
        order.append(0)
        remaining.remove(0)
        current = points[0]
    else:
        current = start
    while remaining:
        nxt = min(remaining, key=lambda index: (_distance(current, points[index]), index))
        order.append(nxt)
        remaining.remove(nxt)
        current = points[nxt]
    return order


def _path_cost(
    order: list[int], points: list[tuple[float, float]], start: tuple[float, float] | None
) -> float:
    total = 0.0
    prev = start
    for index in order:
        if prev is not None:
            total += _distance(prev, points[index])
        prev = points[index]
    return total


def two_opt_order(
    order: list[int], points: list[tuple[float, float]], start: tuple[float, float] | None
) -> list[int]:
    """구간을 뒤집어 보며 총 이동 거리가 줄면 채택한다(출발점은 고정)."""
    seq = list(order)
    # 출발지가 없을 때는 첫 번째 장소가 출발점이므로 그 자리는 뒤집지 않는다.
    fixed = 1 if start is None else 0
    best = _path_cost(seq, points, start)
    improved = True
    guard = 0
    while improved and guard < 40:
        improved = False
        guard += 1
        for i in range(fixed, len(seq) - 1):
            for j in range(i + 2, len(seq) + 1):
                candidate = seq[:i] + list(reversed(seq[i:j])) + seq[j:]
                cost = _path_cost(candidate, points, start)
                if cost < best - 1e-6:
                    seq, best = candidate, cost
                    improved = True
    return seq


def _minutes(meters: float, mode: str) -> int:
    speed = MODE_SPEED_MPS.get(mode, MODE_SPEED_MPS["walk"])
    seconds = max(0.0, meters) / speed
    return max(1, int(round(seconds / 60.0))) if meters > 0 else 0


def plan_route(
    places: list[dict[str, Any]],
    *,
    start: dict[str, Any] | None = None,
    mode: str = "walk",
    return_to_start: bool = False,
) -> dict[str, Any]:
    """장소 목록(2곳 이상)과 출발지로 방문 순서·구간·합계를 만든다.

    `places`의 각 항목은 최소 `id`, `name`, `lat`, `lng`를 가진다. 좌표가 없는 항목은
    호출부에서 먼저 걸러야 한다(여기서는 있다고 본다).
    """
    mode = mode if mode in MODE_SPEED_MPS else "walk"
    start_point = (float(start["lat"]), float(start["lng"])) if start else None
    points = [_point(place) for place in places]
    initial = list(range(len(places)))
    ordered = two_opt_order(nearest_neighbor_order(points, start_point), points, start_point)

    stops: list[dict[str, Any]] = []
    legs: list[dict[str, Any]] = []
    polyline: list[list[float]] = [[start_point[0], start_point[1]]] if start_point else []
    cumulative_distance = 0.0
    cumulative_minutes = 0
    prev_point = start_point
    prev_order: int | None = None

    for position, index in enumerate(ordered, start=1):
        place = places[index]
        point = points[index]
        leg_distance = _distance(prev_point, point) if prev_point is not None else 0.0
        leg_minutes = _minutes(leg_distance, mode)
        cumulative_distance += leg_distance
        cumulative_minutes += leg_minutes
        segment = {
            "distance_m": int(round(leg_distance)),
            "distance_label": distance_label(leg_distance) if prev_point is not None else None,
            "duration_min": leg_minutes,
        }
        stops.append(
            {
                "order": position,
                "place_id": place.get("id"),
                "name": place.get("name"),
                "region": place.get("region"),
                "address": place.get("address"),
                "category": place.get("category"),
                "lat": point[0],
                "lng": point[1],
                "segment_from_prev": segment,
                "cumulative_distance_m": int(round(cumulative_distance)),
                "cumulative_duration_min": cumulative_minutes,
            }
        )
        if prev_point is not None:
            legs.append(
                {
                    "from_order": prev_order,
                    "to_order": position,
                    "to_place_id": place.get("id"),
                    **segment,
                }
            )
        polyline.append([point[0], point[1]])
        prev_point = point
        prev_order = position

    return_leg = None
    if return_to_start and start_point is not None and prev_point is not None:
        back = _distance(prev_point, start_point)
        return_leg = {
            "distance_m": int(round(back)),
            "distance_label": distance_label(back),
            "duration_min": _minutes(back, mode),
        }
        cumulative_distance += back
        cumulative_minutes += return_leg["duration_min"]
        polyline.append([start_point[0], start_point[1]])

    total = {
        "distance_m": int(round(cumulative_distance)),
        "distance_label": distance_label(cumulative_distance),
        "duration_min": cumulative_minutes,
        "stop_count": len(stops),
        "return_to_start": bool(return_to_start and return_leg is not None),
        "return_leg": return_leg,
    }
    return {
        "mode": mode,
        "mode_label": MODE_LABELS[mode],
        "mode_hint": MODE_HINTS[mode],
        "start": (
            {"lat": start_point[0], "lng": start_point[1], "label": (start or {}).get("label")}
            if start_point
            else None
        ),
        "stops": stops,
        "legs": legs,
        "total": total,
        "polyline": polyline,
        # 고른 순서와 계산된 방문 순서가 다르면 화면에서 "순서를 바꿨어요"를 보여 준다.
        "optimized": ordered != initial,
        "warning": "직선 거리와 평균 속도로 계산한 어림값이에요. 실제 길찾기는 아래 지도 앱에서 확인해 주세요.",
    }
