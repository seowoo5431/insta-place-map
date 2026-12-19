"""오래 멈춘 분석 작업 복구(묶음 2-2)와 주기적 보관 기한 정리(묶음 2-3) 테스트."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

import pytest

from app import db
from app.db import KST
from app.services import place_analysis_jobs as jobs

SAMPLE_TEXT = "📍테스트 카페\n서울 성동구 성수이로 78\n아메리카노 5,500원"
SAMPLE_URL = "https://www.instagram.com/p/Recover123/"


@pytest.fixture()
def account(client, login):
    data = login()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]["id"]


def _create(client, headers, text=None, url=None, key=None):
    unique = uuid.uuid4().hex[:6]
    text = text or f"📍테스트 카페 {unique}\n서울 성동구 성수이로 78\n아메리카노 5,500원"
    response = client.post(
        "/api/place-analysis-jobs",
        json={"text": text, "url": url, "idempotency_key": key or uuid.uuid4().hex},
        headers=headers,
    )
    assert response.status_code == 202, response.text
    return response.json()["job"]["id"]


def _backdate(job_id: str, *, seconds: int | None = None, days: int | None = None, **fields) -> None:
    stamp = datetime.now(KST) - timedelta(seconds=seconds or 0, days=days or 0)
    assignments = {"updated_at": stamp.isoformat(timespec="seconds"), **fields}
    sql = "UPDATE place_analysis_jobs SET " + ", ".join(f"{key}=?" for key in assignments) + " WHERE id=?"
    with db.get_conn() as conn:
        conn.execute(sql, (*assignments.values(), job_id))
        conn.commit()


def _job(client, headers, job_id):
    response = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["job"]


def _fake_search(item: dict):
    def search(query, limit=5, **_):
        return {"provider": "kakao", "items": [item]}

    return search


MATCHED = {
    "name": "테스트 카페", "road_address": "서울 성동구 성수이로 78",
    "address": "서울 성동구 성수동2가 272-1", "lat": 37.5446, "lng": 127.0559,
    "precision": "exact", "place_url": "https://place.map.kakao.com/777",
    "verified_for_auto_save": True,
}


# --------------------------------------------------------------------------- #
# 2. 오래 멈춘 running 작업 복구
# --------------------------------------------------------------------------- #
def test_stale_running_job_is_requeued_without_restart(client, account, monkeypatch):
    headers, _owner = account
    job_id = _create(client, headers)
    _backdate(job_id, seconds=3600, status="running", attempts=1)

    monkeypatch.setattr(jobs.geocode, "search_places", _fake_search(MATCHED))

    recovered = jobs.recover_stale_running(stale_seconds=900)
    assert recovered == {"requeued": 1, "failed": 0}
    assert _job(client, headers, job_id)["status"] == "queued"

    # 서버를 다시 띄우지 않고 같은 워커 루프의 다음 처리로 끝난다.
    assert jobs.run_one() is True
    finished = _job(client, headers, job_id)
    assert finished["status"] == "succeeded"
    assert finished["error"] is None

    places = [place for place in db.list_places(limit=200, owner_id=_owner) if place.get("source_url") == SAMPLE_URL]
    assert len(places) <= 1


def test_recovery_leaves_fresh_and_current_jobs_alone(client, account):
    headers, _owner = account
    fresh = _create(client, headers)
    _backdate(fresh, seconds=5, status="running", attempts=1)
    current = _create(client, headers)
    _backdate(current, seconds=3600, status="running", attempts=1)

    recovered = jobs.recover_stale_running(stale_seconds=900, current_job=current)
    assert recovered == {"requeued": 0, "failed": 0}
    assert _job(client, headers, fresh)["status"] == "running"
    assert _job(client, headers, current)["status"] == "running"


def test_job_that_keeps_failing_stops_and_user_can_retry(client, account):
    headers, _owner = account
    job_id = _create(client, headers)
    _backdate(job_id, seconds=3600, status="running", attempts=jobs.MAX_ANALYSIS_ATTEMPTS)

    recovered = jobs.recover_stale_running(stale_seconds=900)
    assert recovered == {"requeued": 0, "failed": 1}
    failed = _job(client, headers, job_id)
    assert failed["status"] == "failed"
    assert failed["error"]["code"] == "analysis_timeout"

    retried = client.post(f"/api/place-analysis-jobs/{job_id}/retry", json={}, headers=headers)
    assert retried.status_code in (200, 202), retried.text
    assert _job(client, headers, job_id)["status"] == "queued"


def test_transient_db_failure_recovers_without_restart_and_keeps_one_pin(client, account, monkeypatch):
    """분석은 끝났지만 결과·실패 상태를 쓰는 연결이 끊긴 뒤에도 재시작 없이 복구된다."""
    headers, owner = account
    job_id = _create(client, headers, url=SAMPLE_URL)
    monkeypatch.setattr(jobs.geocode, "search_places", _fake_search(MATCHED))
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: MATCHED)

    real_get_conn = jobs.db.get_conn
    calls = {"n": 0}

    def flaky():
        calls["n"] += 1
        # 1번: 작업 점유, 2번: 결과 저장, 3번: 실패 상태 저장 — 뒤의 두 연결이 끊긴다.
        if calls["n"] in (2, 3):
            raise RuntimeError("connection lost")
        return real_get_conn()

    monkeypatch.setattr(jobs.db, "get_conn", flaky)
    with pytest.raises(RuntimeError):
        jobs._run_job(job_id)
    assert _job(client, headers, job_id)["status"] == "running"

    # 연결이 돌아왔고 잠시 뒤 워커가 오래 멈춘 작업을 살린다(서버 재시작 없음).
    monkeypatch.setattr(jobs.db, "get_conn", real_get_conn)
    _backdate(job_id, seconds=120, attempts=1)
    # 작업 시각이 오래되어도 유효한 점유는 보존한다. 만료 뒤에만 다시 시작한다.
    assert jobs.recover_stale_running(stale_seconds=60) == {"requeued": 0, "failed": 0}
    with db.get_conn() as conn:
        conn.execute("UPDATE place_analysis_jobs SET lease_expires_at=updated_at WHERE id=?", (job_id,))
        conn.commit()
    assert jobs.recover_stale_running(stale_seconds=60) == {"requeued": 1, "failed": 0}
    assert jobs.run_one() is True

    assert _job(client, headers, job_id)["status"] == "succeeded"
    pins = [p for p in db.list_places(limit=200, owner_id=owner) if p.get("source_url") == SAMPLE_URL]
    assert len(pins) == 1


def test_recovery_does_not_duplicate_the_saved_pin(client, account, monkeypatch):
    """상태를 못 써서 같은 작업이 다시 돌아도 자동 저장 핀은 하나만 남는다."""
    headers, owner = account
    job_id = _create(client, headers, url=SAMPLE_URL)
    monkeypatch.setattr(jobs.geocode, "search_places", _fake_search(MATCHED))
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: MATCHED)

    _backdate(job_id, seconds=3600, status="running", attempts=1)
    jobs.recover_stale_running(stale_seconds=900)
    assert jobs.run_one() is True
    first = [p for p in db.list_places(limit=200, owner_id=owner) if p.get("source_url") == SAMPLE_URL]
    assert len(first) == 1

    # 상태 기록이 유실된 중복 시도처럼 같은 작업을 다시 돌려도 핀은 늘지 않는다.
    _backdate(job_id, seconds=3600, status="running", attempts=2)
    jobs.recover_stale_running(stale_seconds=900)
    assert jobs.run_one() is True
    second = [p for p in db.list_places(limit=200, owner_id=owner) if p.get("source_url") == SAMPLE_URL]
    assert len(second) == 1


# --------------------------------------------------------------------------- #
# 3. 주기적 보관 기한 정리
# --------------------------------------------------------------------------- #
def _age_job(job_id: str, days: int = 8, **fields) -> None:
    stamp = (datetime.now(KST) - timedelta(days=days)).isoformat(timespec="seconds")
    assignments = {"created_at": stamp, "updated_at": stamp, **fields}
    sql = "UPDATE place_analysis_jobs SET " + ", ".join(f"{key}=?" for key in assignments) + " WHERE id=?"
    with db.get_conn() as conn:
        conn.execute(sql, (*assignments.values(), job_id))
        conn.commit()


def test_cleanup_removes_old_records_and_keeps_active_jobs_and_pins(client, account):
    headers, owner = account
    old_done = _create(client, headers, key="old-done")
    old_queued = _create(client, headers, key="old-queued")
    old_running = _create(client, headers, key="old-running")
    recent = _create(client, headers, key="recent")
    saved = client.post("/api/places", json={"name": "저장한 핀", "category": "카페"}, headers=headers)
    assert saved.status_code == 201, saved.text
    place_id = saved.json()["id"]

    _age_job(old_done, status="succeeded")
    _age_job(old_queued, status="queued")
    _age_job(old_running, status="running")

    from app.main import run_analysis_cleanup_once

    assert run_analysis_cleanup_once() >= 1

    remaining = {job["id"] for job in client.get("/api/place-analysis-jobs", headers=headers).json()["items"]}
    assert old_done not in remaining
    assert old_queued in remaining
    assert old_running in remaining
    assert recent in remaining

    assert db.get_place(place_id, owner_id=owner) is not None


def test_cleanup_failure_logs_no_personal_data_and_retries(client, account, monkeypatch, caplog):
    headers, _owner = account
    old_done = _create(client, headers, key="secret-job", text="📍비밀 카페\n서울 성동구 성수이로 78")
    _age_job(old_done, status="succeeded")

    from app import main as main_module

    original = db.purge_stale_analysis_jobs

    def broken(_days=7):
        raise RuntimeError("database error at https://www.instagram.com/p/SECRET123/ caption=비밀카페")

    monkeypatch.setattr(db, "purge_stale_analysis_jobs", broken)
    with caplog.at_level("WARNING"):
        assert main_module._analysis_cleanup_tick() is None
    assert "SECRET123" not in caplog.text
    assert "비밀 카페" not in caplog.text

    # 다음 주기에는 다시 시도해 성공한다.
    monkeypatch.setattr(db, "purge_stale_analysis_jobs", original)
    assert main_module._analysis_cleanup_tick() is not None
    remaining = {job["id"] for job in client.get("/api/place-analysis-jobs", headers=headers).json()["items"]}
    assert old_done not in remaining
