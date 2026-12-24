"""속도 최적화(2026-12-08) 회귀: 커넥션 풀·중복 조회 제거·유휴 폴링.

실서버에서 요청마다 원격 Postgres에 새로 접속하던 비용(접속 1회 ~845ms)을 없애기 위해
`db.get_conn()`이 `psycopg_pool.ConnectionPool`에서 연결을 빌려 쓰고 돌려준다.
여기서는 psycopg·psycopg_pool을 대역으로 바꿔 (1) 연결 재사용, (2) 커밋/롤백,
(3) 깨진 연결 버리기, (4) 앱 종료 시 풀 닫기, (5) 풀이 없을 때의 폴백을 확인한다.
"""

from __future__ import annotations

import sys
import types

import pytest

from app import db


class _RawConnection:
    """psycopg.Connection 대역(쿼리는 실행하지 않고 커밋·롤백만 센다)."""

    def __init__(self, name: str = "raw") -> None:
        self.name = name
        self.commits = 0
        self.rollbacks = 0
        self.closed = False
        self.broken = False

    def execute(self, *_args, **_kwargs):  # pragma: no cover - 이 대역은 쿼리를 쓰지 않는다.
        raise AssertionError("no SQL expected")

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1

    def close(self) -> None:
        self.closed = True


class _PoolTimeout(Exception):
    """psycopg_pool.PoolTimeout 대역."""


class _FakePool:
    """psycopg_pool.ConnectionPool 대역.

    **실제 라이브러리와 같은 시그니처만 둔다**: `getconn(timeout=None)`, `putconn(conn)`.
    (예전 대역이 `putconn(conn, discard=…)`를 받아 줘서 운영에서만 터지는 TypeError 를
    놓쳤다 — 2026-12-08. 이제 인자가 다르면 여기서 바로 깨진다.)
    """

    instances: list[_FakePool] = []

    def __init__(self, **kwargs) -> None:
        self.kwargs = kwargs
        self.raw = _RawConnection()
        self.getconn_calls = 0
        self.putconn_calls: list[_RawConnection] = []
        self.closed = False
        self.last_timeout = None
        _FakePool.instances.append(self)

    def getconn(self, timeout=None):
        self.getconn_calls += 1
        self.last_timeout = timeout
        return self.raw

    def putconn(self, conn) -> None:
        self.putconn_calls.append(conn)

    def close(self) -> None:
        self.closed = True

    def get_stats(self):
        return {"pool_size": 1, "pool_available": 1}

    @staticmethod
    def check_connection(_conn) -> None:  # 실제 풀의 check 콜백 자리
        return None


@pytest.fixture()
def fake_postgres(monkeypatch):
    """DATABASE_URL + psycopg/psycopg_pool 대역. 직접 connect 하면 실패하도록 둔다."""
    def _connect(*_args, **_kwargs):
        raise AssertionError("pooled path must not open a new connection")

    psycopg = types.ModuleType("psycopg")
    rows = types.ModuleType("psycopg.rows")
    rows.dict_row = object()
    psycopg.rows = rows
    psycopg.connect = _connect
    pool_module = types.ModuleType("psycopg_pool")
    pool_module.ConnectionPool = _FakePool
    pool_module.PoolTimeout = _PoolTimeout

    monkeypatch.setitem(sys.modules, "psycopg", psycopg)
    monkeypatch.setitem(sys.modules, "psycopg.rows", rows)
    monkeypatch.setitem(sys.modules, "psycopg_pool", pool_module)
    monkeypatch.setenv("DATABASE_URL", "postgresql://pool/db")
    monkeypatch.delenv("INSTA_PLACE_DB", raising=False)

    db.close_pool()
    _FakePool.instances.clear()
    yield
    db.close_pool()
    _FakePool.instances.clear()


def test_connection_pool_reuses_one_remote_connection(fake_postgres):
    with db.get_conn() as conn:
        assert conn.dialect == "postgres"
    with db.get_conn() as conn:
        assert conn.dialect == "postgres"

    pool = _FakePool.instances[0]
    # 두 번 빌렸지만 새 연결을 열지 않았다(psycopg.connect 대역이 불리면 실패한다).
    assert pool.getconn_calls == 2
    assert len(pool.putconn_calls) == 2
    assert pool.raw.commits == 2
    assert pool.raw.closed is False


def test_pool_returns_connection_after_failure_and_rolls_back(fake_postgres):
    with pytest.raises(RuntimeError):
        with db.get_conn():
            raise RuntimeError("boom")

    pool = _FakePool.instances[0]
    assert pool.raw.rollbacks == 1
    assert pool.putconn_calls == [pool.raw]


def test_broken_connection_is_closed_before_return(fake_postgres):
    """깨진 연결은 닫아서 돌려준다 → psycopg_pool 이 UNKNOWN 상태를 보고 새 연결로 교체한다."""
    with db.get_conn() as conn:
        conn._raw.broken = True  # DB가 끊긴 연결처럼 표시
    pool = _FakePool.instances[0]
    assert pool.putconn_calls == [pool.raw]
    assert pool.raw.closed is True


