"""저장소 계층 테스트: 정규화 키, 기존 SQLite 자동 마이그레이션, Postgres 스키마 동기화."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

import pytest

from app import db

MIGRATION_FILE = Path(__file__).resolve().parents[1] / "docs" / "migrations" / "001_init_postgres.sql"


# --------------------------------------------------------------------------- #
# canonical_place_key
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("name", "region", "expected"),
    [
        ("어니언 성수", "성수동", "norm:어니언성수:성수동"),
        ("어니언 성수", None, "norm:어니언성수:"),
        ("  어니언성수  ", "성수동", "norm:어니언성수:성수동"),
        ("어니언 성수점", "성수동", "norm:어니언성수:성수동"),
    ],
)
def test_canonical_key_uses_name_and_region(name, region, expected):
    assert db.canonical_place_key(name, region) == expected


def test_canonical_key_prefers_map_place_id():
    assert db.canonical_place_key("어니언", "성수동", source_url=KAKAO_URL) == "kakao:1234567"
    assert db.canonical_place_key("어니언", "성수동", source_url="https://map.naver.com/p/entry/place/98765?lng=1") == "naver:98765"
    assert db.canonical_place_key("어니언", "성수동", source_url="https://m.place.naver.com/restaurant/54321/home") == "naver:54321"


def test_canonical_key_falls_back_to_address_when_region_missing():
    key = db.canonical_place_key("어니언", None, "서울 성동구 아차산로9길 8")
    assert key == "norm:어니언:서울성동구"


def test_canonical_key_without_name_is_none():
    assert db.canonical_place_key(None) is None
    assert db.canonical_place_key("   ") is None


KAKAO_URL = "http://place.map.kakao.com/1234567"


# --------------------------------------------------------------------------- #
# 기존 DB 자동 마이그레이션
# --------------------------------------------------------------------------- #
LEGACY_SCHEMA = """
CREATE TABLE places (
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
    is_sample      INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);
