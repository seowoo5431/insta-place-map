"""오래된 분석 기록 정리는 요청 처리(이벤트 루프)를 붙잡지 않는다.

`db.purge_stale_analysis_jobs()`는 동기 함수라 이벤트 루프에서 그대로 부르면 정리가
끝날 때까지 지도·추출·health 요청이 모두 멈춘다. 정리는 작업 스레드에서 돌고,
정리 중에도 요청이 즉시 응답하는지·진행 중 분석과 저장된 핀이 남는지 확인한다.
"""

from __future__ import annotations

import threading
import time
import uuid
from datetime import datetime, timedelta

from app import db
from app.db import KST


def _auth(data: dict) -> dict[str, str]:
    return {"Authorization": f"Bearer {data['access_token']}"}


def _create_job(client, headers, key: str | None = None) -> str:
    unique = uuid.uuid4().hex[:6]
    response = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={
            "text": f"📍정리 테스트 카페 {unique}\n서울 성동구 성수이로 78\n아메리카노 5,500원",
            "idempotency_key": key or uuid.uuid4().hex,
        },
    )
    assert response.status_code == 202, response.text
    return response.json()["job"]["id"]


def _age_job(job_id: str, days: int = 8, **fields) -> None:
    stamp = (datetime.now(KST) - timedelta(days=days)).isoformat(timespec="seconds")
    assignments = {"created_at": stamp, "updated_at": stamp, **fields}
    sql = "UPDATE place_analysis_jobs SET " + ", ".join(f"{key}=?" for key in assignments) + " WHERE id=?"
    with db.get_conn() as conn:
        conn.execute(sql, (*assignments.values(), job_id))
        conn.commit()


def test_slow_cleanup_does_not_block_other_requests(client, login, monkeypatch):
    """정리를 일부러 느리게 해도 다른 요청은 멈추지 않고 즉시 응답한다."""
    from app import main as main_module

    headers = _auth(login())
    live_job = _create_job(client, headers)
    old_done = _create_job(client, headers)
    _age_job(old_done, status="succeeded")
    saved = client.post("/api/places", headers=headers, json={"name": "정리 중에도 남는 핀", "category": "카페"})
    assert saved.status_code == 201, saved.text
    place_id = saved.json()["id"]

    started = threading.Event()
    release = threading.Event()
    ran = threading.Event()

    def slow_cleanup() -> int:
        started.set()
        release.wait(15)  # 정리가 느린 상황(DB 를 오래 집는 동기 작업)
        ran.set()
        return 0

    monkeypatch.setattr(main_module, "run_analysis_cleanup_once", slow_cleanup)
    # 주기 작업은 쉬었다가 정리하므로, 이 테스트에서는 다음 회차를 50ms 뒤로 당긴다.
    monkeypatch.setattr(main_module, "ANALYSIS_CLEANUP_INTERVAL_SECONDS", 0.05)

    # lifespan 이 띄우는 것과 같은 주기 작업을 한 번 띄운다.
    task = client.portal.start_task_soon(main_module._analysis_cleanup_loop)
    try:
        assert started.wait(5), "정리가 시작되지 않았다(첫 회차가 곧바로 돌아야 한다)"

        # 이벤트 루프가 막혔다면 아래 요청은 정리가 끝날 때까지 돌아오지 않는다.
        for path in ("/api/health", "/api/places"):
            before = time.monotonic()
            response = client.get(path, headers=headers if path == "/api/places" else None)
            elapsed = time.monotonic() - before
            assert response.status_code == 200, (path, response.text)
            assert elapsed < 1.0, f"정리 중 {path} 응답이 {elapsed:.2f}s 걸렸다(이벤트 루프가 막힘)"
    finally:
        release.set()

    # 정리 결과는 그대로 남는다: 진행 중 분석과 사용자가 저장한 핀은 지워지지 않는다.
    assert ran.wait(5)
    task.cancel()  # 다음 회차는 테스트가 기다리지 않는다
    jobs = {job["id"] for job in client.get("/api/place-analysis-jobs", headers=headers).json()["items"]}
    assert live_job in jobs
    assert old_done in jobs  # 느린 정리는 아무것도 지우지 않았다(검증은 아래 테스트가 한다)
    assert client.get(f"/api/places/{place_id}", headers=headers).status_code == 200


def test_offloaded_cleanup_runs_the_real_purge_off_the_loop(client, login):
    """스레드로 넘긴 정리가 실제로 기한 지난 기록만 지우고 핀·진행 중 분석은 남긴다."""
    from app import main as main_module

    headers = _auth(login())
    live_job = _create_job(client, headers)
    live_running = _create_job(client, headers)
    _age_job(live_running, status="running")
    old_done = _create_job(client, headers)
    _age_job(old_done, status="succeeded")
    recent = _create_job(client, headers)
    saved = client.post("/api/places", headers=headers, json={"name": "기한 지나도 남는 핀", "category": "카페"})
    assert saved.status_code == 201, saved.text
    place_id = saved.json()["id"]

    deleted = client.portal.call(main_module._analysis_cleanup_once_offloaded)
    assert deleted is not None and deleted >= 1

    jobs = {job["id"] for job in client.get("/api/place-analysis-jobs", headers=headers).json()["items"]}
    assert old_done not in jobs
    assert {live_job, live_running, recent} <= jobs
    assert client.get(f"/api/places/{place_id}", headers=headers).status_code == 200
