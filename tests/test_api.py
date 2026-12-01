"""API 통합 테스트 (네트워크 없이)."""

from __future__ import annotations

SAMPLE_CAPTION = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["version"] == "0.1.0"
    assert body["places"] >= 4  # 샘플 시드


def test_seed_data_is_marked_as_sample(client):
    items = client.get("/api/places").json()["items"]
    assert len(items) >= 4
    assert all(item["is_sample"] for item in items)
    names = {item["name"] for item in items}
    assert "어니언 성수" in names


def test_create_get_patch_delete(client):
    created = client.post(
        "/api/places",
        json={
            "name": "테스트 카페",
            "region": "성수동",
            "category": "카페",
            "menus": [{"name": "라떼", "price": 6000}],
            "tags": ["데이트", "존재하지않는태그"],
        },
    )
    assert created.status_code == 201
    place = created.json()
    assert place["id"].startswith("pl_")
    assert place["tags"] == ["데이트"]  # 사전에 없는 태그는 버린다
    assert place["lat"] is not None and place["coord_accuracy"] == "approx"  # 오프라인 사전 좌표
    assert place["has_coords"] is True

    fetched = client.get(f"/api/places/{place['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "테스트 카페"

    patched = client.patch(
        f"/api/places/{place['id']}",
        json={"rating": 5, "status": "visited", "note": "커피 맛있음"},
    )
    assert patched.status_code == 200
    assert patched.json()["rating"] == 5
    assert patched.json()["status"] == "visited"

    deleted = client.delete(f"/api/places/{place['id']}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": place["id"]}
    assert client.get(f"/api/places/{place['id']}").status_code == 404


def test_unknown_place_returns_404_shape(client):
    resp = client.get("/api/places/pl_nope")
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "not_found"


def test_empty_patch_is_400(client):
    place_id = client.get("/api/places").json()["items"][0]["id"]
    resp = client.patch(f"/api/places/{place_id}", json={})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "empty_body"


def test_create_requires_name(client):
    resp = client.post("/api/places", json={"name": ""})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_request"


def test_invalid_status_value(client):
    place_id = client.get("/api/places").json()["items"][0]["id"]
    resp = client.patch(f"/api/places/{place_id}", json={"status": "maybe"})
    assert resp.status_code == 422


def test_filters(client):
    client.post("/api/places", json={"name": "필터 카페", "region": "익선동", "category": "카페", "tags": ["혼밥", "가성비"]})
    tagged = client.get("/api/places", params={"tag": "혼밥"}).json()
    assert tagged["total"] >= 1
    assert all("혼밥" in item["tags"] for item in tagged["items"])

    visited = client.get("/api/places", params={"status": "visited"}).json()
    assert all(item["status"] == "visited" for item in visited["items"])

    searched = client.get("/api/places", params={"q": "필터"}).json()
    assert searched["total"] == 1
    assert searched["items"][0]["name"] == "필터 카페"

    all_places = client.get("/api/places", params={"tag": "전체"}).json()
    assert all_places["total"] == client.get("/api/places").json()["total"]


def test_extract_from_caption(client):
    resp = client.post("/api/places/extract", json={"text": SAMPLE_CAPTION})
    assert resp.status_code == 200
    body = resp.json()
    draft = body["draft"]
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert "데이트" in draft["tags"]
    assert 0.5 < body["confidence"] <= 1.0
    assert body["seek_text"] is False
    assert body["saved"] is None


def test_extract_and_save(client):
    before = client.get("/api/places").json()["total"]
    resp = client.post("/api/places/extract", json={"text": SAMPLE_CAPTION, "save": True})
    body = resp.json()
    assert body["saved"]["name"] == "어니언 성수"
    after = client.get("/api/places").json()["total"]
    assert after == before + 1


def test_extract_empty_input_is_400(client):
    resp = client.post("/api/places/extract", json={})
    assert resp.status_code == 422 or resp.status_code == 400
    assert resp.json()["error"]["code"] in {"empty_input", "invalid_request"}

    resp2 = client.post("/api/places/extract", json={"url": "   ", "text": ""})
    assert resp2.status_code in (400, 422)


def test_extract_instagram_url_without_meta_seeks_text(client, monkeypatch):
    """인스타 로그인 벽 상황을 흉내: 캡션 붙여넣기를 요청해야 한다."""
    from app.services import extractor

    def fake_fetcher(url: str):
        return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": "<html>login</html>"}

    monkeypatch.setattr(extractor, "fetch_page_meta", fake_fetcher)
    resp = client.post("/api/places/extract", json={"url": "https://www.instagram.com/p/Cabc123/"})
    body = resp.json()
    assert resp.status_code == 200
    assert body["seek_text"] is True
    assert body["signals"]["fetched_source"] == "instagram_blocked"
    assert any("캡션" in warning for warning in body["warnings"])


def test_recommendations(client):
    resp = client.get("/api/recommendations", params={"mood": "sweet", "limit": 2})
    assert resp.status_code == 200
    body = resp.json()
    assert body["mood"] == "sweet"
    assert body["mood_label"]
    assert 1 <= len(body["items"]) <= 2
    for item in body["items"]:
        assert 0 <= item["score"] <= 1
        assert item["place"]["id"]
        assert item["reason"]


def test_meta(client):
    body = client.get("/api/meta").json()
    assert "혼밥" in body["tags"]
    assert "카페" in body["categories"]
    assert {"key": "rainy", "label": "비 오는 날"} in body["moods"]
    assert body["stats"]["total"] >= 4


def test_share_route_serves_app(client):
    resp = client.get("/share", params={"url": "https://www.instagram.com/p/Cabc123/"})
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]
