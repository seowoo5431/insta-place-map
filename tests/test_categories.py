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


def test_public_venue_food_categories_are_restaurants():
    """공공 상가데이터 음식점 업종은 `맛집`으로 접힌다.

    `기타`로 접히면 앱이 네이버 메뉴를 묻지 않아(`맛집·카페·술집`만 묻는다) 메뉴가 늘
    비어 보인다(2026-12-13 `운탄 중리점` = `백반/한정식`).
    """
    from app.services.categories import group_from_category

    for raw in (
        "백반/한정식", "국수/칼국수", "김밥/만두", "돈까스/회/일식", "육류,고기",
        "찜/탕", "구이", "족발/보쌈", "냉면", "초밥/롤", "파스타", "양꼬치",
        # 실서버 공공 상가데이터에서 실제로 본 업종(2026-12-13 표본).
        "중국집", "경양식", "냉면/밀면", "일식 회/초밥", "곱창 전골/구이",
        "돼지고기 구이/찜", "마라탕/훠궈", "베트남식 전문", "치킨",
        # 전국 상가데이터 소분류 247종 전수 확인(2026-12-13)에서 남아 있던 `버거`.
        "버거",
    ):
        assert group_from_category(raw) == "맛집", raw
    assert group_from_category("빵/도넛") == "카페"
    assert group_from_category("요리 주점") == "술집"
    # 고기·반찬을 파는 소매점은 `쇼핑`(식당 이름이 붙으면 위 `맛집`이 먼저 걸린다).
    assert group_from_category("정육점") == "쇼핑"
    assert group_from_category("반찬/식료품 소매업") == "쇼핑"
    assert group_from_category("정육식당") == "맛집"
    # 음식점이 아닌 공공 자료(병원·약국·미용실)는 그대로 `기타`.
    for raw in ("병원", "일반병원", "종합병원", "치과의원", "한의원", "약국", "미용실", "노래방", "만화방"):
        assert group_from_category(raw) == "기타", raw


def test_saved_placeholder_category_is_reclassified_on_start(tmp_path, monkeypatch):
    """예전에 `기타`로 저장된 음식점은 시작할 때 업종으로 다시 분류된다(멱등)."""
    path = tmp_path / "venue-category.db"
    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    conn = sqlite3.connect(str(path))
    conn.executescript(
        """
        CREATE TABLE places (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT, address TEXT,
            category TEXT NOT NULL DEFAULT '기타', sub_category TEXT,
            menus TEXT NOT NULL DEFAULT '[]', summary TEXT,
            tags TEXT NOT NULL DEFAULT '[]', note TEXT, rating INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'before', lat REAL, lng REAL, coord_accuracy TEXT,
            source_url TEXT, source_text TEXT, is_sample INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        """
    )
    rows = (
        ("pl_food", "운탄 중리점", "기타", "백반/한정식"),
        ("pl_hospital", "혜화병원", "기타", "병원"),
        ("pl_empty", "업종 모르는 곳", "기타", None),
        ("pl_cafe", "카페 온도", "카페", "백반/한정식"),  # 사용자가 고른 값은 건드리지 않는다
    )
    for place_id, name, category, sub_category in rows:
        conn.execute(
            "INSERT INTO places (id, name, category, sub_category, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (place_id, name, category, sub_category, "2026-12-01T10:00:00+09:00", "2026-12-01T10:00:00+09:00"),
        )
    conn.commit()
    conn.close()

    db.init_db(seed=False)
    db.init_db(seed=False)  # 두 번 돌려도 그대로(멱등)

    with db.get_conn() as conn:
        categories = {row["id"]: row["category"] for row in conn.execute("SELECT id, category FROM places")}
    assert categories == {
        "pl_food": "맛집",
        "pl_hospital": "기타",
        "pl_empty": "기타",
        "pl_cafe": "카페",
    }


def test_map_symbol_save_keeps_restaurant_category(client, login, bearer, monkeypatch, tmp_path):
    """지도 핀으로 담은 음식점은 `맛집`으로 저장된다.

    앱(`useVenueMenu`)은 `맛집·카페·술집`일 때만 네이버 메뉴를 부른다. 공공 상가데이터의
    `백반/한정식`이 `기타`로 저장되면 메뉴가 영영 비어 보인다(2026-12-13 `운탄 중리점`).
    """
    import sqlite3
    from contextlib import closing

    filename = tmp_path / "venues.sqlite"
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(filename))
    with closing(sqlite3.connect(filename)) as conn, conn:
        conn.execute(
            "CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
            "phone TEXT, source TEXT, lat REAL, lng REAL)"
        )
        conn.execute(
            "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ("운탄중리", "운탄 중리점", "대전광역시 대덕구 중리로 18", "백반/한정식", "", "shops", 36.3605, 127.4255),
        )
    headers = bearer(login()["access_token"])
    payload = {
        "q": "운탄 중리점", "lat": 36.3605, "lng": 127.4255,
        "name": "운탄 중리점", "address": "대전광역시 대덕구 중리로 18",
    }
    reply = client.post("/api/places/map-symbol", json=payload, headers=headers)
    assert reply.status_code == 200, reply.text
    place = reply.json()["place"]
    assert place["category"] == "맛집"
    assert place["sub_category"] == "백반/한정식"


def test_extractor_classifies_new_categories(client):
    shopping = client.post("/api/places/extract", json={"text": "📍한남동 편집샵 무신사 스탠다드\n쇼핑하기 좋은 소품샵"}).json()
    assert shopping["draft"]["category"] == "쇼핑"

    stay = client.post("/api/places/extract", json={"text": "📍성수동 호텔 더블유\n주말 숙소로 좋은 호텔"}).json()
    assert stay["draft"]["category"] == "숙소"
