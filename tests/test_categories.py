"""6종 카테고리(맛집·카페·술집·쇼핑·숙소·기타) — 핀맵 보완."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from app import db


def test_meta_exposes_six_categories(client):
    body = client.get("/api/meta").json()
    assert body["categories"] == ["맛집", "카페", "술집", "쇼핑", "숙소", "기타"]


def test_legacy_category_values_are_normalized_on_create(client):
    for old, new in (("식당", "맛집"), ("디저트", "카페"), ("바", "술집")):
        created = client.post("/api/places", json={"name": f"옛 말 {old}", "category": old})
        assert created.status_code == 201, created.text
        assert created.json()["category"] == new

        filtered = client.get("/api/places", params={"category": new}).json()
        assert f"옛 말 {old}" in {item["name"] for item in filtered["items"]}


def test_unknown_category_is_rejected(client):
    resp = client.post("/api/places", json={"name": "이상한 곳", "category": "노래방"})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_request"


def test_category_quick_change_through_patch(client):
    created = client.post("/api/places", json={"name": "카테고리 바꿀 곳", "category": "카페"}).json()
    patched = client.patch(f"/api/places/{created['id']}", json={"category": "쇼핑"})
    assert patched.status_code == 200
    assert patched.json()["category"] == "쇼핑"
    assert client.get(f"/api/places/{created['id']}").json()["category"] == "쇼핑"


def test_legacy_rows_are_migrated_to_new_categories(tmp_path, monkeypatch):
    path = tmp_path / "legacy-category.db"
    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    conn = sqlite3.connect(str(path))
    conn.executescript(
        """
        CREATE TABLE places (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT, address TEXT,
            category TEXT NOT NULL DEFAULT '기타', menus TEXT NOT NULL DEFAULT '[]', summary TEXT,
            tags TEXT NOT NULL DEFAULT '[]', note TEXT, rating INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'before', lat REAL, lng REAL, coord_accuracy TEXT,
            source_url TEXT, source_text TEXT, is_sample INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        """
    )
    for index, category in enumerate(("식당", "디저트", "바"), start=1):
        conn.execute(
            "INSERT INTO places (id, name, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (f"pl_old{index}", f"옛 장소 {index}", category, "2026-11-01T10:00:00+09:00", "2026-11-01T10:00:00+09:00"),
        )
    conn.commit()
    conn.close()

    db.init_db(seed=False)

    with db.get_conn() as conn:
        rows = {row["name"]: row["category"] for row in conn.execute("SELECT name, category FROM places")}
    assert rows == {"옛 장소 1": "맛집", "옛 장소 2": "카페", "옛 장소 3": "술집"}
    assert Path(path).exists()


def test_extractor_classifies_new_categories(client):
    shopping = client.post("/api/places/extract", json={"text": "📍한남동 편집샵 무신사 스탠다드\n쇼핑하기 좋은 소품샵"}).json()
    assert shopping["draft"]["category"] == "쇼핑"

    stay = client.post("/api/places/extract", json={"text": "📍성수동 호텔 더블유\n주말 숙소로 좋은 호텔"}).json()
    assert stay["draft"]["category"] == "숙소"
