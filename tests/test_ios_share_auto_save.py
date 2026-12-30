"""아이폰 공유는 확실한 장소를 공유 직후 서버가 바로 저장한다(2026-12-19).

- 확실한 장소(엄격한 자동 저장 게이트 통과): 공유 시트가 접수하고 분석이 끝나면
  핀이 곧바로 생기고(고른 폴더가 있으면 그 폴더에 담는다), 서버 푸시는
  '{장소명} 장소가 확인되어 저장되었습니다'로 가서 누르면 해당 장소로 이동한다.
- 불확실한 결과(캡션 필요·후보 여럿·여러 곳·비정확 좌표 등): 저장하지 않고
  확인 필요(needs_review)로 남긴다. 이 상태에는 알림을 보내지 않으며(2026-12-30),
  분석 결과와 결과함 기록은 그대로 남아 앱에서 확인 화면으로 볼 수 있다.
- 이미 내 지도에 있는 가게(중복)나 이미 저장한 링크를 다시 공유하면 새 핀 없이
  '이미 담은 장소예요' + `pinmap://analysis/<job>?check=1`(확인 화면)로 안내한다.
- 앱 안에서 직접 누르는 수동 저장(`manual_save=True`)은 예전처럼 저장 버튼을 기다린다.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

LINK = "https://www.instagram.com/p/Cp3anutAutoSave/"
OTHER_LINK = "https://www.instagram.com/p/Cp3anutAutoSave2/"
DRAFT = {
    "name": "성심당 본점",
    "address": "대전 중구 대종로480번길 15",
    "region": "대전 중구",
    "category": "카페",
    "lat": 36.327, "lng": 127.427,
    "coord_accuracy": "exact",
    "provider_place_id": "naver:1234",
}


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _extension_headers(client, login, *, push_token: str | None = None) -> dict[str, str]:
    session = login()
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration",
        headers=_auth(session["access_token"]),
        json={"push_token": push_token},
    ).json()["credential"]
    return {"Authorization": f"Bearer {credential}"}


def _confident_extract(monkeypatch, **overrides):
    """지도에서 확실히 확인된 장소(자동 저장 조건을 모두 갖춘 결과)를 돌려주는 추출기."""
    from app.services import place_analysis_jobs

    def extract(*, url, text, **options):
        return {
            "draft": {**DRAFT, "source_url": url, **overrides.pop("draft", {})},
            "signals": {"auto_save_match": True, "multiple_addresses": False, **overrides.pop("signals", {})},
            "candidates": overrides.pop("candidates", []),
            "seek_text": overrides.pop("seek_text", False),
            **overrides,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)


def _places(client, headers) -> dict:
    return client.get("/api/places", headers=headers).json()


def _capture_pushes(monkeypatch) -> list[dict]:
    from app.services import analysis_push

    sent: list[dict] = []

    def fake_post(url, **kwargs):
        sent.append(kwargs.get("json") or {})
        return SimpleNamespace(status_code=200)

    monkeypatch.setattr(analysis_push, "post_with_retry", fake_post)
    return sent


def _deliver_push(monkeypatch) -> dict:
    from app.services import analysis_push

    sent = _capture_pushes(monkeypatch)
    assert analysis_push.deliver_one() is True
    assert len(sent) == 1
    return sent[0]


def test_ios_share_auto_saves_a_confident_place_into_the_chosen_folder(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    folder = client.post("/api/folders", headers=headers, json={"title": "대전", "color": "rose"}).json()
    _confident_extract(monkeypatch)

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "auto-1", "folder_id": folder["id"]},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]

    # 분석이 끝나면 저장 버튼 없이 바로 핀이 생긴다.
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    assert job["result"]["saved"]["name"] == "성심당 본점"
    places = _places(client, headers)
    assert places["total"] == 1
    assert places["items"][0]["id"] == job["saved_place_id"]
    assert client.get(f"/api/folders/{folder['id']}", headers=headers).json()["place_ids"] == [job["saved_place_id"]]

    # 상단 알림은 '저장 완료'이고, 누르면 그 장소로 이동하는 딥링크다.
    push = _deliver_push(monkeypatch)
    assert push["title"] == "성심당 본점 장소가 확인되어 저장되었습니다"
    assert "되돌릴" in push["body"]
    assert push["data"]["url"] == f"pinmap://analysis/{job_id}"


def test_ios_share_leaves_an_uncertain_result_for_the_confirm_screen(client, login, monkeypatch):
    from app.services import analysis_push, place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    _confident_extract(monkeypatch, needs_review=["name"], signals={"multiple_places": True, "multiple_place_count": 2})

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "uncertain-1"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]

    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert _places(client, headers)["total"] == 0

    # 2026-12-30: 확인 필요 결과에는 알림을 보내지 않는다. 결과함 기록은 그대로 남는다.
    sent = _capture_pushes(monkeypatch)
    assert analysis_push.deliver_one() is True  # 전송 없이 대기열에서 정리한다.
    assert sent == []
    listed = client.get("/api/place-analysis-jobs", headers=headers).json()["items"]
    assert [item["id"] for item in listed] == [job_id]
    assert listed[0]["saved_place_id"] is None
    assert listed[0]["result"]["draft"]["name"] == "성심당 본점"
    assert listed[0]["result"]["needs_review"][0] == "name"


def test_ios_share_duplicate_place_is_announced_for_the_confirm_screen(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    _confident_extract(monkeypatch)

    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "dup-place-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(first)
    first_job = client.get(f"/api/place-analysis-jobs/{first}", headers=headers).json()["job"]
    saved_id = first_job["saved_place_id"]
    _deliver_push(monkeypatch)  # 첫 저장 알림을 보내 둔다.

    # 다른 링크지만 같은 가게(provider_place_id) → 새 핀을 만들지 않고 중복으로 알린다.
    second = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": OTHER_LINK, "idempotency_key": "dup-place-2"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(second)
    job = client.get(f"/api/place-analysis-jobs/{second}", headers=headers).json()["job"]
    assert job["saved_place_id"] == saved_id
    assert job["result"]["auto_save"] == "existing"
    assert _places(client, headers)["total"] == 1

    push = _deliver_push(monkeypatch)
    assert push["title"] == "이미 담은 장소예요"
    assert push["data"]["url"] == f"pinmap://analysis/{second}?check=1"


def test_ios_share_same_link_again_goes_to_the_confirm_screen(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    _confident_extract(monkeypatch)

    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "same-link-1"},
    )
    job_id = first.json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    _deliver_push(monkeypatch)

    # 이미 저장한 링크를 다시 공유한다: 새 작업·새 핀 없이 확인 화면으로 안내한다.
    again = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "same-link-2"},
    )
    assert again.status_code == 200, again.text
    assert again.json()["job_id"] == job_id
    assert place_analysis_jobs.list_for_owner(session["user"]["id"])[0]["saved_place_id"]
    assert _places(client, headers)["total"] == 1

    push = _deliver_push(monkeypatch)
    assert push["title"] == "이미 담은 장소예요"
    assert push["data"]["url"] == f"pinmap://analysis/{job_id}?check=1"


def test_app_resend_of_share_queue_auto_saves_as_ios_share(client, login, monkeypatch):
    """확장이 서버에 못 보내고 앱이 대기 큐를 다시 보낼 때도(source=ios_share) 바로 저장한다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    _confident_extract(monkeypatch)

    created = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "queue-1", "source": "ios_share"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job"]["id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    assert _places(client, headers)["total"] == 1


