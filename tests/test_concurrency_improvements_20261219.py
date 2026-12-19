"""동시 접속·다중 인스턴스 개선(2026-12-19) 회귀 테스트.

1. 분석 워커 다중 실행(`PLACE_ANALYSIS_WORKERS`, 기본 3)과 DB 풀 상한.
2. 외부 호출 중 요청 스코프 DB 연결 미점유(반납) — 추출·지오코딩·네이버·공통 HTTP.
3. 다중 인스턴스에서 `recover_running()` 이 살아 있는 다른 인스턴스의 작업을 되돌리지 않음.
"""

from __future__ import annotations

import threading
import time
import uuid
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from app import db, http_retry
from app.db import KST
from app.services import place_analysis_jobs as jobs

SAMPLE_DRAFT = {
    "name": "테스트 카페",
    "region": "성수동",
    "address": "서울 성동구 성수이로 78",
    "lat": 37.5446,
    "lng": 127.0559,
    "coord_accuracy": "exact",
    "category": "카페",
}


def _create_job(client, key=None, text=None):
    response = client.post(
        "/api/place-analysis-jobs",
        json={"text": text or f"📍테스트 카페 {uuid.uuid4().hex[:6]}\n서울 성동구 성수이로 78", "idempotency_key": key or uuid.uuid4().hex},
    )
    assert response.status_code == 202, response.text
    return response.json()["job"]["id"]


def _job_row(job_id):
    with db.get_conn() as conn:
        return dict(conn.execute("SELECT * FROM place_analysis_jobs WHERE id=?", (job_id,)).fetchone())


def _set_job(job_id, **fields):
    assignments = {key: value for key, value in fields.items()}
    sql = "UPDATE place_analysis_jobs SET " + ", ".join(f"{key}=?" for key in assignments) + " WHERE id=?"
    with db.get_conn() as conn:
        conn.execute(sql, (*assignments.values(), job_id))
        conn.commit()


def _stamp(delta_seconds: int) -> str:
    return (datetime.now(KST) + timedelta(seconds=delta_seconds)).isoformat(timespec="seconds")


# --------------------------------------------------------------------------- #
# 1. 다중 워커 + 풀 크기
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("raw", "expected"),
    [(None, 3), ("", 3), ("1", 1), ("0", 1), ("-2", 1), ("5", 5), ("abc", 3), ("99", 16)],
)
def test_worker_count_env_default_and_minimum(monkeypatch, raw, expected):
    if raw is None:
        monkeypatch.delenv("PLACE_ANALYSIS_WORKERS", raising=False)
    else:
        monkeypatch.setenv("PLACE_ANALYSIS_WORKERS", raw)
    assert jobs.worker_count() == expected


def test_default_pool_size_leaves_room_for_analysis_workers(monkeypatch):
    monkeypatch.setenv("PLACE_ANALYSIS_WORKERS", "3")
    assert db._default_pool_max_size() == 8
    assert db._default_pool_max_size() >= jobs.worker_count() + 1
    monkeypatch.setenv("PLACE_ANALYSIS_WORKERS", "12")
    assert db._default_pool_max_size() == 16


def test_multiple_workers_process_jobs_concurrently(client, monkeypatch):
    """워커 3개가 대기 작업 3개를 동시에 점유·처리한다(배리어로 동시성 확인)."""
    barrier = threading.Barrier(3, timeout=10)
    seen: list[str] = []
    lock = threading.Lock()

    def fake_extract(*, url=None, text=None, before_ai=None, **kwargs):
        with lock:
            seen.append(text or "")
        barrier.wait()
        return {"draft": dict(SAMPLE_DRAFT), "signals": {"non_place_guard": False}, "needs_review": []}

    monkeypatch.setattr(jobs.extractor, "extract_place", fake_extract)
    monkeypatch.setattr(jobs, "_IDLE_POLL_SECONDS", 0.05)
    monkeypatch.setattr(jobs, "_LAST_RECOVERY_AT", time.monotonic())
    monkeypatch.setenv("PINMAP_ANALYSIS_WORKER_ENABLED", "true")
    monkeypatch.setenv("PLACE_ANALYSIS_WORKERS", "3")

    jobs.start_worker()
    try:
        assert len(jobs._WORKERS) == 3
        ids = [_create_job(client) for _ in range(3)]
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            statuses = [_job_row(job_id)["status"] for job_id in ids]
            if all(status == "succeeded" for status in statuses):
                break
            time.sleep(0.05)
        statuses = [_job_row(job_id)["status"] for job_id in ids]
        assert statuses == ["succeeded", "succeeded", "succeeded"], statuses
        assert len(seen) == 3
    finally:
        jobs.stop_worker()
        for thread in list(jobs._WORKERS):
            thread.join(timeout=5)
            assert not thread.is_alive()


