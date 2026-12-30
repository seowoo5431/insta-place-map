"""Offline only. Run explicitly with pytest -s tests/probe_capacity.py.

This is a burst model, not a server benchmark. The five-slot semaphore is
synthetic. It excludes thread scheduling, HTTP, replicas and Postgres.
Job timing uses temporary SQLite, a mock extractor and empty provider results.
"""
import asyncio
import json
import time
from collections import Counter

from app import db
from app.services import geocode
from app.services import place_analysis_jobs as jobs


def test_pool_model(client):
    from app.main import _db_busy_handler

    async def burst(count):
        pool = asyncio.Semaphore(5)
        waits = []

        async def request():
            start = time.perf_counter()
            try:
                await asyncio.wait_for(pool.acquire(), timeout=5)
            except TimeoutError:
                response = await _db_busy_handler(None, db.DatabaseBusy())
                assert response.headers["Retry-After"] == "2"
                assert json.loads(response.body)["error"]["code"] == "db_busy"
                return response.status_code
            try:
                waits.append(time.perf_counter() - start)
                await asyncio.sleep(0.1)
                return 200
            finally:
                pool.release()

        statuses = Counter(await asyncio.gather(*(request() for _ in range(count))))
        assert sum(statuses.values()) == count and set(statuses) <= {200, 503}
        print("synthetic_pool", count, dict(statuses), "admitted_wait_p95_s",
              round(sorted(waits)[int(0.95 * (len(waits) - 1))], 3))

    for count in (100, 500, 1000):
        asyncio.run(burst(count))


def test_queue_probe(client, monkeypatch):
    calls = Counter()
    provider = geocode.KakaoLocalProvider("offline-placeholder")
    starts = []

    def fake_get(url, **kwargs):
        calls[{geocode.KAKAO_KEYWORD_URL: "keyword", geocode.KAKAO_ADDRESS_URL: "address"}[url]] += 1
        return {"documents": []}

    def fake_extract(**kwargs):
        starts.append(time.perf_counter())
        time.sleep(0.1)
        provider.search("모형카페")
        return {"draft": {"name": "모형카페"}, "signals": {"non_place_guard": True}}

    monkeypatch.setattr(geocode, "_http_get_json", fake_get)
    monkeypatch.setattr(jobs.extractor, "extract_place", fake_extract)
    for i in range(10):
        jobs.create(None, None, f"모형카페 테스트 {i}", f"test-{i}", manual_save=True)
    start = time.perf_counter()
    for _ in range(10):
        assert jobs.run_one()
    elapsed = time.perf_counter() - start
    assert not jobs.run_one()
    with db.get_conn() as conn:
        completed = conn.execute(
            "SELECT COUNT(*) AS n FROM place_analysis_jobs WHERE status='succeeded' AND saved_place_id IS NULL"
        ).fetchone()["n"]
    assert completed == len(starts) == 10
    assert calls == {"keyword": 10, "address": 10}
    print("mock_queue", completed, "last_start_s", round(starts[-1] - start, 3),
          "total_s", round(elapsed, 3), "mock_calls", dict(calls))
