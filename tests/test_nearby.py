"""근처 장소 조회(#12): Haversine 정확도·반경 필터·거리순·사용자 격리·좌표 미보유 제외·개인정보.

이 API는 사용자의 현재 위치를 **저장하지 않고**, 응답에도 요청 좌표를 되돌려주지 않는다.
"""

from __future__ import annotations

import math

import pytest

from app import db
from app.services import geo

# 성수동 인근 기준점 (어니언 성수 근처).
BASE_LAT = 37.5445
BASE_LNG = 127.0557


def _create(client, headers, **payload):
    body = {"name": "테스트 장소", "region": "성수동", "category": "카페", **payload}
    response = client.post("/api/places", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _nearby(client, headers, **params):
    query = {"lat": BASE_LAT, "lng": BASE_LNG, **params}
    return client.get("/api/places/nearby", params=query, headers=headers)


def _offset(lat: float, meters: float) -> float:
    """위도를 `meters`만큼 북쪽으로 옮긴 좌표(거리 테스트용)."""
    return lat + (meters / 111_320.0)


# --------------------------------------------------------------------------- #
# distance_meters / distance_label
# --------------------------------------------------------------------------- #
def test_distance_meters_is_zero_for_same_point():
    assert geo.distance_meters(BASE_LAT, BASE_LNG, BASE_LAT, BASE_LNG) == pytest.approx(0, abs=1e-6)


def test_distance_meters_matches_known_seoul_landmarks():
    # 서울시청(37.5665, 126.9780) ↔ 광화문(37.5759, 126.9769): 약 1.05km.
    city_hall = (37.5665, 126.9780)
    gwanghwamun = (37.5759, 126.9769)
    distance = geo.distance_meters(*city_hall, *gwanghwamun)
    assert 1_000 < distance < 1_100
    # 대칭: 방향을 바꿔도 같다.
    assert distance == pytest.approx(geo.distance_meters(*gwanghwamun, *city_hall), rel=1e-9)


def test_distance_meters_one_degree_of_latitude_is_about_111km():
    distance = geo.distance_meters(0, 0, 1, 0)
    assert distance == pytest.approx(111_195, rel=0.001)
    # 경도 1도는 적도에서만 같은 길이이고, 위도가 높아지면 짧아진다.
    equator = geo.distance_meters(0, 0, 0, 1)
    seoul = geo.distance_meters(37.5, 0, 37.5, 1)
    assert equator == pytest.approx(111_195, rel=0.001)
    assert 80_000 < seoul < 90_000


def test_distance_label_rounds_for_people():
    assert geo.distance_label(0) == "10m"
    assert geo.distance_label(44) == "40m"
    assert geo.distance_label(126) == "130m"
    assert geo.distance_label(999) == "1.0km"
    assert geo.distance_label(1_240) == "1.2km"
    assert geo.distance_label(12_400) == "12km"
    assert geo.distance_label(None) == "거리 없음"


def test_clamp_radius_keeps_limits():
    assert geo.clamp_radius(None) == geo.RADIUS_DEFAULT_M
    assert geo.clamp_radius(300) == 300
    assert geo.clamp_radius(10) == geo.RADIUS_MIN_M
    assert geo.clamp_radius(9_999) == geo.RADIUS_MAX_M
    assert geo.clamp_radius("500") == 500
    assert geo.clamp_radius(object()) == geo.RADIUS_DEFAULT_M  # type: ignore[arg-type]


# --------------------------------------------------------------------------- #
# /api/places/nearby
# --------------------------------------------------------------------------- #
def test_nearby_returns_only_user_places_within_radius_sorted_by_distance(client, login, bearer):
    me = login("apple", "nearby-me")
    headers = bearer(me["access_token"])

    far = _create(client, headers, name="반경 밖", lat=_offset(BASE_LAT, 1_200), lng=BASE_LNG)
    near = _create(client, headers, name="300m 앞", lat=_offset(BASE_LAT, 300), lng=BASE_LNG)
    closest = _create(client, headers, name="100m 앞", lat=_offset(BASE_LAT, 100), lng=BASE_LNG)

    body = _nearby(client, headers, radius_m=500).json()
    names = [item["name"] for item in body["items"]]
    assert names == ["100m 앞", "300m 앞"]
    assert far["id"] not in [item["id"] for item in body["items"]]

    first = body["items"][0]
    assert first["id"] == closest["id"]
    assert first["distance_m"] == pytest.approx(100, abs=5)
    assert first["distance_label"].endswith("m")
    assert body["items"][1]["id"] == near["id"]
    assert body["radius_m"] == 500
    assert body["status"] == "before"
    assert body["total"] == 2
    assert body["matched"] == 2


def test_nearby_respects_radius_argument(client, login, bearer):
    headers = bearer(login()["access_token"])
    _create(client, headers, name="600m 앞", lat=_offset(BASE_LAT, 600), lng=BASE_LNG)

    assert _nearby(client, headers, radius_m=300).json()["items"] == []
    assert [item["name"] for item in _nearby(client, headers, radius_m=500).json()["items"]] == []
    assert [item["name"] for item in _nearby(client, headers, radius_m=1_000).json()["items"]] == ["600m 앞"]


def test_nearby_excludes_places_without_coords(client, login, bearer):
    headers = bearer(login()["access_token"])
    # 오프라인 사전에도 없는 이름·지역이면 좌표 없이 저장된다(지오펜스 대상에서 제외).
    place = _create(client, headers, name="좌표미상 카페", region=None, address=None, lat=None, lng=None)
    assert place["has_coords"] is False

    body = _nearby(client, headers, radius_m=5_000).json()
    assert body["items"] == []


def test_nearby_filters_visited_by_default_and_puts_before_first_for_all(client, login, bearer):
    headers = bearer(login()["access_token"])
    visited = _create(client, headers, name="가 본 곳", lat=_offset(BASE_LAT, 50), lng=BASE_LNG)
    before = _create(
        client, headers, name="가 볼 곳", status="before", lat=_offset(BASE_LAT, 400), lng=BASE_LNG
    )
    patched = client.patch(f"/api/places/{visited['id']}", json={"status": "visited"}, headers=headers)
    assert patched.status_code == 200

    default_body = _nearby(client, headers).json()
    assert [item["name"] for item in default_body["items"]] == ["가 볼 곳"]

    all_body = _nearby(client, headers, status="all").json()
    # 가까워도 방문 완료는 뒤로: 거리(50m)보다 상태가 먼저다.
    assert [item["name"] for item in all_body["items"]] == ["가 볼 곳", "가 본 곳"]
    assert all_body["items"][1]["id"] == visited["id"]
    assert all_body["items"][0]["id"] == before["id"]


def test_nearby_is_isolated_per_user(client, login, bearer):
    me = login("apple", "owner-a")
    other = login("apple", "owner-b")
    _create(client, bearer(me["access_token"]), name="내 장소", lat=_offset(BASE_LAT, 80), lng=BASE_LNG)
    _create(client, bearer(other["access_token"]), name="남의 장소", lat=_offset(BASE_LAT, 90), lng=BASE_LNG)

    body = _nearby(client, bearer(me["access_token"])).json()
    assert [item["name"] for item in body["items"]] == ["내 장소"]
    other_body = _nearby(client, bearer(other["access_token"])).json()
    assert [item["name"] for item in other_body["items"]] == ["남의 장소"]
    # 응답에 소유자 식별자는 없다.
    assert "owner_id" not in str(body)


def test_nearby_limit_caps_items_but_keeps_matched_count(client, login, bearer):
    headers = bearer(login()["access_token"])
    for index in range(4):
        _create(client, headers, name=f"곳 {index}", lat=_offset(BASE_LAT, 20 + index * 20), lng=BASE_LNG)

    body = _nearby(client, headers, limit=2).json()
    assert len(body["items"]) == 2
    assert body["matched"] == 4
    assert body["total"] == 2


@pytest.mark.parametrize(
    "params",
    [
        {"radius_m": 4_999_999},  # 상한 초과
        {"radius_m": 0},
        {"status": "visited_only"},
        {"limit": 0},
    ],
)
def test_nearby_rejects_out_of_range_params(client, login, bearer, params):
    headers = bearer(login()["access_token"])
    assert _nearby(client, headers, **params).status_code == 422


def test_nearby_requires_valid_coordinates(client, login, bearer):
    headers = bearer(login()["access_token"])
    assert client.get("/api/places/nearby", headers=headers).status_code == 422
    assert client.get("/api/places/nearby?lat=91&lng=0", headers=headers).status_code == 422
    assert client.get("/api/places/nearby?lat=0&lng=181", headers=headers).status_code == 422


def test_nearby_does_not_echo_or_store_user_coordinates(client, login, bearer):
    me = login("apple", "privacy-me")
    headers = bearer(me["access_token"])
    _create(client, headers, name="내 장소", lat=_offset(BASE_LAT, 120), lng=BASE_LNG)

    # 지금 있는 곳(요청 좌표)은 저장 장소 좌표와 겹치지 않는 별도 지점이다.
    here_lat, here_lng = 37.5100, 127.0400
    body = client.get(
        "/api/places/nearby",
        params={"lat": here_lat, "lng": here_lng, "radius_m": 5_000},
        headers=headers,
    ).json()
    dumped = str(body)
    # 요청 좌표(현재 위치)는 응답 어디에도 되돌려주지 않는다.
    assert "37.51" not in dumped
    assert "127.04" not in dumped
    assert "center" not in body and "origin" not in body and "current_location" not in body
    # 대신 장소까지의 거리만 준다.
    assert body["items"] and isinstance(body["items"][0]["distance_m"], int)

    # 서버에는 위치 이력이 남지 않는다: 장소 테이블의 좌표 말고는 아무 데도 쓰지 않는다.
    places = db.list_places(limit=1_000)
    assert all((place.get("lat"), place.get("lng")) != (here_lat, here_lng) for place in places)


def test_distance_math_used_by_endpoint_matches_haversine(client, login, bearer):
    headers = bearer(login()["access_token"])
    north = _offset(BASE_LAT, 250)
    _create(client, headers, name="북쪽 250m", lat=north, lng=BASE_LNG)
    body = _nearby(client, headers).json()
    expected = geo.distance_meters(BASE_LAT, BASE_LNG, north, BASE_LNG)
    assert math.isclose(body["items"][0]["distance_m"], round(expected), abs_tol=1)


# --------------------------------------------------------------------------- #
# 액세스 로그에서 위치 좌표 지우기
# --------------------------------------------------------------------------- #
def test_nearby_query_is_redacted_from_access_logs():
    import logging

    from app import privacy

    record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("127.0.0.1:5555", "GET", "/api/places/nearby?lat=37.5445&lng=127.0557&radius_m=500", "1.1", 200),
        exc_info=None,
    )
    assert privacy.NearbyQueryLogFilter().filter(record) is True
    rendered = record.getMessage()
    assert "/api/places/nearby?lat=<redacted>&lng=<redacted>" in rendered
    assert "37.5445" not in rendered
    assert "127.0557" not in rendered
    # 다른 요청의 좌표도 같은 규칙으로 가린다(2차 점검 H7).
    other_route = logging.LogRecord(
        name="uvicorn.access", level=logging.INFO, pathname=__file__, lineno=1,
        msg='%s - "%s %s HTTP/%s" %d', args=("127.0.0.1:5555", "GET", "/api/discover?lat=35.1&lng=129.0", "1.1", 200),
        exc_info=None,
    )
    privacy.NearbyQueryLogFilter().filter(other_route)
    assert "35.1" not in other_route.getMessage()
    # 좌표가 없는 요청은 그대로 남긴다.
    other = logging.LogRecord(
        name="uvicorn.access", level=logging.INFO, pathname=__file__, lineno=1,
        msg='%s - "%s %s HTTP/%s" %d', args=("127.0.0.1:5555", "GET", "/api/places?tag=x", "1.1", 200), exc_info=None,
    )
    privacy.NearbyQueryLogFilter().filter(other)
    assert "/api/places?tag=x" in other.getMessage()


def test_install_access_log_filter_is_idempotent():
    import logging

    from app import privacy

    logger = logging.getLogger("uvicorn.access")
    privacy.install_access_log_filter()
    privacy.install_access_log_filter()
    assert sum(isinstance(item, privacy.NearbyQueryLogFilter) for item in logger.filters) == 1