# --------------------------------------------------------------------------- #
# 2. 외부 호출 중 DB 연결 미점유
# --------------------------------------------------------------------------- #
def test_without_request_connection_releases_and_reacquires(client):
    with db.request_scope() as scope:
        with db.get_conn() as conn:
            assert conn.execute("SELECT 1 AS ok").fetchone()["ok"] == 1
        old = scope._conn
        assert old is not None

        with db.without_request_connection():
            assert scope._conn is None  # 블록에 들어가며 풀에 돌려줬다
            assert db.release_request_connection() is False  # 돌려줄 연결이 없다

        # 블록 뒤 DB를 쓰면 새 연결을 빌려 요청 스코프에 다시 담는다.
        fresh = db.get_conn()
        assert fresh is not old
        assert scope._conn is fresh
        assert fresh.execute("SELECT 1 AS ok").fetchone()["ok"] == 1
    assert scope._conn is None


def test_without_request_connection_also_releases_after_block(client):
    """블록 안에서 DB를 썼어도(한도 차감 등) 블록을 나가며 다시 돌려준다."""
    with db.request_scope() as scope:
        with db.get_conn() as conn:
            conn.execute("SELECT 1").fetchone()
        assert scope._conn is not None

        with db.without_request_connection():
            assert scope._conn is None
            db.get_conn().execute("SELECT 1 AS ok").fetchone()  # 블록 안 DB 사용
            assert scope._conn is not None

        assert scope._conn is None


def test_extract_endpoint_does_not_hold_db_connection_during_ai_call(client, login, monkeypatch):
    token = login()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    observed: list[tuple[str, bool]] = []

    def fake_extract(*, url=None, text=None, before_ai=None, **kwargs):
        scope = db._REQUEST_SCOPE.get()
        observed.append(("start", scope is not None and scope._conn is not None))
        if before_ai is not None:
            before_ai()  # AI 한도 차감(DB 쓰기)이 실제로 연결을 잡았다가 돌려줘야 한다
            observed.append(("after_gate", scope is not None and scope._conn is not None))
        observed.append(("during", scope is not None and scope._conn is not None))
        return {"draft": dict(SAMPLE_DRAFT), "signals": {"non_place_guard": False}, "needs_review": []}

    from app import main as main_module

    monkeypatch.setattr(main_module.extractor, "extract_place", fake_extract)
    response = client.post("/api/places/extract", json={"text": "📍테스트 카페\n서울 성동구 성수이로 78"}, headers=headers)
    assert response.status_code == 200, response.text
    assert observed == [("start", False), ("after_gate", False), ("during", False)]