def test_pool_sizes_are_bounded_for_free_plan(fake_postgres):
    db.get_conn().close()
    pool = _FakePool.instances[0]
    assert pool.kwargs["min_size"] >= 1
    assert 2 <= pool.kwargs["max_size"] <= 10
    # 체크아웃마다 `SELECT 1` 을 보내지 않고, 오래 놀았을 때만 검사한다(2차 속도 개선).
    assert pool.kwargs["check"] is db._check_connection_if_stale
    assert db._check_connection_if_stale is not _FakePool.check_connection


def test_close_pool_closes_every_connection(fake_postgres):
    db.get_conn().close()
    pool = _FakePool.instances[0]
    db.close_pool()
    assert pool.closed is True
    # 닫은 뒤 다시 쓰면 새 풀을 만든다(앱 재시작·테스트 격리).
    db.get_conn().close()
    assert len(_FakePool.instances) == 2


def test_pool_falls_back_to_direct_connection_without_psycopg_pool(monkeypatch):
    """psycopg_pool 이 없는 환경(테스트·최소 설치)은 예전처럼 그때그때 연결한다."""
    opened: list[str] = []

    class _Direct(_RawConnection):
        def __init__(self) -> None:
            super().__init__("direct")
            opened.append("direct")

    def _connect(url, row_factory=None, connect_timeout=None, prepare_threshold=None):
        assert url == "postgresql://direct/db"
        assert connect_timeout == db._CONNECT_TIMEOUT_SECONDS
        return _Direct()

    psycopg = types.ModuleType("psycopg")
    rows = types.ModuleType("psycopg.rows")
    rows.dict_row = object()
    psycopg.rows = rows
    psycopg.connect = _connect

    monkeypatch.setitem(sys.modules, "psycopg", psycopg)
    monkeypatch.setitem(sys.modules, "psycopg.rows", rows)
    # psycopg_pool 이 설치돼 있으면 import 가 실제 라이브러리로 가므로, 없는 것처럼 막는다.
    monkeypatch.setitem(sys.modules, "psycopg_pool", None)
    monkeypatch.setenv("DATABASE_URL", "postgresql://direct/db")
    db.close_pool()
    try:
        with db.get_conn() as conn:
            conn.commit()
        assert opened == ["direct"]
    finally:
        db.close_pool()


def test_geocode_cache_table_is_created_once_per_database(tmp_path, monkeypatch):
    """캐시 조회·저장마다 `CREATE TABLE IF NOT EXISTS`를 새 연결로 돌리지 않는다."""
    from app.services import geocode

    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "cache.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.reset_db()
    calls: list[int] = []
    real = db.get_conn

    def counting():
        calls.append(1)
        return real()

    monkeypatch.setattr(db, "get_conn", counting)
    monkeypatch.setattr(geocode.db, "get_conn", counting)
    db.ensure_cache_table()
    db.ensure_cache_table()
    db.geocode_cache_get("missing-key")
    db.geocode_cache_put("k", "offline", "성수동", "{}")
    db.geocode_cache_get("k")
    # 테이블 보장은 0회(init_db가 이미 만들었고 표시도 됨), 캐시 조회·저장만 각 1회.
    assert len(calls) == 3


# --------------------------------------------------------------------------- #
# 요청당 DB 접속 수 줄이기(실서버 응답 = 205ms + 845ms × 접속 수)
# --------------------------------------------------------------------------- #
def _count_connections(monkeypatch) -> list[int]:
    calls: list[int] = []
    real = db.get_conn

    def counting():
        calls.append(1)
        return real()

    monkeypatch.setattr(db, "get_conn", counting)
    return calls


def test_auth_me_reads_referral_value_once(client, login, bearer, monkeypatch):
    """`with_pass_benefits`·`ai_quota`가 같은 컬럼을 두 번 조회하지 않는다(접속 5 → 3)."""
    token = login("apple", "speed-me")["access_token"]
    headers = bearer(token)

    calls = _count_connections(monkeypatch)
    response = client.get("/api/auth/me", headers=headers)
    assert response.status_code == 200, response.text
    # 인증(1) + 통계(1) + 오늘 AI 사용량(1)
    assert len(calls) <= 3

    body = response.json()
    assert body["user"]["id"]
    # 내부 전용 값은 응답에 나가지 않는다.
    assert "referral_reward_until" not in body["user"]
    assert "referral_reward_until" not in response.text
    assert body["ai_quota"]["authenticated"] is True


