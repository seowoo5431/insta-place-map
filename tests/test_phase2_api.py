"""2단계 서버 보완: 이 지역 재검색(bbox)·칩 필터·세부 업종·일괄 삭제·영업시간 배치·검색 한도."""

from __future__ import annotations

from app import db


def _create(client, headers, **payload):
    response = client.post("/api/places", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _seed_grid(client, headers):
    """좌표가 다른 세 곳: 성수동 2곳 + 연남동 1곳."""
    first = _create(client, headers, name="성수 베이커리", region="성수동", category="카페",
                    sub_category="베이커리", lat=37.5445, lng=127.0557, coord_accuracy="manual")
    second = _create(client, headers, name="성수 브런치", region="성수동", category="카페",
                     sub_category="브런치", lat=37.5455, lng=127.0567, coord_accuracy="manual")
    third = _create(client, headers, name="연남 국수", region="연남동", category="맛집",
                    sub_category="국수", lat=37.5625, lng=126.9255, coord_accuracy="manual")
    return first, second, third


def test_bbox_returns_only_places_in_view_and_counts_them(client, login, bearer):
    headers = bearer(login("apple", "bbox")["access_token"])
    first, second, third = _seed_grid(client, headers)

    # 성수동 두 곳만 들어오는 영역(서,남,동,북).
    response = client.get(
        "/api/places",
        params={"bbox": "127.0500,37.5400,127.0600,37.5500"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    ids = {item["id"] for item in body["items"]}
    assert ids == {first["id"], second["id"]}
    assert body["matched"] == 2
    assert body["region_label"] == "성수동"
    assert third["id"] not in ids


def test_bbox_count_only_is_cheap_and_reports_badge(client, login, bearer):
    headers = bearer(login("apple", "bbox-count")["access_token"])
    _seed_grid(client, headers)

    response = client.get(
        "/api/places",
        params={"bbox": "127.0500,37.5400,127.0600,37.5500", "count_only": "true"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["items"] == []
    assert body["matched"] == 2
    assert body["region_label"] == "성수동"


def test_bbox_rejects_broken_bounds(client, login, bearer):
    headers = bearer(login("apple", "bbox-bad")["access_token"])
    for value in ("1,2,3", "127.06,37.54,127.05,37.55", "abc"):
        response = client.get("/api/places", params={"bbox": value}, headers=headers)
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_bbox"


def test_region_and_sub_category_filters(client, login, bearer):
    headers = bearer(login("apple", "chips")["access_token"])
    first, second, third = _seed_grid(client, headers)

    by_region = client.get("/api/places", params={"region": "성수동"}, headers=headers).json()
    assert {item["id"] for item in by_region["items"]} == {first["id"], second["id"]}
    assert by_region["matched"] == 2

    by_sub = client.get("/api/places", params={"sub_category": "브런치"}, headers=headers).json()
    assert [item["id"] for item in by_sub["items"]] == [second["id"]]
    assert by_sub["items"][0]["sub_category"] == "브런치"
    assert third["sub_category"] == "국수"


def test_sub_category_is_searchable(client, login, bearer):
    headers = bearer(login("apple", "sub-q")["access_token"])
    _create(client, headers, name="어니언", region="성수동", category="카페", sub_category="베이커리")
    found = client.get("/api/places", params={"q": "베이커리"}, headers=headers).json()
    assert [item["name"] for item in found["items"]] == ["어니언"]


def test_batch_delete_removes_only_my_places(client, login, bearer):
    mine = bearer(login("apple", "batch-a")["access_token"])
    other = bearer(login("apple", "batch-b")["access_token"])
    first, second, _third = _seed_grid(client, mine)
    foreign = _create(client, other, name="남의 집", category="기타")

    response = client.post(
        "/api/places/batch-delete",
        json={"place_ids": [first["id"], second["id"], foreign["id"], "pl_missing"]},
        headers=mine,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["count"] == 2
    assert set(body["deleted"]) == {first["id"], second["id"]}
    assert set(body["missing"]) == {foreign["id"], "pl_missing"}
    # 남의 장소는 그대로 남는다.
    assert client.get(f"/api/places/{foreign['id']}", headers=other).status_code == 200


def test_batch_opening_hours_without_key_says_unavailable(client, login, bearer, monkeypatch):
    from app.services import venue_hours

    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "")
    headers = bearer(login("apple", "hours-off")["access_token"])
    place = _create(client, headers, name="키 없는 가게", category="카페")

    response = client.post("/api/places/hours", json={"place_ids": [place["id"]]}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == {"available": False, "items": {}}


def test_batch_opening_hours_reuses_cache_and_skips_other_owners(client, login, bearer, monkeypatch):
    from app.services import venue_hours

    hours = {
        "source": "google_places", "business_status": "OPERATIONAL", "open_now": True,
        "utc_offset_minutes": 540, "periods": [], "current_periods": None, "weekday_descriptions": None,
    }
    calls: list[str] = []
    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "test-key")
    monkeypatch.setattr(venue_hours, "is_cached", lambda place: False)
    monkeypatch.setattr(venue_hours, "lookup_hours", lambda place, key: calls.append(place["id"]) or hours)

    headers = bearer(login("apple", "hours-on")["access_token"])
    other = bearer(login("apple", "hours-other")["access_token"])
    first = _create(client, headers, name="열린 가게", category="카페", address="서울 성동구 성수동 1")
    foreign = _create(client, other, name="남의 가게", category="카페")

    response = client.post(
        "/api/places/hours",
        json={"place_ids": [first["id"], foreign["id"], "pl_missing"]},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["available"] is True
    assert set(body["items"]) == {first["id"]}
    assert body["items"][first["id"]]["open_now"] is True
    assert calls == [first["id"]]


def test_search_rate_limit_default_is_twenty_per_minute(monkeypatch):
    from app.main import _rate_window

    for name in ("PLACE_SEARCH_RATE_LIMIT", "PLACE_SEARCH_RATE_WINDOW"):
        monkeypatch.delenv(name, raising=False)
    limit, window = _rate_window("place_search", 5)
    assert limit == 20
    assert window == 60


def test_places_list_reports_total_matched_even_when_page_is_short(client, login, bearer):
    headers = bearer(login("apple", "matched")["access_token"])
    for index in range(5):
        _create(client, headers, name=f"목록 {index}", category="카페")
    page = client.get("/api/places", params={"limit": 2}, headers=headers).json()
    assert page["total"] == 2
    assert page["matched"] == 5


def test_sub_category_survives_update_and_view(client, login, bearer):
    headers = bearer(login("apple", "sub-update")["access_token"])
    place = _create(client, headers, name="팝업 가게", category="쇼핑", sub_category="팝업")
    updated = client.patch(f"/api/places/{place['id']}", json={"sub_category": "전시"}, headers=headers)
    assert updated.status_code == 200, updated.text
    assert updated.json()["sub_category"] == "전시"
    fetched = client.get(f"/api/places/{place['id']}", headers=headers).json()
    assert fetched["sub_category"] == "전시"
    assert db.get_place(place["id"], owner_id=None) is None, "남의 범위에서는 보이지 않는다"


def test_skip_geocode_keeps_place_without_location(client, login, bearer, monkeypatch):
    """위치 없이 일단 저장(#8): 이름으로 엉뚱한 좌표를 붙이지 않는다."""
    from app.services import geocode

    calls: list[str] = []
    monkeypatch.setattr(geocode, "geocode", lambda *args, **kwargs: calls.append("called") or (37.5, 127.0, "approx"))
    headers = bearer(login("apple", "no-loc")["access_token"])

    response = client.post(
        "/api/places", params={"skip_geocode": "true"}, headers=headers,
        json={"name": "친구 집", "category": "기타"},
    )
    assert response.status_code == 201, response.text
    place = response.json()
    assert place["lat"] is None and place["lng"] is None
    assert place["has_coords"] is False
    assert calls == []

    # 기본값은 그대로 지오코딩한다(기존 동작 보존).
    response = client.post("/api/places", headers=headers, json={"name": "지오코딩 가게", "category": "기타"})
    assert response.status_code == 201, response.text
    assert response.json()["has_coords"] is True
    assert calls == ["called"]


def test_web_visitor_without_app_saves_shared_map(client, login, bearer, monkeypatch):
    """앱이 없는 사람도 공유 링크에서 통째로 담는다(#13). 운영처럼 토큰 필수일 때."""
    from app import db

    headers = bearer(login("apple", "web-guest")["access_token"])
    _create(client, headers, name="성수 카페", region="성수동", category="카페")
    _create(client, headers, name="성수 베이커리", region="성수동", category="카페")
    shared = client.post("/api/collections", json={"title": "성수 코스"}, headers=headers)
    assert shared.status_code == 201, shared.text
    slug = shared.json()["slug"]

    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    # 토큰 없는 /clone 은 운영에서 401 — 그래서 웹 전용 길이 필요하다.
    assert client.post(f"/api/collections/{slug}/clone").status_code == 401

    response = client.post(f"/api/collections/{slug}/web-clone")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["created_count"] == 2
    assert body["total"] == 2
    assert body["user"]["provider"] == "guest"
    assert "owner_id" not in body and "owner_id" not in body["user"]
    token = body["access_token"]
    guest_id = body["user"]["id"]
    assert len(db.list_places(owner_id=guest_id, limit=10)) == 2

    # 같은 브라우저는 받은 토큰으로 /clone 을 부른다(계정을 또 만들지 않는다).
    again = client.post(f"/api/collections/{slug}/clone", headers=bearer(token))
    assert again.status_code == 200, again.text
    assert again.json()["created_count"] == 0
    assert again.json()["skipped_count"] == 2


def test_web_clone_unknown_link_is_404(client):
    response = client.post("/api/collections/zzzzzzzz/web-clone")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "share_not_found"
