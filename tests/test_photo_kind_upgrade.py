"""예전 `place_photos`(kind 컬럼 없음)에서 DB 초기화를 두 번 해도 되는지 (PR #71 회귀 방지).

PR #69가 사진 `kind` 컬럼과 `idx_photos_kind` 인덱스를 넣었는데, 인덱스를 **컬럼 추가보다 먼저**
만들어 운영 PostgreSQL이 `UndefinedColumn: kind`로 시작하지 못했다(PR #71이 순서를 고쳤다).
이 테스트는 그 상황을 그대로 만든다.

1. 예전 형식(`kind` 없는) `place_photos` 테이블과 기존 사진 행을 넣는다.
2. `init_db()`를 **두 번 연속** 실행한다(첫 배포 + 다음 재시작).
3. 기존 행이 그대로 남고, `kind`가 채워지고(기본 `place`), `idx_photos_kind`가 생겼는지 본다.

- `test_legacy_place_photos_upgrade_twice_sqlite`는 항상 돈다(CI 기본).
- `test_legacy_place_photos_upgrade_twice_postgres`는 **실제 PostgreSQL**에서 같은 일을 한다.
  `PINMAP_TEST_POSTGRES_URL`(예: `postgresql://postgres:postgres@127.0.0.1:5432/pinmap_test`)이
  있을 때만 돌고, 없으면 이유를 남기고 건너뛴다. CI 에서 실제 PostgreSQL 로 돌리려면 PostgreSQL
  서비스와 이 값을 주는 잡이 필요하다(`docs/android-billing-compat.md` 6절).
"""

from __future__ import annotations

import os
import sqlite3
import uuid

import pytest

from app import db

# 예전(PR #69 이전) `place_photos` — kind 컬럼만 없다.
LEGACY_PHOTO_DDL = """
CREATE TABLE place_photos (
    id          TEXT PRIMARY KEY,
    place_id    TEXT NOT NULL,
    owner_id    TEXT,
    mime        TEXT NOT NULL,
    caption     TEXT,
    width       INTEGER,
    height      INTEGER,
    byte_size   INTEGER NOT NULL DEFAULT 0,
    data_base64 TEXT NOT NULL,
    created_at  TEXT NOT NULL
)
"""

LEGACY_ROWS = [
    (
        "ph_old_00000000000000000001",
        "pl_legacy_1",
        "us_legacy",
        "image/jpeg",
        "예전 사진 1",
        640,
        480,
        1234,
        "b2xkLXBob3RvLTE=",
        "2026-12-01T10:00:00+09:00",
    ),
    (
        "ph_old_00000000000000000002",
        "pl_legacy_1",
        None,
        "image/png",
        None,
        None,
        None,
        0,
        "b2xkLXBob3RvLTI=",
        "2026-12-02T11:30:00+09:00",
    ),
]

INSERT_LEGACY = (
    "INSERT INTO place_photos "
    "(id, place_id, owner_id, mime, caption, width, height, byte_size, data_base64, created_at) "
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
)


def _assert_upgraded_photos(rows: list[dict], columns: dict[str, dict]) -> None:
    """기존 행·컬럼·기본값을 확인한다(SQLite·PostgreSQL 공통)."""
    assert "kind" in columns, "kind 컬럼이 추가되지 않았다"
    assert columns["kind"]["notnull"] is True
    assert "place" in (columns["kind"]["default"] or ""), columns["kind"]["default"]

    assert [row["id"] for row in rows] == [row[0] for row in LEGACY_ROWS]
    for row, legacy in zip(rows, LEGACY_ROWS, strict=True):
        assert row["place_id"] == legacy[1]
        assert row["mime"] == legacy[3]
        assert row["caption"] == legacy[4]
        assert row["byte_size"] == legacy[7]
        assert row["data_base64"] == legacy[8]  # 사진 본문이 그대로 남아야 한다
        assert row["created_at"] == legacy[9]
        assert row["kind"] == "place"  # 예전 행은 일반 사진(kind='place')으로 채워진다


# --------------------------------------------------------------------------- #
# SQLite (항상 실행)
# --------------------------------------------------------------------------- #
def test_legacy_place_photos_upgrade_twice_sqlite(tmp_path, monkeypatch):
    path = tmp_path / "legacy-photos.db"
    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)

    raw = sqlite3.connect(str(path))
    raw.execute(LEGACY_PHOTO_DDL)
    raw.executemany(INSERT_LEGACY, LEGACY_ROWS)
    raw.commit()
    raw.close()

    db.init_db(seed=False)
    db.init_db(seed=False)  # 두 번째 시작(재배포·재시작)도 실패하지 않아야 한다

    raw = sqlite3.connect(str(path))
    raw.row_factory = sqlite3.Row
    rows = [dict(row) for row in raw.execute("SELECT * FROM place_photos ORDER BY id")]
    columns = {row["name"]: {"notnull": bool(row["notnull"]), "default": row["dflt_value"]} for row in raw.execute("PRAGMA table_info(place_photos)")}
    index_sql = raw.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_photos_kind'"
    ).fetchone()
    raw.close()

    _assert_upgraded_photos(rows, columns)
    assert index_sql is not None, "idx_photos_kind 인덱스가 없다"
    assert "kind" in index_sql["sql"]

    # 새 사진은 kind를 넣지 않아도 'place', 방문 사진은 'visit'으로 들어간다.
    db.create_place({"name": "업그레이드 확인 카페", "id": "pl_legacy_1"})
    db.add_place_photo(
        "pl_legacy_1", owner_id=None, mime="image/jpeg", data_base64="bmV3", caption="새 사진"
    )
    db.add_place_photo(
        "pl_legacy_1", owner_id=None, mime="image/jpeg", data_base64="dmlzaXQ=", caption="방문", kind="visit"
    )
    assert db.count_place_photos("pl_legacy_1") == 3
    assert db.count_place_photos("pl_legacy_1", kind="visit") == 1


