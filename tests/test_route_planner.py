"""동선 짜기(핀맵 보완): 최근접 이웃 + 2-opt, 구간·합계, 출발지, 소유자 경계."""

from __future__ import annotations

from itertools import permutations

import pytest

from app.services import route_planner


def _dist(a, b):
    from app.services.geo import distance_meters

    return distance_meters(a[0], a[1], b[0], b[1])


def _path(order, points, start):
    prev = start
    total = 0.0
    for index in order:
        if prev is not None:
            total += _dist(prev, points[index])
        prev = points[index]
    return total


def test_two_opt_is_never_worse_than_nearest_neighbor():
    start = (37.5000, 127.0000)
    points = [(37.51, 127.01), (37.52, 127.00), (37.505, 127.03), (37.53, 127.04), (37.49, 126.99)]
    nn = route_planner.nearest_neighbor_order(points, start)
    improved = route_planner.two_opt_order(nn, points, start)
    assert _path(improved, points, start) <= _path(nn, points, start) + 1e-6


def test_plan_finds_optimal_order_for_small_set():
    start = (0.0, 0.0)
    points = [(0.0, 1.0), (0.0, 2.0), (1.0, 2.0), (2.0, 0.0)]
    best = min(permutations(range(len(points))), key=lambda order: _path(order, points, start))
    best_cost = _path(best, points, start)

    plan = route_planner.plan_route(
        [{"id": f"pl_{index}", "name": f"곳 {index}", "lat": lat, "lng": lng} for index, (lat, lng) in enumerate(points)],
        start={"lat": 0.0, "lng": 0.0, "label": "출발"},
        mode="walk",
    )
    assert (plan["total"]["distance_m"] - round(best_cost)) <= 1
    assert plan["polyline"][0] == [0.0, 0.0]
    assert len(plan["polyline"]) == len(points) + 1
    assert [stop["order"] for stop in plan["stops"]] == [1, 2, 3, 4]


def test_plan_without_start_keeps_first_place_as_departure():
    places = [
        {"id": "pl_a", "name": "A", "lat": 37.50, "lng": 127.00},
        {"id": "pl_b", "name": "B", "lat": 37.60, "lng": 127.10},
        {"id": "pl_c", "name": "C", "lat": 37.5005, "lng": 127.0005},
    ]
    plan = route_planner.plan_route(places, start=None)
    assert plan["stops"][0]["place_id"] == "pl_a"
    assert plan["stops"][0]["segment_from_prev"]["distance_m"] == 0
    assert plan["start"] is None
    assert len(plan["legs"]) == 2


def test_car_mode_is_faster_than_walk():
    places = [
        {"id": "pl_a", "name": "A", "lat": 37.50, "lng": 127.00},
        {"id": "pl_b", "name": "B", "lat": 37.55, "lng": 127.05},
    ]
    walk = route_planner.plan_route(places, mode="walk")
    car = route_planner.plan_route(places, mode="car")
    assert walk["total"]["distance_m"] == car["total"]["distance_m"]
    assert car["total"]["duration_min"] < walk["total"]["duration_min"]


def test_return_to_start_adds_return_leg():
    places = [
        {"id": "pl_a", "name": "A", "lat": 37.50, "lng": 127.00},
        {"id": "pl_b", "name": "B", "lat": 37.52, "lng": 127.02},
    ]
    plan = route_planner.plan_route(places, start={"lat": 37.49, "lng": 126.99}, return_to_start=True)
    assert plan["total"]["return_to_start"] is True
    assert plan["total"]["return_leg"]["distance_m"] > 0
    assert plan["polyline"][-1] == [37.49, 126.99]


# --------------------------------------------------------------------------- #
# API
# --------------------------------------------------------------------------- #
def _save(client, headers=None, **payload):
    body = {"name": "동선 카페", "region": "성수동", "category": "카페", "lat": 37.5445, "lng": 127.0557, **payload}
    response = client.post("/api/places", json=body, headers=headers or {})
    assert response.status_code == 201, response.text
    return response.json()


def test_route_api_orders_stops_and_links_maps(client):
    a = _save(client, name="동선 A", lat=37.5445, lng=127.0557)
    b = _save(client, name="동선 B", lat=37.5745, lng=126.9897)
    c = _save(client, name="동선 C", lat=37.5623, lng=126.9255)

    resp = client.post(
        "/api/route",
        json={"place_ids": [b["id"], c["id"], a["id"]], "start": {"lat": 37.55, "lng": 127.0, "label": "현재 위치"}},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["mode"] == "walk"
    assert body["total"]["stop_count"] == 3
    assert body["total"]["distance_m"] > 0
    assert body["total"]["duration_min"] > 0
    assert len(body["legs"]) == 3
    assert len(body["polyline"]) == 4
    assert body["start"]["label"] == "현재 위치"
    assert all(stop["route_links"]["kakao"]["app"].startswith("kakaomap://") for stop in body["stops"])
    assert all(stop["route_links"]["naver"]["app"].startswith("nmap://") for stop in body["stops"])
    assert body["generated_at"]
    assert "직선 거리" in body["warning"]
    # 방문 순서는 1부터 이어지고, 누적 거리는 늘어난다.
    assert [stop["order"] for stop in body["stops"]] == [1, 2, 3]
    cumulative = [stop["cumulative_distance_m"] for stop in body["stops"]]
    assert cumulative == sorted(cumulative)


def test_route_api_requires_two_places(client):
    a = _save(client, name="한 곳뿐")
    resp = client.post("/api/route", json={"place_ids": [a["id"]]})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_request"


def test_route_api_rejects_places_without_coords(client):
    _save(client, name="좌표 있는 곳")
    no_coords = client.post("/api/places", json={"name": "좌표 없는 곳", "lat": None, "lng": None}).json()
    if no_coords["has_coords"]:  # 오프라인 사전이 좌표를 채우면 이 테스트는 의미가 없다.
        pytest.skip("오프라인 지오코딩이 좌표를 채웠어요")
    other = _save(client, name="좌표 있는 둘째")
    resp = client.post("/api/route", json={"place_ids": [no_coords["id"], other["id"]]})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "no_coords"


def test_route_api_is_scoped_to_my_places(client, login, bearer):
    mine = _save(client, name="내 동선 카페")
    other = bearer(login("apple", "route-other")["access_token"])
    theirs = _save(client, other, name="남의 동선 카페")
    resp = client.post("/api/route", json={"place_ids": [mine["id"], theirs["id"]]})
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "place_not_found"