def test_old_app_resend_with_manual_save_does_not_block_ios_share_auto_save(client, login, monkeypatch):
    """예전 앱이 대기 큐를 manual_save=true로 다시 보내도, 확장이 만든 공유 작업은 바로 저장한다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch)

    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "queue-old-1"},
    )
    assert first.status_code == 202, first.text
    job_id = first.json()["job_id"]

    resent = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "queue-old-1", "manual_save": True},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json()["duplicate"] is True
    assert resent.json()["job"]["id"] == job_id

    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"]
    assert _places(client, headers)["total"] == 1


def test_in_app_manual_save_still_waits_for_the_save_button(client, login, monkeypatch):
    """앱 안에서 직접 누르는 수동 저장(manual_save=True)과 /save 경로는 그대로다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    _confident_extract(monkeypatch)

    created = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "idempotency_key": "manual-1", "manual_save": True},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job"]["id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert _places(client, headers)["total"] == 0

    saved = client.post(
        f"/api/place-analysis-jobs/{job_id}/save",
        headers=headers,
        json={key: value for key, value in DRAFT.items() if key != "provider_place_id"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["created"] is True
    assert _places(client, headers)["total"] == 1


def test_ios_share_does_not_auto_save_a_failed_job_and_keeps_input_for_retry(client, login, monkeypatch):
    """추출이 실패해도 공유한 링크·문구는 남고, 다시 시도하면 이어서 분석해 바로 저장한다(구름이 기준 3)."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    calls = {"n": 0}

    def flaky(*, url, text, **options):
        calls["n"] += 1
        if calls["n"] == 1:
            raise ValueError("게시물을 읽지 못했어요.")
        return {
            "draft": {**DRAFT, "source_url": url},
            "signals": {"auto_save_match": True, "multiple_addresses": False},
            "candidates": [], "seek_text": False,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", flaky)
    job_id = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "text": "대전 성심당 본점", "idempotency_key": "fail-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    failed = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert failed["status"] == "failed"
    assert failed["saved_place_id"] is None
    assert failed["url"].rstrip("/") == LINK.rstrip("/") and failed["text"] == "대전 성심당 본점"  # 입력 유지
    assert _places(client, headers)["total"] == 0
    assert _deliver_push(monkeypatch)["title"] == "보내주신 장소를 찾지 못했어요"

    retried = client.post(f"/api/place-analysis-jobs/{job_id}/retry", headers=headers, json={})
    assert retried.status_code == 200, retried.text
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    assert _places(client, headers)["total"] == 1


def test_ios_share_38_style_far_misrecognition_is_not_auto_saved(client, login, monkeypatch):
    """#38형(해시태그 대표명이 다른 블록 주소와 이어지던 원거리 오인식)은 자동 저장으로 새지 않는다."""
    from app.services import extractor, place_analysis_jobs

    # #38 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님 —
    # tests/test_place_address_pairing_36_20261218.py 의 CAPTION_38_STYLE 과 같다).
    caption = (
        "부산 맛집 2곳\n\n"
        "1.달빛횟집\n\n"
        "바다가 보이는 포구의 작은 횟집\n\n"
        "📍 부산광역시 기장군 일광면 달빛리 51-1\n\n"
        "2.구름식당\n\n"
        "다대기 풀면서 속까지 확 풀리는 해운대 원탑 대구탕\n\n"
        "📍 부산광역시 해운대구 구름로8번길 78\n\n"
        "*순서는 무관합니다.\n\n"
        "#최자맛집 #구름로드"
    )

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)

    original_extract = extractor.extract_place

    def offline_extract(*, url, text, **options):
        # 테스트는 네트워크 없이 오프라인 사전만 쓰는 실제 추출기를 돌린다.
        return original_extract(text=text, allow_network=False, allow_ai=False)

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", offline_extract)
    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "text": caption, "idempotency_key": "38-style-1"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert job["result"]["signals"]["multiple_places"] is True
    assert job["result"]["signals"]["auto_save_match"] is False
    assert _places(client, headers)["total"] == 0


def test_ios_share_overseas_uncertain_result_is_not_auto_saved(client, login, monkeypatch):
    """해외 신호가 있는데 국내 좌표가 붙은 불확실 건은 자동 저장하지 않는다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch)

    job_id = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "text": "도쿄 시부야 라멘 맛집", "idempotency_key": "overseas-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert job["result"]["draft"]["lat"] is None
    assert _places(client, headers)["total"] == 0


def test_ios_share_unverified_map_match_is_not_auto_saved(client, login, monkeypatch):
    """지도에서 확정하지 못한(auto_save_match=false) 결과는 상호·좌표가 있어도 자동 저장하지 않는다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch, signals={"auto_save_match": False})

    job_id = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "unverified-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None
    assert _places(client, headers)["total"] == 0