"""


def test_legacy_sqlite_db_gets_owner_and_key_columns(tmp_path, monkeypatch):
    path = tmp_path / "legacy.db"
    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)

    conn = sqlite3.connect(str(path))
    conn.executescript(LEGACY_SCHEMA)
    conn.execute(
        """
        INSERT INTO places (id, name, region, category, status, created_at, updated_at)
        VALUES ('pl_old', '어니언 성수', '성수동', '카페', 'visited', '2026-11-01T10:00:00+09:00', '2026-11-01T10:00:00+09:00')
        """
    )
    conn.commit()
    conn.close()

    db.init_db(seed=False)

    columns = {row["name"] for row in _columns(path, "places")}
    assert {"owner_id", "canonical_place_key", "station"} <= columns

    with db.get_conn() as conn:
        row = conn.execute("SELECT owner_id, canonical_place_key FROM places WHERE id = 'pl_old'").fetchone()
    assert row["owner_id"] is None  # 기존 로컬 데이터는 익명(체험) 범위에 남는다
    assert row["canonical_place_key"] == "norm:어니언성수:성수동"
    place = db.get_place("pl_old")
    assert place["visited"] is True and place["visited_at"] == "2026-11-01T10:00:00+09:00"
    assert {"visited", "visited_at", "visit_verdict", "visit_note"} <= columns
    assert _columns(path, "collections") and _columns(path, "collection_places")


def _columns(path: Path, table: str):
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    try:
        return conn.execute(f"PRAGMA table_info({table})").fetchall()
    finally:
        conn.close()


def test_users_table_and_unique_provider_sub(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "users.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.init_db(seed=False)

    user = db.upsert_user("apple", "sub-1", email="a@example.com", display_name="서우")
    assert user["id"].startswith("us_")
    again = db.upsert_user("apple", "sub-1", email="a@example.com", display_name="서우")
    assert again["id"] == user["id"]
    updated = db.upsert_user("apple", "sub-1", display_name="새 이름")
    assert updated["display_name"] == "새 이름"

    other = db.upsert_user("google", "sub-1")  # provider가 다르면 다른 사용자
    assert other["id"] != user["id"]


# --------------------------------------------------------------------------- #
# Postgres 스키마 파일 동기화
# --------------------------------------------------------------------------- #
def _statements(script: str) -> list[str]:
    lines = [line for line in script.splitlines() if not line.strip().startswith("--")]
    body = "\n".join(lines)
    return [re.sub(r"\s+", " ", stmt).strip() for stmt in body.split(";") if stmt.strip()]


def test_postgres_schema_matches_migration_file():
    assert MIGRATION_FILE.exists()
    file_statements = _statements(MIGRATION_FILE.read_text(encoding="utf-8"))
    code_statements = _statements(db.POSTGRES_SCHEMA)
    assert file_statements == code_statements


def test_postgres_schema_keeps_multiuser_columns():
    for needle in ("owner_id", "canonical_place_key", "CREATE TABLE IF NOT EXISTS users", "idx_places_canonical"):
        assert needle in db.POSTGRES_SCHEMA


# --------------------------------------------------------------------------- #
# PostgreSQL 플레이스홀더 변환 / SQLite → Postgres 복사 스크립트
# --------------------------------------------------------------------------- #
def test_pg_sql_translates_placeholders():
    assert db._pg_sql("SELECT 1 FROM places WHERE id = ? AND owner_id = ?", ["a", "b"]) == (
        "SELECT 1 FROM places WHERE id = %s AND owner_id = %s"
    )
    assert db._pg_sql("INSERT INTO places (id, name) VALUES (:id, :name)", {"id": "a", "name": "b"}) == (
        "INSERT INTO places (id, name) VALUES (%(id)s, %(name)s)"
    )


def test_copy_script_dry_run_counts_rows(tmp_path, monkeypatch, capsys):
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import copy_sqlite_to_postgres as copier

    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "source.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.init_db()
    db.upsert_user("apple", "sub-copy")
    db.create_place({"name": "복사할 카페", "region": "성수동"})

    code = copier.main(["--sqlite", str(tmp_path / "source.db"), "--dry-run"])
    assert code == 0
    assert "users=1 places=5" in capsys.readouterr().out  # 사용자 1 + 샘플 4 + 직접 저장 1


def test_copy_script_reports_missing_file(tmp_path, capsys):
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import copy_sqlite_to_postgres as copier

    code = copier.main(["--sqlite", str(tmp_path / "nope.db"), "--dry-run"])
    assert code == 2
    assert "없습니다" in capsys.readouterr().err


# --------------------------------------------------------------------------- #
# PostgreSQL 코드 경로 점검(psycopg를 SQLite로 흉내 내는 shim)
# --------------------------------------------------------------------------- #
class _ShimCursor:
    def __init__(self, cursor) -> None:
        self._cursor = cursor

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchall(self):
        return self._cursor.fetchall()


class _ShimConnection:
    """psycopg.Connection 대역: `%s`/`%(name)s`를 SQLite 플레이스홀더로 되돌려 실행한다."""

    def __init__(self, raw) -> None:
        self._raw = raw

    def execute(self, sql: str, params=None) -> _ShimCursor:
        converted = re.sub(r"%\(([A-Za-z_][A-Za-z0-9_]*)\)s", r":\1", sql).replace("%s", "?")
        # SQLite 대역에서는 PostgreSQL의 행 잠금 구문을 제거한다.
        converted = re.sub(r" FOR (?:KEY SHARE|SHARE|UPDATE)$", "", converted)
        cursor = self._raw.execute(converted) if params is None else self._raw.execute(converted, params)
        return _ShimCursor(cursor)

    def commit(self) -> None:
        self._raw.commit()

    def rollback(self) -> None:
        self._raw.rollback()

    def close(self) -> None:
        self._raw.close()


@pytest.fixture()
def postgres_shim(tmp_path, monkeypatch):
    """`DATABASE_URL`을 켠 것처럼 만들고, psycopg 호출을 SQLite로 실행한다.

    실제 Postgres 서버 없이도 플레이스홀더 변환·방언 분기·집계 SQL이 두 방언에서
    같이 동작하는지 확인하기 위한 장치다.
    """
    import sqlite3
    import sys
    import types

    sqlite_file = tmp_path / "pg_shim.db"

    def connect(url: str, row_factory=None, connect_timeout=None, prepare_threshold=None):
        # 직접 연결 폴백도 짧은 연결 타임아웃을 준다(libpq connect_timeout).
        assert connect_timeout is not None
        # psycopg 와 같은 인자를 받아야 한다(자동 prepared statement 임계값).
        assert prepare_threshold is None or isinstance(prepare_threshold, int)
        raw = sqlite3.connect(str(sqlite_file), check_same_thread=False)
        raw.row_factory = sqlite3.Row
        return _ShimConnection(raw)

    fake = types.ModuleType("psycopg")
    rows_module = types.ModuleType("psycopg.rows")
    rows_module.dict_row = object()  # 실제 dict_row 자리(사용되지는 않는다)
    fake.rows = rows_module
    fake.connect = connect

    monkeypatch.setitem(sys.modules, "psycopg", fake)
    monkeypatch.setitem(sys.modules, "psycopg.rows", rows_module)
    monkeypatch.setenv("DATABASE_URL", "postgresql://shim/db")
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "ignored.db"))

    db.reset_db()
    yield sqlite_file
    db.reset_db()


def test_postgres_code_path_crud_and_rankings(postgres_shim):
    assert db.dialect() == "postgres"
    assert db.backend_label() == "postgres"  # 호스트·DB 이름은 노출하지 않는다(2차 점검 P1)

    db.init_db()
    user = db.upsert_user("apple", "pg-sub", email="pg@example.com", display_name="피지")
    place = db.create_place({"name": "PG 카페", "region": "성수동", "category": "카페", "source_url": "http://place.map.kakao.com/77"}, owner_id=user["id"])
    assert place["owner_id"] == user["id"]  # db 계층은 소유자를 그대로 돌려준다(API 응답에서 제거)
    assert place["canonical_place_key"] == "kakao:77"

    mine = db.list_places(owner_id=user["id"])
    assert [item["name"] for item in mine] == ["PG 카페"]
    assert db.get_place(place["id"], owner_id="us_other") is None

    updated = db.update_place(place["id"], {"rating": 4, "name": "PG 카페 본점"}, owner_id=user["id"])
    assert updated and updated["rating"] == 4
    assert updated["canonical_place_key"] == "kakao:77"

    db.create_place({"name": "PG 카페", "region": "성수동", "category": "카페", "source_url": "http://place.map.kakao.com/77"}, owner_id=user["id"])
    items = db.rankings()
    assert items[0]["key"] == "kakao:77"
    assert items[0]["save_count"] == 2
    assert items[0]["user_count"] == 1

    # 가게 자료 캐시(네이버)도 두 방언에서 같은 방식으로 동작한다.
    db.venue_cache_put("naver:77:photos", "naver", "77", '{"items": [{"url": "https://search.pstatic.net/x"}]}')
    cached = db.venue_cache_get("naver:77:photos", db.VENUE_CACHE_TTL_SECONDS["photos"])
    assert cached and cached["place_id"] == "77" and cached["source"] == "naver"
    db.venue_cache_fail("naver:78:hours", "naver", "no_place_detail")
    assert db.venue_cache_cooling_down("naver:78:hours")

    # 빈 메뉴로 담긴 캐시는 시작할 때 비운다(사진·영업시간 캐시는 남긴다).
    db.venue_cache_put("naver:79:menus", "naver", "79", '{"items": [], "updated_at": null, "total": null}')
    db.venue_cache_put("naver:79:photos", "naver", "79", '{"items": [{"url": "https://search.pstatic.net/y"}]}')
    db.venue_cache_put("naver:80:menus", "naver", "80", '{"items": [{"name": "커피", "price": 4000}], "updated_at": null, "total": 1}')
    assert db.venue_cache_clear_empty_menus() >= 1
    assert db.venue_cache_get("naver:79:menus", db.VENUE_CACHE_TTL_SECONDS["menus"]) is None
    assert db.venue_cache_get("naver:80:menus", db.VENUE_CACHE_TTL_SECONDS["menus"]) is not None
    assert db.venue_cache_get("naver:79:photos", db.VENUE_CACHE_TTL_SECONDS["photos"]) is not None

    stamped = db.update_place(place["id"], {"visited": True, "visit_verdict": "ok"}, user["id"])
    assert stamped["visited"] is True and stamped["visit_verdict"] == "ok"
    folder = db.create_collection(user["id"], "PG 폴더", place_ids=[place["id"]])
    shared = db.ensure_collection_share_code(folder["id"], user["id"])
    assert db.collection_place_ids(folder["id"]) == [place["id"]]
    assert db.import_shared_folder(shared["share_code"], user["id"])["skipped_count"] == 1
    assert db.delete_collection(folder["id"], user["id"])

    deleted = db.delete_user(user["id"])
    assert deleted == {"places_deleted": 2, "collections_deleted": 0, "parties_deleted": 0, "users_deleted": 1, "folders_deleted": 0}
    assert db.get_user(user["id"]) is None
    assert db.rankings() == []


def test_postgres_code_path_route_directions_daily_quota(postgres_shim):
    """동선 길찾기 일일 예산 표가 Postgres 방언 경로에서도 원자적으로 동작한다."""
    db.init_db()
    day = "2026-12-21"
    assert db.route_directions_daily_used(day, "walk") == 0
    assert db.claim_route_directions_daily_quota(day, "walk", 2, 1)
    assert db.claim_route_directions_daily_quota(day, "walk", 2, 1)
    assert not db.claim_route_directions_daily_quota(day, "walk", 2, 1)
    assert db.route_directions_daily_used(day, "walk") == 2
    # 다른 수단·다른 날짜는 따로 센다.
    assert db.claim_route_directions_daily_quota(day, "car", 1, 1)
    assert not db.claim_route_directions_daily_quota(day, "car", 1, 1)
    assert db.claim_route_directions_daily_quota("2026-12-22", "walk", 2, 1)
    assert db.route_directions_daily_used("2026-12-22", "walk") == 1


def test_legacy_pin_comments_get_hidden_column(tmp_path, monkeypatch):
    """신고 숨김 컬럼이 생기기 전에 만든 DB도 시작할 때 `hidden`을 채운다(운영 Postgres와 같은 경로)."""
    path = tmp_path / "legacy-comments.db"
    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)

    conn = sqlite3.connect(str(path))
    conn.executescript(
        """
        CREATE TABLE pin_comments (
            id              TEXT PRIMARY KEY,
            collection_slug TEXT NOT NULL,
            place_id        TEXT NOT NULL,
            owner_id        TEXT,
            author_name     TEXT,
            body            TEXT NOT NULL,
            created_at      TEXT NOT NULL
        );
        INSERT INTO pin_comments (id, collection_slug, place_id, body, created_at)
        VALUES ('pc_old', 'slug0000', 'pl_1', '예전 코멘트', '2026-12-01T10:00:00+09:00');
        """
    )
    conn.commit()
    conn.close()

    db.init_db(seed=False)

    columns = {row["name"] for row in _columns(path, "pin_comments")}
    assert "hidden" in columns
    with db.get_conn() as conn:
        row = conn.execute("SELECT hidden FROM pin_comments WHERE id = 'pc_old'").fetchone()
        assert row["hidden"] == 0
        assert conn.execute("SELECT COUNT(*) AS n FROM pin_comment_reports").fetchone()["n"] == 0
