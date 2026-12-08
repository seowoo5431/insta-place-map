"""2차 속도 최적화를 **진짜 `psycopg_pool` + 진짜 PostgreSQL**로 검증한다(PGlite 소켓 서버).

확인하는 것:
1. 한 HTTP 요청이 커넥션을 **한 번만** 빌린다(`/api/auth/me`·`GET /api/places`·`POST /api/places`).
2. 웜 체크아웃은 `SELECT 1` 생존 확인을 **하지 않는다**(요청당 추가 왕복 0회).
3. 오래 놀았거나 한 번도 안 쓴 연결은 그때만 확인한다(끊긴 연결 감지는 유지).
4. 끊긴 연결은 첫 읽기에서 새 연결로 바꿔 한 번만 다시 시도하고, 쓰기는 다시 보내지 않는다.
5. 요청이 실패해도 트랜잭션을 정리하고 연결을 풀에 돌려준다.

실행(PGlite 소켓 서버 예):
    TEST_POSTGRES_URL=postgresql://postgres@127.0.0.1:55433/postgres \\
        python -m pytest -q tests/test_pool_postgres_scope.py
"""

from __future__ import annotations

import os

import pytest

from app import db

URL = os.environ.get("TEST_POSTGRES_URL", "").strip()

pytestmark = pytest.mark.skipif(not URL, reason="TEST_POSTGRES_URL 이 없어 실제 PostgreSQL 검증을 건너뜁니다")


@pytest.fixture(autouse=True)
def real_pool(monkeypatch):
    """DATABASE_URL 을 테스트 PostgreSQL 로 두고, 풀을 테스트마다 새로 만든다."""
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("PINMAP_DB_POOL_MIN_SIZE", "1")
    # PGlite 는 한 번에 한 세션만 받으므로 풀을 1개로 둔다(동시성은 test_pool_postgres.py 담당).
    monkeypatch.setenv("PINMAP_DB_POOL_MAX_SIZE", "1")
    monkeypatch.setenv("PINMAP_DB_POOL_GET_TIMEOUT_SECONDS", "3")
    # PGlite 는 소켓 연결들이 한 세션을 공유해 prepared statement 이름이 엇갈린다 → 끈다.
    monkeypatch.setenv("PINMAP_DB_PREPARE_THRESHOLD", "off")
    monkeypatch.delenv("INSTA_PLACE_DB", raising=False)
    db.close_pool()
    yield
    db.close_pool()


@pytest.fixture(scope="module", autouse=True)
def schema_ready():
    """PGlite 데이터 디렉터리는 실행마다 새로 만든다 → 스키마를 한 번만 준비한다."""
    if not URL:
        yield
        return
    backup = {
        name: os.environ.get(name)
        for name in ("DATABASE_URL", "PINMAP_DB_POOL_MAX_SIZE", "PINMAP_DB_PREPARE_THRESHOLD", "INSTA_PLACE_DB")
    }
    os.environ["DATABASE_URL"] = URL
    os.environ["PINMAP_DB_POOL_MAX_SIZE"] = "1"
    os.environ["PINMAP_DB_PREPARE_THRESHOLD"] = "off"
    os.environ.pop("INSTA_PLACE_DB", None)
    db.close_pool()
    db.init_db(seed=False)
    db.close_pool()
    for name, value in backup.items():
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value
    yield


def _ping(conn) -> int:
    return int(conn.execute("SELECT 1 AS ok").fetchone()["ok"])


def _pool():
    """풀은 첫 `get_conn()` 때 만들어진다 — 여기서 한 번 데워 두고 돌려준다."""
    if db._POOL is None:
        db.get_conn().close()
    pool = db._POOL
    assert pool is not None and db.pool_status()["mode"] == "pool", db.pool_status()
    return pool


def _count_liveness_pings(monkeypatch) -> list[int]:
    """풀이 생존 확인(`SELECT 1` 왕복)을 실제로 몇 번 했는지 센다.

    psycopg_pool 은 체크아웃마다 `check` 콜백을 **부른다**. 왕복이 드는 것은 그 콜백이
    `ConnectionPool.check_connection` 까지 내려갔을 때뿐이므로 그 지점을 센다.
    """
    from psycopg_pool import ConnectionPool

    pings: list[int] = []
    real = ConnectionPool.check_connection

    def counting(raw):
        pings.append(1)
        return real(raw)

    monkeypatch.setattr(ConnectionPool, "check_connection", staticmethod(counting))
    return pings


def test_one_request_checks_out_one_connection():
    """요청 안에서 `get_conn()` 을 여러 번 불러도 풀 체크아웃은 1회다(공유 연결)."""
    db.get_conn().close()  # 워밍업(풀·연결 준비)
    pool = _pool()

    pool.pop_stats()
    with db.request_scope():
        first = db.get_conn()
        assert db.get_conn() is first  # 블록마다 새 체크아웃을 하지 않는다
        with db.get_conn() as conn:
            assert _ping(conn) == 1
    assert pool.get_stats()["requests_num"] == 1, pool.get_stats()