@pytest.mark.parametrize(
    "overrides",
    [
        {"candidates": [{"name": "다른 가게"}]},
        {"seek_text": True, "draft": {"name": "이름 미확인"}},
        {"draft": {"coord_accuracy": "approx"}},
        {"signals": {"auto_save_match": True, "multiple_addresses": True}},
        {"draft": {"address_candidate": "서울 성동구 다른로 1"}},
        {"signals": {"auto_save_match": True, "non_place_guard": True}, "draft": {"lat": None, "lng": None, "coord_accuracy": None, "provider_place_id": None}},
        {"signals": {"auto_save_match": True, "multiple_places": True, "multiple_place_count": 2}},
    ],
)
def test_ios_share_never_auto_saves_uncertain_results(client, login, monkeypatch, overrides):
    """다중 후보·캡션 필요·대략 좌표·주소 여러 개·주소 후보·비장소·여러 곳은 자동 저장하지 않는다(구름이 기준 1)."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch, needs_review=[], **overrides)

    job_id = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "uncertain-param-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None, overrides
    assert "auto_save" not in (job["result"] or {})
    assert _places(client, headers)["total"] == 0


def test_ios_share_retry_with_caption_auto_saves_when_it_becomes_confident(client, login, monkeypatch):
    """불확실해 확인 화면으로 갔던 공유도 캡션을 넣어 재시도해 확실해지면 바로 저장한다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)

    def extract(*, url, text, **options):
        if text and "성심당" in text:
            return {
                "draft": {**DRAFT, "source_url": url},
                "signals": {"auto_save_match": True, "multiple_addresses": False},
                "candidates": [], "seek_text": False,
            }
        return {
            "draft": {"name": "이름 미확인", "source_url": url},
            "signals": {"auto_save_match": False}, "candidates": [], "seek_text": True,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)

    job_id = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "retry-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)
    assert client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]["saved_place_id"] is None

    retried = client.post(
        f"/api/place-analysis-jobs/{job_id}/retry",
        headers=headers,
        json={"text": "성심당 본점 대전 중구 대종로480번길 15"},
    )
    assert retried.status_code == 200, retried.text
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    assert _places(client, headers)["total"] == 1