def test_referral_pass_still_applies_from_the_single_read(client, login, bearer, monkeypatch):
    """접속을 줄여도 추천 7일 패스(광고 없음·AI 공정사용 하루 15회)는 그대로 적용된다."""
    from datetime import datetime, timedelta

    from app.db import KST

    token = login("apple", "speed-pass")["access_token"]
    headers = bearer(token)
    user = client.get("/api/auth/me", headers=headers).json()["user"]
    until = (datetime.now(KST) + timedelta(days=2)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        conn.execute("UPDATE users SET referral_reward_until = ? WHERE id = ?", (until, user["id"]))

    body = client.get("/api/auth/me", headers=headers).json()
    assert body["user"]["referral_pass"] is True
    assert body["user"]["ad_free"] is True
    assert body["user"]["referral_pass_until"]
    assert body["ai_quota"]["referral_pass"] is True
    # 2026-12-24 원가 방어: 7일 패스는 무한이 아니라 하루 상한(15회) 공정사용이다.
    assert body["ai_quota"]["unlimited"] is False
    assert body["ai_quota"]["fair_use"] is True
    assert body["ai_quota"]["limit"] == 15


def test_places_default_list_skips_the_count_query(client, login, bearer, monkeypatch):
    """앱 홈 기본 목록은 `count_places`를 따로 돌리지 않는다(접속 3 → 2)."""
    headers = bearer(login("apple", "speed-list")["access_token"])
    for index in range(3):
        client.post("/api/places", json={"name": f"목록 {index}", "category": "카페"}, headers=headers)

    calls = _count_connections(monkeypatch)
    body = client.get("/api/places", headers=headers).json()
    assert len(calls) == 4  # 인증 + 목록 + 사진 + 폴더 (count_places 는 빠졌다)
    assert len(body["items"]) == 3
    assert body["matched"] is None  # 앱은 `total`로 대체한다

    calls.clear()
    badge = client.get("/api/places", params={"count_only": "true"}, headers=headers).json()
    assert badge["matched"] == 3
    assert len(calls) == 2  # 지도 배지는 개수만 세므로 인증 + count


def test_places_filtered_list_still_reports_matched(client, login, bearer):
    headers = bearer(login("apple", "speed-filter")["access_token"])
    for index in range(3):
        client.post("/api/places", json={"name": f"필터 {index}", "category": "카페"}, headers=headers)
    body = client.get("/api/places", params={"category": "카페"}, headers=headers).json()
    assert body["matched"] == 3


def test_idle_worker_polling_is_at_least_five_seconds():
    """유휴 워커가 1초마다 DB를 찌르지 않는다(새 작업은 _WAKE로 즉시 깨운다)."""
    from app.services import place_analysis_jobs

    assert place_analysis_jobs._IDLE_POLL_SECONDS >= 5


def test_pool_checkout_has_a_bounded_wait(fake_postgres):
    """풀이 비었을 때 오래 붙들지 않는다(기본 5초, 설정 가능)."""
    db.get_conn().close()
    pool = _FakePool.instances[0]
    assert pool.last_timeout == db._POOL_GET_TIMEOUT_SECONDS
    assert pool.last_timeout <= 10


def test_health_stays_db_free(client, login, bearer, monkeypatch):
    """Docker HEALTHCHECK(30초)·Render 헬스체크가 DB 접속을 잡지 않는다."""
    headers = bearer(login("apple", "speed-health")["access_token"])

    calls = _count_connections(monkeypatch)
    body = client.get("/api/health", headers=headers).json()
    assert len(calls) == 0
    assert body["status"] == "ok"
    assert "places" not in body

    calls.clear()
    detail = client.get("/api/health?db=1", headers=headers).json()
    assert len(calls) == 1
    assert detail["places"] >= 0
    assert detail["db_pool"]["mode"] in {"pool", "direct"}


def test_pool_timeout_rejects_instead_of_opening_more_connections(fake_postgres, monkeypatch):
    """풀에 자리가 없으면 직접 연결을 더 열지 않고 DatabaseBusy(503)로 실패한다."""
    from psycopg_pool import PoolTimeout as FakePoolTimeout  # 대역 모듈

    class _TimeoutPool(_FakePool):
        def getconn(self, timeout=None):
            self.getconn_calls += 1
            raise FakePoolTimeout("pool exhausted")

    pool = _TimeoutPool()
    monkeypatch.setattr(db, "_get_pool", lambda url: pool)
    with pytest.raises(db.DatabaseBusy):
        db.get_conn()
    # 직접 연결(psycopg.connect 대역)은 불리지 않았다 — 새 연결을 열지 않았다는 뜻이다.
    assert pool.getconn_calls == 1


def test_db_busy_is_reported_as_503_with_retry_after(client, login, bearer, monkeypatch):
    """풀이 잠시 비었을 때 500 스택 대신 503 + Retry-After 로 알린다."""
    headers = bearer(login("apple", "speed-busy")["access_token"])

    def boom(**_kwargs):
        raise db.DatabaseBusy("지금 접속이 몰려 잠시 기다려야 해요.")

    monkeypatch.setattr(db, "total_places", boom)
    response = client.get("/api/health?db=1", headers=headers)
    assert response.status_code == 503
    body = response.json()
    assert body["error"]["code"] == "db_busy"
    assert response.headers.get("retry-after") == "2"