# --------------------------------------------------------------------------- #
# 실제 PostgreSQL (PINMAP_TEST_POSTGRES_URL 이 있을 때만)
# --------------------------------------------------------------------------- #
POSTGRES_URL = os.environ.get("PINMAP_TEST_POSTGRES_URL", "").strip()


LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _assert_test_database(url: str) -> None:
    """실수로 운영 DB를 건드리지 않게: 이름에 `test`가 있거나 내 PC(루프백) DB여야 한다."""
    import psycopg

    info = psycopg.conninfo.conninfo_to_dict(url)
    name = info.get("dbname") or ""
    host = info.get("host") or ""
    assert "test" in name or host in LOOPBACK_HOSTS, (
        "PINMAP_TEST_POSTGRES_URL 은 이름에 'test'가 든 DB 이거나 로컬(127.0.0.1) DB여야 합니다: "
        f"host={host!r} dbname={name!r}"
    )


def _drop_legacy_photos(url: str) -> None:
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("DROP TABLE IF EXISTS place_photos CASCADE")


@pytest.fixture()
def postgres_database(tmp_path, monkeypatch):
    """`place_photos`만 지운 PostgreSQL + `DATABASE_URL` 설정(다른 테이블은 그대로 둔다)."""
    pytest.importorskip("psycopg")
    _assert_test_database(POSTGRES_URL)
    _drop_legacy_photos(POSTGRES_URL)
    monkeypatch.setenv("DATABASE_URL", POSTGRES_URL)
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "ignored.db"))
    yield POSTGRES_URL
    _drop_legacy_photos(POSTGRES_URL)


@pytest.mark.skipif(not POSTGRES_URL, reason="PINMAP_TEST_POSTGRES_URL 없음 — 실제 PostgreSQL 테스트 건너뜀")
def test_legacy_place_photos_upgrade_twice_postgres(postgres_database):
    import psycopg
    from psycopg.rows import dict_row

    assert db.dialect() == "postgres"

    # 1) 예전 형식 테이블 + 기존 사진 행 (PR #69 이전에 만들어진 운영 DB와 같다)
    with psycopg.connect(postgres_database, row_factory=dict_row) as raw:
        raw.execute(LEGACY_PHOTO_DDL)
        with raw.cursor() as cur:
            cur.executemany(INSERT_LEGACY.replace("?", "%s"), LEGACY_ROWS)

    # 2) 첫 초기화 — PR #71 이전 코드라면 여기서 UndefinedColumn(kind)로 실패한다.
    db.init_db(seed=False)
    # 3) 다음 재시작(두 번째 초기화)
    db.init_db(seed=False)

    with psycopg.connect(postgres_database, row_factory=dict_row) as raw:
        rows = [dict(row) for row in raw.execute("SELECT * FROM place_photos ORDER BY id")]
        columns = {
            row["column_name"]: {
                "notnull": row["is_nullable"] == "NO",
                "default": row["column_default"],
            }
            for row in raw.execute(
                "SELECT column_name, is_nullable, column_default FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = 'place_photos'"
            )
        }
        index = raw.execute(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() "
            "AND indexname = 'idx_photos_kind'"
        ).fetchone()

    _assert_upgraded_photos(rows, columns)
    assert index is not None, "idx_photos_kind 인덱스가 없다"
    assert "(place_id, kind, created_at)" in index["indexdef"], index["indexdef"]

    # 새 사진도 같은 스키마에서 정상으로 들어간다(사진 목록·개수 조회가 kind 조건을 쓴다).
    place_id = f"pl_upgrade_{uuid.uuid4().hex[:8]}"
    db.create_place({"name": "업그레이드 확인 카페", "region": "대전", "id": place_id})
    db.add_place_photo(place_id, owner_id=None, mime="image/jpeg", data_base64="bmV3", caption="새 사진")
    db.add_place_photo(
        place_id, owner_id=None, mime="image/jpeg", data_base64="dmlzaXQ=", caption="방문", kind="visit"
    )
    assert db.count_place_photos(place_id) == 1
    assert db.count_place_photos(place_id, kind="visit") == 1
