from __future__ import annotations

from app.services import place_analysis_jobs as jobs

SAMPLE_TEXT = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""


def test_location_verification_distinguishes_building_numbers(monkeypatch):
    match = {"road_address": "예시로 10", "address": "예시동 95", "lat": 37.54, "lng": 127.05,
             "place_url": "https://map.naver.com/p/entry/place/1234", "verified_for_auto_save": True}
    monkeypatch.setattr(jobs.ai_extractor, "match_place", lambda *_, **__: match)
    wrong = {"draft": {"name": "예시 카페", "address": "예시로 1"}}
    jobs._verify_link_location(wrong)
    assert wrong["signals"]["location_review_reason"] == "address_conflict"
    correct = {"draft": {"name": "예시 카페", "address": "예시동95"}}
    jobs._verify_link_location(correct)
    assert correct["signals"]["auto_save_match"] is True


def test_shared_address_disambiguates_branches(monkeypatch):
    def search(query, *, limit):
        assert query == "예시 카페 서울 예시구 예시로 10"
        return {"items": [
            {"name": "예시 카페", "road_address": "서울 예시구 예시로 1", "lat": 37.54, "lng": 127.05,
             "place_url": "https://place.map.kakao.com/1", "precision": "exact"},
            {"name": "예시 카페", "road_address": "서울 예시구 예시로 10", "lat": 37.55, "lng": 127.06,
             "place_url": "https://place.map.kakao.com/2", "precision": "exact"},
        ]}

    monkeypatch.setattr(jobs.geocode, "search_places", search)
    result = {"draft": {"name": "예시 카페", "region": "예시구", "address": "서울 예시구 예시로 10"}}
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    assert result["draft"]["provider_place_id"] == "kakao:2"


def _create(client, text=SAMPLE_TEXT, key="key-1", headers=None):
    return client.post("/api/place-analysis-jobs", json={"text": text, "idempotency_key": key}, headers=headers or {})


def test_analysis_job_dedupes_normalized_input_and_never_saves(client):
    first = _create(client)
    assert first.status_code == 202
    body = first.json()
    assert body["duplicate"] is False
    assert body["job"]["status"] == "queued"
    assert body["job"]["result"] is None
    assert body["job"]["saved_place_id"] is None

    duplicate = _create(client, text=f"  {SAMPLE_TEXT}  ", key="another-key")
    assert duplicate.status_code == 200
    assert duplicate.json()["duplicate"] is True
    assert duplicate.json()["job"]["id"] == body["job"]["id"]


def test_analysis_job_process_retry_cancel_and_explicit_save(client, monkeypatch):
    created = _create(client).json()["job"]
    monkeypatch.setattr(jobs, "run_one", lambda: jobs._run_job(created["id"]))
    assert jobs.run_one() is True
    succeeded = client.get(f"/api/place-analysis-jobs/{created['id']}").json()["job"]
    assert succeeded["status"] == "succeeded"
    assert succeeded["result"]["saved"] is None

    saved = client.post(f"/api/place-analysis-jobs/{created['id']}/save", json={"name": "어니언 성수", "category": "카페"})
    assert saved.status_code == 200
    assert saved.json()["created"] is True
    again = client.post(f"/api/place-analysis-jobs/{created['id']}/save", json={"name": "다른 이름", "category": "카페"})
    assert again.status_code == 200
    assert again.json()["created"] is False
    assert again.json()["place"]["id"] == saved.json()["place"]["id"]

    retried = client.post(f"/api/place-analysis-jobs/{created['id']}/retry", json={})
    assert retried.status_code == 200
    assert retried.json()["job"]["status"] == "succeeded"

    pending = _create(client, text="📍연남동 테스트 카페", key="key-cancel").json()["job"]
    canceled = client.post(f"/api/place-analysis-jobs/{pending['id']}/cancel")
    assert canceled.status_code == 200
    assert canceled.json()["job"]["status"] == "canceled"


def test_analysis_jobs_are_owner_scoped(client, login):
    one = login(sub="analysis-owner-one")
    two = login(sub="analysis-owner-two")
    headers_one = {"Authorization": f"Bearer {one['access_token']}"}
    headers_two = {"Authorization": f"Bearer {two['access_token']}"}
    job = _create(client, key="owner-key", headers=headers_one).json()["job"]
    assert client.get("/api/place-analysis-jobs", headers=headers_two).json()["total"] == 0
    assert client.get(f"/api/place-analysis-jobs/{job['id']}", headers=headers_two).status_code == 404



def test_canceled_job_allows_explicit_manual_save_and_undo_resave(client):
    """A user-selected valid PlaceCreate remains an explicit save, even when analysis did not finish."""
    job = _create(client, key="manual-after-cancel").json()["job"]
    canceled = client.post(f"/api/place-analysis-jobs/{job['id']}/cancel")
    assert canceled.status_code == 200
    assert canceled.json()["job"]["status"] == "canceled"

    payload = {"name": "직접 찾은 장소", "address": "서울 성동구 성수동", "category": "카페"}
    first = client.post(f"/api/place-analysis-jobs/{job['id']}/save", json=payload)
    assert first.status_code == 200
    assert first.json()["created"] is True
    place_id = first.json()["place"]["id"]

    repeated = client.post(f"/api/place-analysis-jobs/{job['id']}/save", json=payload)
    assert repeated.status_code == 200
    assert repeated.json()["created"] is False
    assert repeated.json()["place"]["id"] == place_id

    assert client.delete(f"/api/places/{place_id}").status_code == 200
    resaved = client.post(f"/api/place-analysis-jobs/{job['id']}/save", json=payload)
    assert resaved.status_code == 200
    assert resaved.json()["created"] is True
    assert resaved.json()["place"]["id"] != place_id



def test_cancel_during_failing_extraction_remains_canceled(client, monkeypatch):
    job = _create(client, key="cancel-during-extractor-failure").json()["job"]

    def fail_after_cancel(*, url, text, **options):
        assert jobs.cancel(job["id"], None)["status"] == "canceled"
        raise RuntimeError("simulated extractor failure")

    monkeypatch.setattr(jobs.extractor, "extract_place", fail_after_cancel)
    assert jobs._run_job(job["id"]) is True
    current = client.get(f"/api/place-analysis-jobs/{job['id']}").json()["job"]
    assert current["status"] == "canceled"
    assert current["error"] is None
