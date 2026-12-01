"""저장소: SQLite(기본) + PostgreSQL(`DATABASE_URL`) 얇은 추상화.

MVP 단계에서는 별도 ORM 없이 표준 `sqlite3`만 사용했는데, 이제 배포용 PostgreSQL도
같은 코드로 다루기 위해 (1) 접속·커서·트랜잭션만 감싸는 얇은 어댑터, (2) 두 방언에
맞는 스키마 DDL, (3) `?`/`:name` 플레이스홀더 변환만 둔다. SQL은 한 벌로 유지하고
방언 차이는 `Connection` 안에서만 흡수한다.

- `INSTA_PLACE_DB`: SQLite 파일 경로(기본 `app/data/places.db`).
- `DATABASE_URL`: `postgresql://…` 가 설정되면 SQLite 대신 PostgreSQL을 쓴다.
  (설정 시 `INSTA_PLACE_DB`는 무시된다. Supabase·Fly Postgres 모두 이 형식을 쓴다.)
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import unicodedata
import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

KST = timezone(timedelta(hours=9))
DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "places.db"

CATEGORIES = ["식당", "카페", "디저트", "바", "기타"]

# --------------------------------------------------------------------------- #
# 스키마
# --------------------------------------------------------------------------- #
# 테이블은 컬럼 마이그레이션(_migrate)보다 먼저, 새 컬럼을 쓰는 인덱스는 그 뒤에 만든다.
# (기존 SQLite 파일에는 owner_id/canonical_place_key가 없어서 인덱스를 먼저 만들면 실패한다.)
SCHEMA_TABLES = """
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    provider      TEXT NOT NULL,
    provider_sub  TEXT NOT NULL,
    email         TEXT,
    display_name  TEXT,
    created_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS places (
    id                  TEXT PRIMARY KEY,
    owner_id            TEXT,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    menus               TEXT NOT NULL DEFAULT '[]',
    summary             TEXT,
    tags                TEXT NOT NULL DEFAULT '[]',
    note                TEXT,
    rating              INTEGER NOT NULL DEFAULT 0,
    status              TEXT NOT NULL DEFAULT 'before',
    lat                 REAL,
    lng                 REAL,
    coord_accuracy      TEXT,
    source_url          TEXT,
    source_text         TEXT,
    station             TEXT,
    source_platform     TEXT,
    is_sample           INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
"""

SCHEMA_INDEXES = """
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_sub ON users(provider, provider_sub);
CREATE INDEX IF NOT EXISTS idx_places_owner ON places(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_status ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_created ON places(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_canonical ON places(canonical_place_key);
"""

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
COLUMN_MIGRATIONS: dict[str, str] = {
    "station": "TEXT",
    "source_platform": "TEXT",
    "owner_id": "TEXT",
    "canonical_place_key": "TEXT",
}

# PostgreSQL 배포용 DDL. `docs/migrations/001_init_postgres.sql`과 같은 내용이며
# `tests/test_db.py::test_postgres_schema_matches_migration_file`이 두 벌이 어긋나지 않게 지킨다.
POSTGRES_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    provider      TEXT NOT NULL,
    provider_sub  TEXT NOT NULL,
    email         TEXT,
    display_name  TEXT,
    created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_sub ON users(provider, provider_sub);

CREATE TABLE IF NOT EXISTS places (
    id                  TEXT PRIMARY KEY,
    owner_id            TEXT REFERENCES users(id) ON DELETE CASCADE,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    menus               TEXT NOT NULL DEFAULT '[]',
    summary             TEXT,
    tags                TEXT NOT NULL DEFAULT '[]',
    note                TEXT,
    rating              INTEGER NOT NULL DEFAULT 0,
    status              TEXT NOT NULL DEFAULT 'before',
    lat                 DOUBLE PRECISION,
    lng                 DOUBLE PRECISION,
    coord_accuracy      TEXT,
    source_url          TEXT,
    source_text         TEXT,
    station             TEXT,
    source_platform     TEXT,
    is_sample           INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_owner ON places(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_status ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_created ON places(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_canonical ON places(canonical_place_key);

CREATE TABLE IF NOT EXISTS geocode_cache (
    key        TEXT PRIMARY KEY,
    provider   TEXT NOT NULL,
    query      TEXT NOT NULL,
    payload    TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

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
# 정규화 키 (같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 키)
# --------------------------------------------------------------------------- #
_KAKAO_ID_PATTERNS = (
    re.compile(r"place\.map\.kakao\.com/(\d+)"),
    re.compile(r"map\.kakao\.com/(\d+)"),
)
_NAVER_ID_PATTERNS = (
    re.compile(r"map\.naver\.com/(?:p/)?(?:entry/)?place/(\d+)"),
    re.compile(r"(?:m\.)?place\.naver\.com/(?:[a-z]+/)?(\d+)"),
    re.compile(r"map\.naver\.com/.*?/place/(\d+)"),
)


def _slug(text: str | None) -> str:
    """비교용 문자열: NFKC → 소문자 → 공백·기호 제거. '어니언 성수'와 '어니언성수'를 같게 본다."""
    if not text:
        return ""
    normalized = unicodedata.normalize("NFKC", text).lower()
    kept = [ch for ch in normalized if ch.isalnum()]
    slug = "".join(kept)
    # '어니언 성수점'과 '어니언 성수'를 같은 가게로 묶는다(2글자 이하 이름은 건드리지 않는다).
    if len(slug) > 2 and slug.endswith("점"):
        slug = slug[:-1]
    return slug


def canonical_place_key(
    name: str | None,
    region: str | None = None,
    address: str | None = None,
    source_url: str | None = None,
) -> str | None:
    """장소를 가리키는 정규화 키.

    - 지도 공유 링크에 장소 id가 있으면 그 id를 그대로 쓴다: `kakao:{id}`, `naver:{id}`
    - 아니면 이름·지역으로 만든다: `norm:{이름}:{지역}` (주소는 지역이 없을 때만 보조로 쓴다)
    """
    url = (source_url or "").strip()
    if url:
        for pattern in _KAKAO_ID_PATTERNS:
            found = pattern.search(url)
            if found:
                return f"kakao:{found.group(1)}"
        for pattern in _NAVER_ID_PATTERNS:
            found = pattern.search(url)
            if found:
                return f"naver:{found.group(1)}"
    slug = _slug(name)
    if not slug:
        return None
    area = _slug(region)
    if not area and address:
        # '서울 성동구 아차산로9길 8' → '서울성동구' 정도만 지역 대용으로 쓴다.
        area = _slug(" ".join((address or "").split()[:2]))
    return f"norm:{slug}:{area}"


# --------------------------------------------------------------------------- #
# 연결/스키마
# --------------------------------------------------------------------------- #
def database_url() -> str | None:
    """`DATABASE_URL`이 PostgreSQL 형식이면 그대로 돌려준다."""
    raw = (os.environ.get("DATABASE_URL") or "").strip()
    if not raw:
        return None
    if raw.startswith(("postgres://", "postgresql://")):
        return raw
    return None


def dialect() -> str:
    return "postgres" if database_url() else "sqlite"


def db_path() -> Path:
    """환경변수로 DB 경로를 바꿀 수 있다(테스트·배포용)."""
    raw = os.environ.get("INSTA_PLACE_DB")
    return Path(raw).expanduser().resolve() if raw else DEFAULT_DB_PATH


def backend_label() -> str:
    """헬스체크에 노출할 백엔드 이름(접속 정보·비밀번호는 넣지 않는다)."""
    url = database_url()
    if url:
        parts = urlsplit(url)
        return f"postgres:{parts.hostname or ''}/{parts.path.lstrip('/')}"
    return db_path().name


_PG_NAMED = re.compile(r":([a-zA-Z_][a-zA-Z0-9_]*)")


def _pg_sql(sql: str, params: Any) -> str:
    """SQLite 스타일 플레이스홀더를 psycopg 스타일로 바꾼다."""
    if isinstance(params, dict):
        return _PG_NAMED.sub(lambda match: f"%({match.group(1)})s", sql)
    return sql.replace("?", "%s")


def _pg_statements(script: str) -> list[str]:
    return [stmt.strip() for stmt in script.split(";") if stmt.strip()]


class Connection:
    """sqlite3.Connection과 psycopg.Connection을 같은 모양으로 감싼다."""

    def __init__(self, raw: Any, kind: str) -> None:
        self._raw = raw
        self.dialect = kind

    # -- 커서 ------------------------------------------------------------- #
    def execute(self, sql: str, params: Any = ()) -> Any:
        if self.dialect == "postgres":
            return self._raw.execute(_pg_sql(sql, params), params or None)
        return self._raw.execute(sql, params)

    def executescript(self, script: str) -> None:
        if self.dialect == "postgres":
            for statement in _pg_statements(script):
                self._raw.execute(statement)
        else:
            self._raw.executescript(script)

    def commit(self) -> None:
        self._raw.commit()

    def rollback(self) -> None:
        self._raw.rollback()

    def close(self) -> None:
        self._raw.close()

    # -- 트랜잭션 --------------------------------------------------------- #
    def __enter__(self) -> Connection:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        try:
            if exc_type is None:
                self._raw.commit()
            else:
                self._raw.rollback()
        finally:
            self._raw.close()


def get_conn() -> Connection:
    url = database_url()
    if url:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ModuleNotFoundError as exc:  # pragma: no cover - 배포 환경 안내용
            raise RuntimeError(
                "DATABASE_URL이 설정되었지만 psycopg가 없습니다. "
                "`pip install -r requirements-postgres.txt`로 설치해 주세요."
            ) from exc
        return Connection(psycopg.connect(url, row_factory=dict_row), "postgres")

    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = sqlite3.connect(str(path), timeout=10)
    raw.row_factory = sqlite3.Row
    return Connection(raw, "sqlite")


def _migrate(conn: Connection) -> None:
    if conn.dialect == "postgres":
        existing = {
            row["column_name"]
            for row in conn.execute(
                """
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'places'
                """
            ).fetchall()
        }
    else:
        existing = {row["name"] for row in conn.execute("PRAGMA table_info(places)").fetchall()}
    for column, ddl in COLUMN_MIGRATIONS.items():
        if column not in existing:
            conn.execute(f"ALTER TABLE places ADD COLUMN {column} {ddl}")


def _backfill_canonical_keys(conn: Connection) -> None:
    """기존 행(마이그레이션 전에 저장된 장소)에 정규화 키를 채운다."""
    rows = conn.execute(
        "SELECT id, name, region, address, source_url FROM places WHERE canonical_place_key IS NULL"
    ).fetchall()
    for row in rows:
        key = canonical_place_key(row["name"], row["region"], row["address"], row["source_url"])
        if key:
            conn.execute("UPDATE places SET canonical_place_key = ? WHERE id = ?", (key, row["id"]))


def init_db(seed: bool = True) -> None:
    with get_conn() as conn:
        if conn.dialect == "postgres":
            conn.executescript(POSTGRES_SCHEMA)
        else:
            conn.executescript(SCHEMA_TABLES)
            conn.executescript(CACHE_SCHEMA)
            _migrate(conn)
            conn.executescript(SCHEMA_INDEXES)
        _backfill_canonical_keys(conn)
        if seed:
            count = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]
            if count == 0:
                for sample in SAMPLE_PLACES:
                    _insert(conn, {**sample, "is_sample": 1}, commit=False)


def ensure_cache_table() -> None:
    """init_db 없이 지오코딩 캐시만 쓰는 경로(단위 테스트)를 위한 보장."""
    with get_conn() as conn:
        if conn.dialect == "postgres":
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS geocode_cache (
                    key TEXT PRIMARY KEY, provider TEXT NOT NULL, query TEXT NOT NULL,
                    payload TEXT NOT NULL, fetched_at TEXT NOT NULL
                )
                """
            )
        else:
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
    """테스트용: 파일(또는 테이블)을 지우고 다시 만든다."""
    if database_url():
        with get_conn() as conn:
            for table in ("places", "users", "geocode_cache"):
                conn.execute(f"DROP TABLE IF EXISTS {table}")
        init_db()
        return
    path = db_path()
    if path.exists():
        path.unlink()
    init_db()


# --------------------------------------------------------------------------- #
# 직렬화
# --------------------------------------------------------------------------- #
def _now() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def timestamp() -> str:
    """API 응답에 쓰는 현재 시각(한국 시간 ISO 8601)."""
    return _now()


def _row_to_place(row: Any) -> dict[str, Any]:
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


def _owner_where(owner_id: str | None, column: str = "owner_id") -> tuple[str, list[Any]]:
    """소유자 범위 조건. `None`은 "로그인 전/로컬 체험" 범위(owner_id IS NULL)다."""
    if owner_id is None:
        return f"{column} IS NULL", []
    return f"{column} = ?", [owner_id]


def _user_view(row: Any) -> dict[str, Any]:
    item = dict(row)
    return {
        "id": item["id"],
        "provider": item["provider"],
        "email": item.get("email"),
        "display_name": item.get("display_name"),
        "created_at": item["created_at"],
    }


# --------------------------------------------------------------------------- #
# 사용자
# --------------------------------------------------------------------------- #
def get_user(user_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return _user_view(row) if row else None


def get_user_by_provider(provider: str, provider_sub: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE provider = ? AND provider_sub = ?", (provider, provider_sub)
        ).fetchone()
    return _user_view(row) if row else None


def upsert_user(
    provider: str,
    provider_sub: str,
    email: str | None = None,
    display_name: str | None = None,
) -> dict[str, Any]:
    """(provider, provider_sub)로 사용자를 찾고, 없으면 만든다.

    Apple은 이름·이메일을 최초 로그인에서만 주므로, 이후 로그인에서 값이 비어 있으면
    기존 값을 덮어쓰지 않는다.
    """
    existing = get_user_by_provider(provider, provider_sub)
    if existing:
        updates: dict[str, Any] = {}
        if email and email != existing.get("email"):
            updates["email"] = email
        if display_name and display_name != existing.get("display_name"):
            updates["display_name"] = display_name
        if updates:
            sets = ", ".join(f"{key} = ?" for key in updates)
            with get_conn() as conn:
                conn.execute(f"UPDATE users SET {sets} WHERE id = ?", [*updates.values(), existing["id"]])
            refreshed = get_user(existing["id"])
            return refreshed or existing
        return existing

    user_id = f"us_{uuid.uuid4().hex[:10]}"
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO users (id, provider, provider_sub, email, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (user_id, provider, provider_sub, email, display_name, _now()),
        )
    created = get_user(user_id)
    assert created is not None
    return created


def delete_user(user_id: str) -> dict[str, int]:
    """계정과 그 계정이 저장한 장소를 한 트랜잭션으로 지운다(App Store 계정 삭제 요구)."""
    with get_conn() as conn:
        places_deleted = conn.execute("DELETE FROM places WHERE owner_id = ?", (user_id,)).rowcount or 0
        users_deleted = conn.execute("DELETE FROM users WHERE id = ?", (user_id,)).rowcount or 0
    return {"places_deleted": places_deleted, "users_deleted": users_deleted}


# --------------------------------------------------------------------------- #
# CRUD
# --------------------------------------------------------------------------- #
def _insert(conn: Connection, data: dict[str, Any], commit: bool = True) -> dict[str, Any]:
    now = _now()
    payload = {
        "id": data.get("id") or f"pl_{uuid.uuid4().hex[:8]}",
        "owner_id": data.get("owner_id"),
        "canonical_place_key": data.get("canonical_place_key")
        or canonical_place_key(data["name"], data.get("region"), data.get("address"), data.get("source_url")),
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
        "source_platform": data.get("source_platform") or None,
        "is_sample": int(bool(data.get("is_sample"))),
        "created_at": data.get("created_at") or now,
        "updated_at": now,
    }
    conn.execute(
        """
        INSERT INTO places (id, owner_id, canonical_place_key, name, region, address, category, menus,
                            summary, tags, note, rating, status, lat, lng, coord_accuracy, source_url,
                            source_text, station, source_platform, is_sample, created_at, updated_at)
        VALUES (:id, :owner_id, :canonical_place_key, :name, :region, :address, :category, :menus,
                :summary, :tags, :note, :rating, :status, :lat, :lng, :coord_accuracy, :source_url,
                :source_text, :station, :source_platform, :is_sample, :created_at, :updated_at)
        """,
        payload,
    )
    if commit:
        conn.commit()
    row = conn.execute("SELECT * FROM places WHERE id = ?", (payload["id"],)).fetchone()
    return _row_to_place(row)


def list_places(
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    q: str | None = None,
    sort: str = "recent",
    limit: int = 200,
    owner_id: str | None = None,
) -> list[dict[str, Any]]:
    where: list[str] = []
    params: list[Any] = []
    owner_clause, owner_params = _owner_where(owner_id)
    where.append(owner_clause)
    params.extend(owner_params)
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
    if dialect() == "postgres":
        order = order.replace(" COLLATE NOCASE", "")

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


def get_place(place_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"SELECT * FROM places WHERE id = ? AND {owner_clause}", [place_id, *owner_params]
        ).fetchone()
    return _row_to_place(row) if row else None


def create_place(data: dict[str, Any], owner_id: str | None = None) -> dict[str, Any]:
    payload = {**data, "owner_id": owner_id}
    with get_conn() as conn:
        return _insert(conn, payload)


def update_place(place_id: str, changes: dict[str, Any], owner_id: str | None = None) -> dict[str, Any] | None:
    allowed = {
        "name", "region", "address", "category", "menus", "summary", "tags",
        "note", "rating", "status", "lat", "lng", "coord_accuracy", "source_url", "station",
        "source_platform",
    }
    fields = {k: v for k, v in changes.items() if k in allowed}
    if not fields:
        return get_place(place_id, owner_id=owner_id)
    for key in ("menus", "tags"):
        if key in fields:
            fields[key] = _dump(fields[key])
    if "lat" in fields or "lng" in fields:
        fields.setdefault("coord_accuracy", "manual")
    if "name" in fields or "region" in fields or "address" in fields:
        current = get_place(place_id, owner_id=owner_id)
        if current:
            fields["canonical_place_key"] = canonical_place_key(
                fields.get("name", current["name"]),
                fields.get("region", current["region"]),
                fields.get("address", current["address"]),
                current["source_url"],
            )
    fields["updated_at"] = _now()

    sets = ", ".join(f"{key} = ?" for key in fields)
    owner_clause, owner_params = _owner_where(owner_id)
    values = [*fields.values(), place_id, *owner_params]
    with get_conn() as conn:
        cur = conn.execute(f"UPDATE places SET {sets} WHERE id = ? AND {owner_clause}", values)
        conn.commit()
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
    return _row_to_place(row)


def delete_place(place_id: str, owner_id: str | None = None) -> bool:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        cur = conn.execute(f"DELETE FROM places WHERE id = ? AND {owner_clause}", [place_id, *owner_params])
        conn.commit()
        return cur.rowcount > 0


def stats(owner_id: str | None = None) -> dict[str, int]:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"""
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN status = 'before' THEN 1 ELSE 0 END) AS before,
                   SUM(CASE WHEN status = 'visited' THEN 1 ELSE 0 END) AS visited,
                   SUM(CASE WHEN is_sample = 1 THEN 1 ELSE 0 END) AS samples
            FROM places WHERE {owner_clause}
            """,
            owner_params,
        ).fetchone()
    return {key: int(row[key] or 0) for key in ("total", "before", "visited", "samples")}


def total_places() -> int:
    """전체 사용자 장소 수(헬스체크용 집계)."""
    with get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()
    return int(row["n"] or 0)


# --------------------------------------------------------------------------- #
# 랭킹 (canonical_place_key 기준 집계)
# --------------------------------------------------------------------------- #
def rankings(
    limit: int = 20,
    period: str = "all",
    region: str | None = None,
    category: str | None = None,
) -> list[dict[str, Any]]:
    """사람들이 많이 저장한 장소를 `canonical_place_key`로 묶어 센다.

    - 샘플 시드는 제외한다(가짜 데이터로 순위가 오염되지 않게).
    - 로그인 사용자 수(`user_count`)를 2차 정렬 기준으로 두어, 한 사람이 여러 번 저장한
      장소가 1위로 올라오지 않게 한다.
    - 응답에는 장소 정보와 집계 수치만 담고, 저장자 식별자는 넣지 않는다.
    """
    where = ["canonical_place_key IS NOT NULL", "is_sample = 0"]
    params: list[Any] = []
    if period == "week":
        where.append("created_at >= ?")
        params.append((datetime.now(KST) - timedelta(days=7)).isoformat(timespec="seconds"))
    elif period == "month":
        where.append("created_at >= ?")
        params.append((datetime.now(KST) - timedelta(days=30)).isoformat(timespec="seconds"))
    if region:
        where.append("region = ?")
        params.append(region)
    if category:
        where.append("category = ?")
        params.append(category)

    sql = f"""
        SELECT canonical_place_key AS key,
               COUNT(*) AS save_count,
               COUNT(DISTINCT owner_id) AS user_count,
               MAX(created_at) AS last_saved_at
        FROM places
        WHERE {" AND ".join(where)}
        GROUP BY canonical_place_key
        ORDER BY save_count DESC, user_count DESC, last_saved_at DESC
        LIMIT ?
    """
    with get_conn() as conn:
        rows = conn.execute(sql, [*params, int(limit)]).fetchall()

    keys = [row["key"] for row in rows]
    representatives: dict[str, dict[str, Any]] = {}
    if keys:
        placeholders = ", ".join("?" for _ in keys)
        with get_conn() as conn:
            place_rows = conn.execute(
                f"SELECT * FROM places WHERE canonical_place_key IN ({placeholders}) ORDER BY created_at DESC",
                keys,
            ).fetchall()
        for row in place_rows:
            place = _row_to_place(row)
            representatives.setdefault(place["canonical_place_key"], place)

    items: list[dict[str, Any]] = []
    for index, row in enumerate(rows, start=1):
        place = representatives.get(row["key"])
        if not place:
            continue
        items.append(
            {
                "rank": index,
                "key": row["key"],
                "save_count": int(row["save_count"] or 0),
                "user_count": int(row["user_count"] or 0),
                "last_saved_at": row["last_saved_at"],
                "place_id": place["id"],
                "name": place["name"],
                "region": place["region"],
                "address": place["address"],
                "category": place["category"],
                "tags": place["tags"],
                "lat": place["lat"],
                "lng": place["lng"],
            }
        )
    return items