def test_outside_a_request_each_get_conn_is_independent():
    """백그라운드 워커·테스트처럼 요청 밖에서는 기존처럼 불 때마다 독립 연결을 빌리고 반납한다."""
    assert db._REQUEST_SCOPE.get() is None
    first = db.get_conn()
    assert first._shared is False
    try:
        assert _ping(first) == 1
    finally:
        first.close()
    assert first._pool is None  # 블록을 벗어나면 풀로 돌아갔다

    second = db.get_conn()
    try:
        assert second is not first and second._shared is False
        assert _ping(second) == 1
    finally:
        second.close()


def test_request_scope_rolls_back_when_the_request_fails():
    """요청이 끝나면 아직 커밋하지 않은 변경은 롤백하고 연결은 풀로 돌아온다."""
    pool = _pool()
    marker = "pool-scope-uncommitted"

    with pytest.raises(RuntimeError):
        with db.request_scope():
            conn = db.get_conn()
            conn.execute(
                "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
                (marker, "guest", marker, "2026-12-08T00:00:00+09:00"),
            )
            raise RuntimeError("요청 도중 실패")

    with db.get_conn() as conn:
        assert conn.execute("SELECT 1 FROM users WHERE id = ?", (marker,)).fetchone() is None
    assert pool.get_stats()["pool_available"] >= 1


def test_request_scope_commits_on_success():
    marker = "pool-scope-committed"
    with db.request_scope():
        conn = db.get_conn()
        conn.execute(
            "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
            (marker, "guest", marker, "2026-12-08T00:00:00+09:00"),
        )
    with db.get_conn() as conn:
        assert conn.execute("SELECT 1 FROM users WHERE id = ?", (marker,)).fetchone() is not None
        conn.execute("DELETE FROM users WHERE id = ?", (marker,))


def test_warm_checkout_does_not_run_a_liveness_query(monkeypatch):
    """최근에 쓴 연결은 빌려줄 때 `SELECT 1` 왕복을 하지 않는다(웜 요청 추가 왕복 0회)."""
    db.get_conn().close()  # 워밍업: 이 체크아웃은 검사 1회를 할 수 있다
    _pool()
    pings = _count_liveness_pings(monkeypatch)

    for _ in range(3):
        with db.request_scope():
            with db.get_conn() as conn:
                assert _ping(conn) == 1
    assert pings == [], pings


def test_stale_connection_is_checked_before_use(monkeypatch):
    """오래 놀았거나(임계값 초과) 아직 쓴 적 없는 연결은 그때만 살아 있는지 확인한다."""
    db.get_conn().close()
    _pool()
    pings = _count_liveness_pings(monkeypatch)
    monkeypatch.setattr(db, "_POOL_STALE_CHECK_SECONDS", 0.0)

    with db.get_conn() as conn:
        assert _ping(conn) == 1
    assert len(pings) == 1, pings


def test_broken_connection_recovers_on_the_first_read():
    """풀에 든 연결이 끊겨 있으면 첫 읽기에서 새 연결로 바꿔 한 번만 다시 시도한다."""
    conn = db.get_conn()  # 요청 밖 = 독립 연결, 아직 문장을 하나도 보내지 않았다
    old_raw = conn._raw
    old_raw.close()  # 서버·네트워크가 끊은 상황

    assert int(conn.execute("SELECT 1 AS ok").fetchone()["ok"]) == 1
    assert conn._raw is not old_raw
    conn.close()


def test_broken_connection_never_retries_a_write():
    """쓰기는 첫 문장이어도 다시 보내지 않는다(이중 반영 방지)."""
    conn = db.get_conn()
    raw = conn._raw
    raw.close()
    with pytest.raises(Exception) as error:
        conn.execute(
            "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
            ("pool-write-retry", "guest", "pool-write-retry", "2026-12-08T00:00:00+09:00"),
        )
    assert conn._raw is raw  # 연결을 바꿔 다시 보내지 않았다
    assert "closed" in str(error.value).lower() or "connection" in str(error.value).lower()
    conn.close()


