"""SQLite 저장소.

MVP 단계에서는 별도 ORM 없이 표준 sqlite3만 사용한다.
앱(웹/iOS) 규모가 커지면 이 모듈만 교체하면 되도록 CRUD를 한곳에 모아 둔다.
"""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))
DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "places.db"

CATEGORIES = ["식당", "카페", "디저트", "바", "기타"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS places (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    region         TEXT,
    address        TEXT,
    category       TEXT NOT NULL DEFAULT '기타',
    menus          TEXT NOT NULL DEFAULT '[]',
    summary        TEXT,
    tags           TEXT NOT NULL DEFAULT '[]',
    note           TEXT,
    rating         INTEGER NOT NULL DEFAULT 0,
    status         TEXT NOT NULL DEFAULT 'before',
    lat            REAL,
    lng            REAL,
    coord_accuracy TEXT,
    source_url     TEXT,
    source_text    TEXT,
    station        TEXT,
    is_sample      INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_status ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_created ON places(created_at DESC);
"""

# 지오코딩 결과 캐시(TTL). 같은 질의의 외부 API 호출을 줄인다.
CACHE_SCHEMA = """
CREATE TABLE IF NOT EXISTS geocode_cache (
    key        TEXT PRIMARY KEY,
    provider   TEXT NOT NULL,
    query      TEXT NOT NULL,
    payload    TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

# 나중에 추가된 컬럼은 기존 DB 파일에도 ALTER TABLE로 채워 넣는다.
COLUMN_MIGRATIONS: dict[str, str] = {"station": "TEXT"}

SAMPLE_PLACES: list[dict[str, Any]] = [
    {
        "name": "어니언 성수",
        "region": "성수동",
        "address": "서울 성동구 아차산로9길 8",
        "category": "카페",
        "menus": [
            {"name": "팡도르", "price": 7000},
            {"name": "아메리카노", "price": 6000},
        ],
        "summary": "성수동 붐비는 골목 안, 오래된 공장을 고친 카페.",
        "tags": ["데이트", "분위기", "사진맛집"],
        "note": None,
        "rating": 5,
        "status": "before",
        "lat": 37.5445,
        "lng": 127.0557,
        "coord_accuracy": "approx",
    },
    {
        "name": "익선동 온천집",
        "region": "익선동",
        "address": "서울 종로구 수표로28길 21",
        "category": "식당",
        "menus": [
            {"name": "스키야키 정식", "price": 19000},
            {"name": "규동", "price": 12000},
        ],
        "summary": "숯불 향 가득한 스키야키, 익선동 골목의 저녁 자리.",
        "tags": ["데이트", "분위기", "노포"],
        "note": "웨이팅 30분, 오픈런 추천",
        "rating": 4,
        "status": "visited",
        "lat": 37.5745,
        "lng": 126.9897,
        "coord_accuracy": "approx",
    },
    {
        "name": "연남동 카페 노티드",
        "region": "연남동",
        "address": "서울 마포구 성미산로 161",
        "category": "디저트",
        "menus": [
            {"name": "우유 생크림 도넛", "price": 4500},
            {"name": "딸기 우유", "price": 7000},
        ],
        "summary": "줄 서서 먹는 도넛, 달달한 게 땡길 때.",
        "tags": ["디저트", "데이트", "가성비"],
        "note": None,
        "rating": 4,
        "status": "visited",
        "lat": 37.5623,
        "lng": 126.9255,
        "coord_accuracy": "approx",
    },
    {
        "name": "을지로 장수맥주",
        "region": "을지로",
        "address": "서울 중구 을지로13길 21",
        "category": "바",
        "menus": [
            {"name": "수제 맥주", "price": 9000},
            {"name": "감자튀김", "price": 8000},
        ],
        "summary": "노포 골목 안, 조용히 한 잔 하기 좋은 곳.",
        "tags": ["술집", "야식", "조용한"],
        "note": None,
        "rating": 3,
        "status": "before",
        "lat": 37.5660,
        "lng": 126.9910,
        "coord_accuracy": "approx",
    },
]


# --------------------------------------------------------------------------- #
# 연결/스키마
# --------------------------------------------------------------------------- #
def db_path() -> Path:
    """환경변수로 DB 경로를 바꿀 수 있다(테스트·배포용)."""
    raw = os.environ.get("INSTA_PLACE_DB")
    return Path(raw).expanduser().resolve() if raw else DEFAULT_DB_PATH


def get_conn() -> sqlite3.Connection:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    return conn


def _migrate(conn: sqlite3.Connection) -> None:
    existing = {row["name"] for row in conn.execute("PRAGMA table_info(places)").fetchall()}
    for column, ddl in COLUMN_MIGRATIONS.items():
        if column not in existing:
            conn.execute(f"ALTER TABLE places ADD COLUMN {column} {ddl}")


def init_db(seed: bool = True) -> None:
    with get_conn() as conn:
        conn.executescript(SCHEMA)
        conn.executescript(CACHE_SCHEMA)
        _migrate(conn)
        if seed:
            count = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]
            if count == 0:
                for sample in SAMPLE_PLACES:
                    _insert(conn, {**sample, "is_sample": 1}, commit=False)


def ensure_cache_table() -> None:
    """init_db 없이 지오코딩 캐시만 쓰는 경로(단위 테스트)를 위한 보장."""
    with get_conn() as conn:
        conn.executescript(CACHE_SCHEMA)


def geocode_cache_get(key: str) -> dict[str, Any] | None:
    ensure_cache_table()
    with get_conn() as conn:
        row = conn.execute("SELECT key, provider, query, payload, fetched_at FROM geocode_cache WHERE key = ?", (key,)).fetchone()
    return dict(row) if row else None


def geocode_cache_put(key: str, provider: str, query: str, payload: str) -> None:
    ensure_cache_table()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO geocode_cache (key, provider, query, payload, fetched_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                provider = excluded.provider,
                query = excluded.query,
                payload = excluded.payload,
                fetched_at = excluded.fetched_at
            """,
            (key, provider, query, payload, _now()),
        )
        conn.commit()


def geocode_cache_clear() -> int:
    ensure_cache_table()
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM geocode_cache")
        conn.commit()
        return cur.rowcount


def reset_db() -> None:
    """테스트용: 파일을 지우고 다시 만든다."""
    path = db_path()
    if path.exists():
        path.unlink()
    init_db()


# --------------------------------------------------------------------------- #
# 직렬화
# --------------------------------------------------------------------------- #
def _now() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def _row_to_place(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    for key in ("menus", "tags"):
        try:
            item[key] = json.loads(item[key] or "[]")
        except json.JSONDecodeError:
            item[key] = []
    item["is_sample"] = bool(item["is_sample"])
    return item


def _dump(value: Iterable | None) -> str:
    return json.dumps(list(value or []), ensure_ascii=False)


def _insert(conn: sqlite3.Connection, data: dict[str, Any], commit: bool = True) -> dict[str, Any]:
    now = _now()
    payload = {
        "id": data.get("id") or f"pl_{uuid.uuid4().hex[:8]}",
        "name": data["name"].strip(),
        "region": data.get("region"),
        "address": data.get("address"),
        "category": data.get("category") or "기타",
        "menus": _dump(data.get("menus")),
        "summary": data.get("summary"),
        "tags": _dump(data.get("tags")),
        "note": data.get("note"),
        "rating": int(data.get("rating") or 0),
        "status": data.get("status") or "before",
        "lat": data.get("lat"),
        "lng": data.get("lng"),
        "coord_accuracy": data.get("coord_accuracy"),
        "source_url": data.get("source_url"),
        "source_text": data.get("source_text"),
        "station": data.get("station"),
        "is_sample": int(bool(data.get("is_sample"))),
        "created_at": data.get("created_at") or now,
        "updated_at": now,
    }
    conn.execute(
        """
        INSERT INTO places (id, name, region, address, category, menus, summary, tags,
                            note, rating, status, lat, lng, coord_accuracy, source_url,
                            source_text, station, is_sample, created_at, updated_at)
        VALUES (:id, :name, :region, :address, :category, :menus, :summary, :tags,
                :note, :rating, :status, :lat, :lng, :coord_accuracy, :source_url,
                :source_text, :station, :is_sample, :created_at, :updated_at)
        """,
        payload,
    )
    if commit:
        conn.commit()
    row = conn.execute("SELECT * FROM places WHERE id = ?", (payload["id"],)).fetchone()
    return _row_to_place(row)


# --------------------------------------------------------------------------- #
# CRUD
# --------------------------------------------------------------------------- #
def list_places(
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    q: str | None = None,
    sort: str = "recent",
    limit: int = 200,
) -> list[dict[str, Any]]:
    where: list[str] = []
    params: list[Any] = []
    if tag and tag not in ("전체", "all"):
        where.append("tags LIKE ?")
        params.append(f'%"{tag}"%')
    if status in ("before", "visited"):
        where.append("status = ?")
        params.append(status)
    if category:
        where.append("category = ?")
        params.append(category)
    if q:
        where.append("(name LIKE ? OR region LIKE ? OR address LIKE ? OR note LIKE ? OR summary LIKE ? OR tags LIKE ?)")
        like = f"%{q}%"
        params.extend([like] * 6)

    order = {
        "rating": "rating DESC, created_at DESC",
        "name": "name COLLATE NOCASE ASC",
        "recent": "created_at DESC",
    }.get(sort, "created_at DESC")

    sql = "SELECT * FROM places"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += f" ORDER BY {order} LIMIT ?"
    params.append(int(limit))
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_row_to_place(row) for row in rows]


def count_places(**filters: Any) -> int:
    return len(list_places(**filters, limit=10_000))


def get_place(place_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
    return _row_to_place(row) if row else None


def create_place(data: dict[str, Any]) -> dict[str, Any]:
    with get_conn() as conn:
        return _insert(conn, data)


def update_place(place_id: str, changes: dict[str, Any]) -> dict[str, Any] | None:
    allowed = {
        "name", "region", "address", "category", "menus", "summary", "tags",
        "note", "rating", "status", "lat", "lng", "coord_accuracy", "source_url", "station",
    }
    fields = {k: v for k, v in changes.items() if k in allowed}
    if not fields:
        return get_place(place_id)
    for key in ("menus", "tags"):
        if key in fields:
            fields[key] = _dump(fields[key])
    if "lat" in fields or "lng" in fields:
        fields.setdefault("coord_accuracy", "manual")
    fields["updated_at"] = _now()

    sets = ", ".join(f"{key} = ?" for key in fields)
    values = list(fields.values()) + [place_id]
    with get_conn() as conn:
        cur = conn.execute(f"UPDATE places SET {sets} WHERE id = ?", values)
        conn.commit()
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
    return _row_to_place(row)


def delete_place(place_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM places WHERE id = ?", (place_id,))
        conn.commit()
        return cur.rowcount > 0


def stats() -> dict[str, int]:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN status = 'before' THEN 1 ELSE 0 END) AS before,
                   SUM(CASE WHEN status = 'visited' THEN 1 ELSE 0 END) AS visited,
                   SUM(CASE WHEN is_sample = 1 THEN 1 ELSE 0 END) AS samples
            FROM places
            """
        ).fetchone()
    return {key: int(row[key] or 0) for key in ("total", "before", "visited", "samples")}
