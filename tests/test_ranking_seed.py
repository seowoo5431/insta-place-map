"""핫플 시드(#49): 사용자 저장이 모자라 순위가 빌 때도 첫 화면이 비지 않는다.

- 시드의 이름·주소·좌표는 공공데이터 카탈로그에서 확인된 것만 쓴다(지어낸 좌표 금지).
- 카탈로그에 없으면 시드를 내려보내지 않는다(예전처럼 빈 화면 + 안내).
- 시드 항목도 1탭으로 내 지도에 담긴다(두 번째부터는 created=False).
"""

from __future__ import annotations

import sqlite3
from contextlib import closing

import pytest

from app import db
from app.services import ranking_seed

SEED_ROWS = [
    # 이름, 이름키, 주소, 카테고리, 좌표
    ("성심당본점", "성심당본점", "대전 중구 대종로480번길 15", "제과점", 36.3275, 127.4270),
    ("어니언 성수", "어니언성수", "서울 성동구 아차산로9길 8", "카페", 37.5447, 127.0547),
    ("남산서울타워", "남산서울타워", "서울 용산구 남산공원길 105", "관광지", 37.5512, 126.9882),
]


@pytest.fixture()
def catalog(tmp_path, monkeypatch):
    filename = tmp_path / "seed_venues.sqlite"
    with closing(sqlite3.connect(filename)) as conn, conn:
        conn.execute(
            "CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
            "phone TEXT, source TEXT, lat REAL, lng REAL)"
        )
        for name, key, address, category, lat, lng in SEED_ROWS:
            conn.execute(
                "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (key, name, address, category, "", "shops", lat, lng),
            )
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(filename))
    ranking_seed.clear_cache()
    db.clear_ranking_cache()
    yield filename
    ranking_seed.clear_cache()


def _seeded_keys(body: dict) -> list[str]:
    return [item["key"] for item in body["items"]]


def test_seed_fills_empty_ranking_with_verified_places(client, catalog):
    body = client.get("/api/rankings").json()
    assert body["seeded"] is True
    assert body["empty"] is False
    assert body["message"] == "아직 순위가 쌓이는 중이에요. 지금은 땅콩이 고른 후보를 보여 드려요."
    assert _seeded_keys(body) == ["seed:성심당", "seed:어니언", "seed:남산서울타워"]
    first = body["items"][0]
    assert first["rank"] == 1
    assert first["seed"] is True
    assert first["save_count"] == 0
    assert first["user_count"] == 0
    assert first["name"] == "성심당본점"
    assert first["address"] == "대전 중구 대종로480번길 15"
    assert first["lat"] == pytest.approx(36.3275)
    assert first["has_coords"] is True


def test_seed_does_not_hide_real_rankings(client, catalog, login, bearer):
    headers = bearer(login("apple", "seed-real")["access_token"])
    for index in range(2):
        response = client.post(
            "/api/places",
            params={"allow_duplicate": "true"},
            json={"name": "진짜 인기 카페", "region": "합정동", "category": "카페"},
            headers=headers if index == 0 else {},
        )
        assert response.status_code == 201

    body = client.get("/api/rankings").json()
    assert body["seeded"] is False
    assert [item["name"] for item in body["items"]] == ["진짜 인기 카페"]
    assert all(item.get("seed") is None for item in body["items"])
    assert body["message"] is None


def test_seed_respects_category_and_region_filters(client, catalog):
    cafes = client.get("/api/rankings", params={"category": "카페"}).json()
    assert [item["name"] for item in cafes["items"]] == ["성심당본점", "어니언 성수"]

    nothing = client.get("/api/rankings", params={"category": "숙소"}).json()
    assert nothing["items"] == []
    assert nothing["seeded"] is False
    assert nothing["empty"] is True

    daejeon = client.get("/api/rankings", params={"region": "대전"}).json()
    assert [item["name"] for item in daejeon["items"]] == ["성심당본점"]


def test_seed_can_be_turned_off(client, catalog, monkeypatch):
    monkeypatch.setenv("PINMAP_RANKING_SEED", "0")
    body = client.get("/api/rankings").json()
    assert body["items"] == []
    assert body["seeded"] is False
    assert body["empty"] is True
    assert body["message"]


def test_seed_save_is_one_tap_and_idempotent(client, catalog, login, bearer):
    headers = bearer(login("apple", "seed-saver")["access_token"])
    key = "seed:성심당"

    first = client.post(f"/api/rankings/{key}/save", headers=headers)
    assert first.status_code == 201, first.text
    body = first.json()
    assert body["created"] is True
    assert body["place"]["name"] == "성심당본점"
    assert body["place"]["address"] == "대전 중구 대종로480번길 15"
    assert body["place"]["lat"] == pytest.approx(36.3275)
    assert body["place"]["status"] == "before"

    again = client.post(f"/api/rankings/{key}/save", headers=headers)
    assert again.status_code == 200
    assert again.json()["created"] is False
    assert again.json()["place"]["id"] == body["place"]["id"]

    # 내 지도에도 한 곳만 생겼다.
    mine = client.get("/api/places", headers=headers).json()["items"]
    assert [place["name"] for place in mine].count("성심당본점") == 1
    # 담고 나면 순위 응답에서 이미 담은 항목으로 표시된다.
    ranking = client.get("/api/rankings", headers=headers).json()
    saved = next(item for item in ranking["items"] if item["key"] == key)
    assert saved["already_saved"] is True


def test_seed_save_unknown_key_is_404(client, catalog):
    assert client.post("/api/rankings/seed:없는가게/save").status_code == 404


def test_without_catalog_ranking_is_empty(client, monkeypatch, tmp_path):
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "missing.sqlite"))
    ranking_seed.clear_cache()
    body = client.get("/api/rankings").json()
    assert body["items"] == []
    assert body["seeded"] is False
    assert body["empty"] is True
