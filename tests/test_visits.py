"""방문 도장 저장·취소·통계 계약."""

import pytest


def test_visit_round_trip(client, login, bearer):
    headers = bearer(login()["access_token"])
    place = client.post("/api/places", headers=headers, json={"name": "도장 카페", "note": "개인 메모"}).json()
    url = f"/api/places/{place['id']}"
    updated = client.patch(url, headers=headers, json={
        "visited": True, "visit_note": "  라떼가 좋아요  ", "visit_verdict": "love",
    }).json()
    assert updated["visited"] is True and updated["status"] == "visited"
    assert updated["visited_at"].endswith("+09:00")
    assert updated["visit_note"] == "라떼가 좋아요" and updated["visit_verdict"] == "love"
    assert client.get(url, headers=headers).json() == updated
    stats = client.get("/api/meta", headers=headers).json()["stats"]
    assert (stats["visited"], stats["love"], stats["ok"], stats["skip"]) == (1, 1, 0, 0)

    cleared = client.patch(url, headers=headers, json={"visited": False}).json()
    assert cleared["status"] == "before" and cleared["visited"] is False
    assert all(cleared[key] is None for key in ("visited_at", "visit_verdict", "visit_note"))
    assert cleared["note"] == "개인 메모"
    assert client.get("/api/meta", headers=headers).json()["stats"]["love"] == 0


@pytest.mark.parametrize("verdict", ["love", "ok", "skip"])
def test_legacy_status_and_stats(client, login, bearer, verdict):
    headers = bearer(login()["access_token"])
    place = client.post("/api/places", headers=headers, json={"name": "식당"}).json()
    url = f"/api/places/{place['id']}"
    updated = client.patch(url, headers=headers, json={
        "status": "visited", "visited_at": "2026-12-02T09:30:00+09:00",
        "visit_verdict": verdict, "visit_note": "   ",
    }).json()
    assert updated["visited"] is True and updated["visit_note"] is None
    assert updated["visited_at"] == "2026-12-02T09:30:00+09:00"
    assert client.get("/api/meta", headers=headers).json()["stats"][verdict] == 1
    cleared = client.patch(url, headers=headers, json={"status": "before"}).json()
    assert cleared["visited"] is False and cleared["visit_verdict"] is None


def test_visit_validation_and_owner_scope(client, login, bearer):
    headers = bearer(login("apple", "stamper")["access_token"])
    other = bearer(login("apple", "other")["access_token"])
    place = client.post("/api/places", headers=headers, json={"name": "식당"}).json()
    url = f"/api/places/{place['id']}"
    assert client.patch(url, headers=headers, json={"visit_verdict": "great"}).status_code == 422
    assert client.patch(url, headers=headers, json={"visit_note": "가" * 121}).status_code == 422
    assert client.patch(url, headers=other, json={"visited": True}).status_code == 404