# --------------------------------------------------------------------------- #
# 앱 전체: 엔드포인트 하나가 풀 체크아웃 1회 · SELECT 1 0회
# --------------------------------------------------------------------------- #
@pytest.fixture()
def pg_client(monkeypatch):
    monkeypatch.setenv("PINMAP_AUTH_SECRET", "test-secret")
    monkeypatch.setenv("PINMAP_ALLOW_DEV_TOKENS", "true")
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "600")
    monkeypatch.setenv("PINMAP_RANKING_MIN_USERS", "0")
    monkeypatch.delenv("PINMAP_AUTH_REQUIRED", raising=False)
    # 스키마는 module 픽스처가 이미 만들었다. PGlite 는 소켓 연결들이 한 세션을 공유해
    # `init_db` 를 두 번 돌리면 prepared statement 이름이 겹치므로 앱 시작 때는 건너뛴다.
    monkeypatch.setattr(db, "init_db", lambda *_args, **_kwargs: None)

    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    reset_rate_limits()
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def _access_token(client) -> dict[str, str]:
    response = client.post("/api/auth/guest", json={"display_name": "풀측정"})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_endpoints_use_one_checkout_and_no_liveness_query(pg_client, monkeypatch):
    headers = _access_token(pg_client)
    client = pg_client

    # 워밍업: 첫 체크아웃은 연결 검사 1회를 할 수 있고, 그 뒤 응답으로 풀이 데워진다.
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    client.post("/api/places", json={"name": "풀확인 카페", "category": "카페"}, headers=headers)
    _pool()
    pings = _count_liveness_pings(monkeypatch)
    pool = _pool()

    def measured(method: str, path: str, **kwargs):
        pool.pop_stats()
        before = len(pings)
        response = getattr(client, method)(path, headers=headers, **kwargs)
        stats = pool.get_stats()
        return response, stats["requests_num"], len(pings) - before

    response, checkouts, check_calls = measured("get", "/api/auth/me")
    assert response.status_code == 200, response.text
    assert response.json()["stats"]["total"] >= 1
    assert checkouts == 1, (checkouts, "auth/me")
    assert check_calls == 0, (check_calls, "auth/me")

    response, checkouts, check_calls = measured("get", "/api/places")
    assert response.status_code == 200, response.text
    assert response.json()["items"], response.text
    assert checkouts == 1, (checkouts, "GET places")
    assert check_calls == 0, (check_calls, "GET places")

    response, checkouts, check_calls = measured(
        "post", "/api/places", json={"name": "풀확인 베이커리", "category": "카페"}
    )
    assert response.status_code == 201, response.text
    assert checkouts == 1, (checkouts, "POST places")
    assert check_calls == 0, (check_calls, "POST places")


def test_get_places_counts_matched_in_the_same_round_trip(pg_client, monkeypatch):
    """지도 배지·페이지 목록은 목록과 전체 개수를 한 문장으로 읽는다(COUNT 왕복 제거)."""
    headers = _access_token(pg_client)
    for index in range(3):
        pg_client.post("/api/places", json={"name": f"페이지 {index}", "category": "카페"}, headers=headers)

    _pool()
    calls: list[str] = []
    real = db.count_places

    def counting(**filters):
        calls.append("count")
        return real(**filters)

    monkeypatch.setattr(db, "count_places", counting)
    body = pg_client.get("/api/places", params={"category": "카페", "limit": 2}, headers=headers).json()
    assert body["matched"] == 3
    assert len(body["items"]) == 2
    assert calls == [], calls


def test_a_failed_request_returns_the_connection(pg_client, monkeypatch):
    headers = _access_token(pg_client)
    pool = _pool()

    def boom(*_args, **_kwargs):
        raise RuntimeError("의도한 실패")

    real = db.me_overview
    monkeypatch.setattr(db, "me_overview", boom)
    response = pg_client.get("/api/auth/me", headers=headers)
    assert response.status_code == 500, response.text

    monkeypatch.setattr(db, "me_overview", real)
    assert pg_client.get("/api/auth/me", headers=headers).status_code == 200
    assert pool.get_stats()["pool_available"] >= 1


def test_read_only_request_sends_one_commit_instead_of_one_per_block(monkeypatch):
    """읽기만 한 요청은 블록마다 COMMIT 왕복(190ms)을 보내지 않고, 요청 끝에 한 번만 보낸다."""
    import psycopg

    _pool()
    conns = []

    real_commit = psycopg.Connection.commit

    def counting_commit(self):
        try:
            if self.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
                conns.append(1)
        except Exception:  # noqa: BLE001 - 닫힌 연결
            pass
        return real_commit(self)

    monkeypatch.setattr(psycopg.Connection, "commit", counting_commit)

    with db.request_scope():
        for _ in range(4):
            with db.get_conn() as conn:
                assert _ping(conn) == 1
    assert len(conns) == 1, conns


def test_write_block_commits_even_when_the_request_fails_later():
    """쓰기가 있던 블록은 그 자리에서 커밋한다(요청이 뒤에서 실패해도 남는다)."""
    marker = "pool-block-commit"
    with pytest.raises(RuntimeError):
        with db.request_scope():
            with db.get_conn() as conn:
                conn.execute(
                    "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
                    (marker, "guest", marker, "2026-12-08T00:00:00+09:00"),
                )
            raise RuntimeError("쓰기 뒤에 실패")

    with db.get_conn() as conn:
        kept = conn.execute("SELECT 1 FROM users WHERE id = ?", (marker,)).fetchone()
        conn.execute("DELETE FROM users WHERE id = ?", (marker,))
    assert kept is not None