@pytest.mark.parametrize("manual,uncertain", [(True, False), (False, True), (False, False)])
def test_share_promoted_during_extraction(client, login, monkeypatch, manual, uncertain):
    """A second share arrives after claim but before the original job commits."""
    from app.services import place_analysis_jobs as jobs

    monkeypatch.setenv("PINMAP_AUTO_SAVE_ENABLED", "0")
    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    folder = client.post("/api/folders", headers=headers, json={"title": "검증", "color": "rose"}).json()
    created = client.post(
        "/api/place-analysis-jobs", headers=headers,
        json={"url": LINK, "idempotency_key": "before-share", "manual_save": manual},
    )
    job_id = created.json()["job"]["id"]
    _confident_extract(monkeypatch, needs_review=["region"] if uncertain else [])
    original = jobs.extractor.extract_place
    deliveries = []

    def during_extract(**kwargs):
        response = client.post(
            "/api/place-analysis-jobs/ios-share", headers=extension,
            json={"url": LINK, "idempotency_key": "during-share", "folder_id": folder["id"]},
        )
        deliveries.append(response.json()["job_id"])
        return original(**kwargs)

    monkeypatch.setattr(jobs.extractor, "extract_place", during_extract)
    assert jobs._run_job(job_id)
    assert deliveries == [job_id]
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert _places(client, headers)["total"] == (0 if uncertain else 1)
    expected = [] if uncertain else [job["saved_place_id"]]
    assert client.get(f"/api/folders/{folder['id']}", headers=headers).json()["place_ids"] == expected


@pytest.mark.parametrize("app_first,finish_first", [(True, True), (True, False), (False, True), (False, False)])
def test_pending_app_and_extension_replay(client, login, monkeypatch, app_first, finish_first):
    from app.services import analysis_push
    from app.services import place_analysis_jobs as jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session, push_token="ExpoPushToken[test-device]")
    _confident_extract(monkeypatch)
    payload = {"url": LINK, "idempotency_key": "same-receipt", "text": "합성 공유"}

    def deliver(app):
        if app:
            r = client.post("/api/place-analysis-jobs", headers=headers, json={**payload, "source": "ios_share"})
            assert r.status_code in (200, 202)
            return r.json()["job"]["id"]
        r = client.post("/api/place-analysis-jobs/ios-share", headers=extension, json=payload)
        assert r.status_code in (200, 202)
        return r.json()["job_id"]

    job_id = deliver(app_first)
    if finish_first:
        assert jobs._run_job(job_id)
    assert deliver(not app_first) == job_id
    if not finish_first:
        assert jobs._run_job(job_id)
    assert _places(client, headers)["total"] == 1
    push = _deliver_push(monkeypatch)
    assert not analysis_push.deliver_one()
    assert push["data"]["url"] == f"pinmap://analysis/{job_id}"
