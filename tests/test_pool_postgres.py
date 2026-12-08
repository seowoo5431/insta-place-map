"""실제 `psycopg_pool` + 실제 PostgreSQL 로 커넥션 풀을 검증한다(대역 아님).

왜 필요한가: 2026-12-08 운영에서 `pool.putconn(conn, discard=…)` 라는 **존재하지 않는 인자**를
써서 모든 요청이 500이 되었는데, 단위 테스트의 대역이 그 인자를 받아 주는 바람에 잡지 못했다.
여기서는 진짜 라이브러리·진짜 서버로 (a) 연결 재사용 (b) 깨진 연결 교체 (c) 자리가 없을 때
직접 연결이 늘지 않는지를 확인한다.

실행(PGlite 소켓 서버 예):
    TEST_POSTGRES_URL=postgresql://postgres@127.0.0.1:55432/postgres \\
        python -m pytest -q tests/test_pool_postgres.py

PGlite 는 한 번에 한 세션만 받으므로 동시성은 **풀 쪽 계정(max_size=1 고갈 → DatabaseBusy)** 으로
검증한다. 그래도 새 TCP 연결을 열지 않았다는 사실은 DatabaseBusy 로 확인된다
(직접 연결을 열었다면 PGlite 가 "server closed the connection" 오류를 냈을 것이다).
"""

from __future__ import annotations

import os
import time

import pytest

from app import db

URL = os.environ.get("TEST_POSTGRES_URL", "").strip()

pytestmark = pytest.mark.skipif(not URL, reason="TEST_POSTGRES_URL 이 없어 실제 PostgreSQL 검증을 건너뜁니다")


@pytest.fixture(autouse=True)
def real_pool(monkeypatch):
    """DATABASE_URL 을 테스트 PostgreSQL 로 두고, 풀을 테스트마다 새로 만든다."""
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("PINMAP_DB_POOL_MIN_SIZE", "1")
    monkeypatch.setenv("PINMAP_DB_POOL_MAX_SIZE", "1")
    monkeypatch.setenv("PINMAP_DB_POOL_GET_TIMEOUT_SECONDS", "2")
    db.close_pool()
    yield
    db.close_pool()


def _ping(conn) -> int:
    return int(conn.execute("SELECT 1 AS ok").fetchone()["ok"])


def _backend_pid(conn) -> int:
    return int(conn.execute("SELECT pg_backend_pid() AS pid").fetchone()["pid"])


def test_pool_reuses_one_connection_for_many_requests():
    """요청이 여러 번 와도 새 연결(핸드셰이크)을 열지 않고 같은 세션을 재사용한다."""
    pids = set()
    started = time.perf_counter()
    for _ in range(12):
        with db.get_conn() as conn:
            assert _ping(conn) == 1
            pids.add(_backend_pid(conn))
    elapsed = time.perf_counter() - started

    status = db.pool_status()
    assert status["mode"] == "pool"
    assert status["max_size"] == 1
    assert pids == {min(pids)}, pids  # 12번 모두 같은 백엔드(PID)
    assert elapsed < 5, elapsed


def test_connection_returns_to_pool_after_an_error():
    """예외로 끝난 요청도 롤백 후 연결을 풀에 돌려준다(다음 요청이 같은 세션을 쓴다)."""
    with db.get_conn() as conn:
        first_pid = _backend_pid(conn)

    with pytest.raises(RuntimeError):
        with db.get_conn() as conn:
            _ping(conn)
            raise RuntimeError("boom")

    with db.get_conn() as conn:
        assert _ping(conn) == 1
        assert _backend_pid(conn) == first_pid


def test_broken_connection_is_replaced_in_the_pool():
    """끊긴 연결은 풀에 남지 않고 새 연결로 교체된다(깨진 연결 재사용 없음)."""
    from psycopg_pool import ConnectionPool

    # 풀이 끊긴 연결을 거르도록 check 콜백이 걸려 있는지 먼저 확인한다.
    db.get_conn().close()
    assert db._POOL._check is ConnectionPool.check_connection

    conn = db.get_conn()
    old_raw = conn._raw
    assert _ping(conn) == 1
    # 클라이언트 쪽 소켓이 죽은 상황(네트워크 끊김·서버 유휴 정리)과 같게 만든다.
    old_raw.close()
    conn.close()  # 반납 → 풀이 UNKNOWN 상태를 보고 버린다

    with db.get_conn() as fresh:
        assert _ping(fresh) == 1
        assert fresh._raw is not old_raw  # 같은 끊긴 객체를 다시 주지 않았다
    assert db.pool_status()["size"] == 1  # 1개로 유지(새로 채움)


def test_pool_exhaustion_rejects_instead_of_opening_more_connections():
    """풀 자리가 없을 때 직접 연결을 더 열지 않고 DatabaseBusy(503)로 실패한다."""
    held = db.get_conn()  # max_size=1 을 붙잡는다
    try:
        with pytest.raises(db.DatabaseBusy):
            db.get_conn()  # 직접 psycopg.connect 를 열었다면 PGlite 가 다른 오류를 냈을 것
    finally:
        held.close()

    # 돌려준 뒤에는 다시 정상으로 회복된다.
    with db.get_conn() as conn:
        assert _ping(conn) == 1