def test_venue_lookup_releases_db_connection_during_naver_call(client, monkeypatch):
    from app import main as main_module

    place = {
        "id": "pl_conn_test", "name": "테스트 카페", "region": "성수동",
        "address": "서울 성동구 성수이로 78", "lat": 37.5446, "lng": 127.0559, "category": "카페",
    }
    observed: list[bool] = []

    monkeypatch.setattr(main_module.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(main_module.naver_place, "blocked", lambda: False)
    monkeypatch.setattr(main_module.naver_place, "can_lookup", lambda _place: True)
    monkeypatch.setattr(main_module.naver_place, "known_place_id", lambda _place: None)
    monkeypatch.setattr(main_module.naver_place, "last_reason", lambda: "not_found")
    monkeypatch.setattr(main_module.db, "venue_cache_get_many", lambda spec: {})
    monkeypatch.setattr(main_module.db, "venue_cache_cooling_down", lambda key: False)
    monkeypatch.setattr(main_module.db, "venue_cache_fail", lambda *args, **kwargs: None)

    def fake_resolve(lookup):
        scope = db._REQUEST_SCOPE.get()
        observed.append(scope is not None and scope._conn is not None)
        return None

    monkeypatch.setattr(main_module.naver_place, "resolve", fake_resolve)

    with db.request_scope() as scope:
        with db.get_conn() as conn:
            conn.execute("SELECT 1").fetchone()
        assert scope._conn is not None
        assert main_module._naver_venue(place) is None
        assert observed == [False]


def test_http_retry_releases_request_connection_before_sending(client, monkeypatch):
    import httpx

    observed: list[bool] = []

    def fake_get(url, **kwargs):
        scope = db._REQUEST_SCOPE.get()
        observed.append(scope is not None and scope._conn is not None)
        return SimpleNamespace(status_code=200)

    monkeypatch.setattr(httpx, "get", fake_get)
    with db.request_scope() as scope:
        with db.get_conn() as conn:
            conn.execute("SELECT 1").fetchone()
        assert scope._conn is not None
        response = http_retry.get_with_retry("https://example.com/test")
        assert response.status_code == 200
        assert observed == [False]
        # 호출이 끝나면 요청 스코프는 비어 있다(다음 get_conn 이 새로 빌린다).
        assert scope._conn is None


# --------------------------------------------------------------------------- #
# 3. 다중 인스턴스 복구 (stale lease 만료만)
# --------------------------------------------------------------------------- #
def test_recover_running_leaves_other_instance_live_job_alone(client):
    live = _create_job(client)
    _set_job(live, status="running", attempts=1, worker_id="other-instance", lease_expires_at=_stamp(120), updated_at=_stamp(-5))
    fresh_legacy = _create_job(client)
    _set_job(fresh_legacy, status="running", attempts=1, worker_id=None, lease_expires_at=None, updated_at=_stamp(-5))
    expired = _create_job(client)
    _set_job(expired, status="running", attempts=1, worker_id="dead-instance", lease_expires_at=_stamp(-1), updated_at=_stamp(-5))
    legacy_stale = _create_job(client)
    _set_job(legacy_stale, status="running", attempts=1, worker_id=None, lease_expires_at=None, updated_at=_stamp(-3600))

    recovered = jobs.recover_running()
    assert recovered == {"requeued": 2, "failed": 0}
    assert _job_row(live)["status"] == "running"
    assert _job_row(live)["worker_id"] == "other-instance"
    assert _job_row(fresh_legacy)["status"] == "running"
    assert _job_row(expired)["status"] == "queued"
    assert _job_row(expired)["worker_id"] is None
    assert _job_row(expired)["lease_expires_at"] is None
    assert _job_row(legacy_stale)["status"] == "queued"


def test_heartbeat_extends_lease_for_active_jobs_only(client):
    mine = _create_job(client)
    other = _create_job(client)
    _set_job(mine, status="running", attempts=1, worker_id=jobs.WORKER_ID, lease_expires_at=_stamp(-10), updated_at=_stamp(-120))
    _set_job(other, status="running", attempts=1, worker_id="other-instance", lease_expires_at=_stamp(-10), updated_at=_stamp(-120))

    with jobs._ACTIVE_LOCK:
        jobs._ACTIVE_JOBS.add(mine)
    try:
        assert jobs._refresh_leases() == 1
    finally:
        with jobs._ACTIVE_LOCK:
            jobs._ACTIVE_JOBS.discard(mine)

    row = _job_row(mine)
    assert row["status"] == "running"
    assert row["lease_expires_at"] > _stamp(0)
    assert row["updated_at"] >= _stamp(-5)
    untouched = _job_row(other)
    assert untouched["lease_expires_at"] < _stamp(0)  # 남의 작업은 건드리지 않는다


def test_live_lease_wins_over_shorter_legacy_cutoff(client):
    live = _create_job(client)
    _set_job(live, status="running", attempts=1, worker_id="other-instance",
             lease_expires_at=_stamp(240), updated_at=_stamp(-60))
    assert jobs.recover_stale_running(stale_seconds=30) == {"requeued": 0, "failed": 0}
    assert _job_row(live)["status"] == "running"
    assert _job_row(live)["worker_id"] == "other-instance"
