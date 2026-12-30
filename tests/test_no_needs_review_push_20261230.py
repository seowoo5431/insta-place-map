"""2026-12-30 서우 님 지시("확인해주세요 안나오게해") — 확인 필요 알림 억제 회귀 검사.

iOS 공유 접수 → 분석 → 서버 푸시 전송까지 실제 경로로 확인한다.
- 확인 필요(needs_review): 푸시를 보내지 않는다. 분석 작업·결과함(인박스) 기록은 그대로 남는다.
- 저장 완료: '{장소명} 장소가 확인되어 저장되었습니다' 푸시는 그대로 간다.
- 중복: '이미 담은 장소예요' + 확인 화면 딥링크는 그대로 간다.
- 장소 못 찾음: '보내주신 장소를 찾지 못했어요' 푸시는 그대로 간다.
- 억제된 작업이 대기열 앞에 있어도 다음 알림이 막히지 않는다.
"""

from __future__ import annotations

from types import SimpleNamespace

from app import db
from app.services import analysis_push

LINK = "https://www.instagram.com/p/Cp3anutNoReview/"
OTHER_LINK = "https://www.instagram.com/p/Cp3anutNoReview2/"
DRAFT = {
    "name": "성심당 본점",
    "address": "대전 중구 대종로480번길 15",
    "region": "대전 중구",
    "category": "카페",
    "lat": 36.327, "lng": 127.427,
    "coord_accuracy": "exact",
    "provider_place_id": "naver:1234",
}
REVIEW_TEXT = "확인해 주세요"


def _headers(session: dict) -> dict[str, str]:
    return {"Authorization": f"Bearer {session['access_token']}"}


def _extension_headers(client, session: dict, push_token: str = "ExpoPushToken[no-review-test]") -> dict[str, str]:
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration",
        headers=_headers(session),
        json={"push_token": push_token},
    ).json()["credential"]
    return {"Authorization": f"Bearer {credential}"}


def _spy_pushes(monkeypatch) -> list[dict]:
    sent: list[dict] = []

    def fake_post(url, **kwargs):
        sent.append(kwargs.get("json") or {})
        return SimpleNamespace(status_code=200)

    monkeypatch.setattr(analysis_push, "post_with_retry", fake_post)
    return sent


def _delivery_row(job_id: str) -> dict:
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT push_token, next_attempt FROM analysis_push_deliveries WHERE job_id=?",
            (job_id,),
        ).fetchone()
    return {key: row[key] for key in row.keys()}


def _uncertain_result(*, url: str, text: str, **options) -> dict:
    return {
        "draft": {**DRAFT, "source_url": url},
        "signals": {"auto_save_match": False, "multiple_addresses": False},
        "candidates": [],
        "seek_text": False,
        "needs_review": ["name"],
    }


def _confident_result(*, url: str, text: str, **options) -> dict:
    return {
        "draft": {**DRAFT, "source_url": url},
        "signals": {"auto_save_match": True, "multiple_addresses": False},
        "candidates": [],
        "seek_text": False,
        "needs_review": [],
    }


def test_needs_review_share_sends_no_push_and_keeps_inbox_result(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _headers(session)
    extension = _extension_headers(client, session)
    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", _uncertain_result)

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "no-review-1"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)

    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert analysis_push.result_state("succeeded", None, job["result"]) == "needs_review"

    sent = _spy_pushes(monkeypatch)
    assert analysis_push.deliver_one() is True  # 전송 없이 대기열에서 정리한다.
    assert sent == []
    assert analysis_push.deliver_one() is False

    # 푸시 대기 행은 전송 없이 완료되고, 분석 작업·결과는 지우지 않는다.
    delivery = _delivery_row(job_id)
    assert delivery["push_token"] == ""
    assert delivery["next_attempt"] == 2**31 - 1

    # 결과함(인박스)에 후보/초안이 그대로 남아 앱에서 고르거나 직접 저장할 수 있다.
    inbox = client.get("/api/place-analysis-jobs", headers=headers).json()["items"]
    assert [item["id"] for item in inbox] == [job_id]
    assert inbox[0]["saved_place_id"] is None
    assert inbox[0]["result"]["draft"]["name"] == "성심당 본점"
    assert inbox[0]["result"]["needs_review"] == ["name"]
    assert client.get("/api/places", headers=headers).json()["total"] == 0


def test_suppressed_review_does_not_block_the_next_saved_push(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _headers(session)
    extension = _extension_headers(client, session)

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", _uncertain_result)
    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "no-review-queue-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(first)
    assert _delivery_row(first)["push_token"] == "ExpoPushToken[no-review-test]"

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", _confident_result)
    second = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": OTHER_LINK, "idempotency_key": "no-review-queue-2"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(second)
    saved_job = client.get(f"/api/place-analysis-jobs/{second}", headers=headers).json()["job"]
    assert saved_job["saved_place_id"]

    sent = _spy_pushes(monkeypatch)
    assert analysis_push.deliver_one() is True  # 먼저 대기 중인 확인 필요 작업을 조용히 정리한다.
    assert sent == []
    assert analysis_push.deliver_one() is True  # 다음 저장 완료 알림은 정상 발송된다.
    assert len(sent) == 1
    assert sent[0]["title"] == "성심당 본점 장소가 확인되어 저장되었습니다"
    assert sent[0]["data"]["url"] == f"pinmap://analysis/{second}"
    assert analysis_push.deliver_one() is False


def test_saved_duplicate_and_not_found_pushes_stay_unchanged(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    extension = _extension_headers(client, session)
    sent = _spy_pushes(monkeypatch)

    # 저장 완료 → '○○ 장소가 확인되어 저장되었습니다'
    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", _confident_result)
    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "no-review-saved-1"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(first)
    assert analysis_push.deliver_one() is True
    assert sent[-1]["title"] == "성심당 본점 장소가 확인되어 저장되었습니다"
    assert sent[-1]["data"]["url"] == f"pinmap://analysis/{first}"

    # 중복(같은 가게 다른 링크) → '이미 담은 장소예요' + 확인 화면 딥링크
    second = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": OTHER_LINK, "idempotency_key": "no-review-saved-2"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(second)
    assert analysis_push.deliver_one() is True
    assert sent[-1]["title"] == "이미 담은 장소예요"
    assert sent[-1]["data"]["url"] == f"pinmap://analysis/{second}?check=1"

    # 장소 못 찾음 → '보내주신 장소를 찾지 못했어요'
    def not_found(*, url: str, text: str, **options) -> dict:
        return {"draft": {"name": "이름 미확인", "source_url": url}, "signals": {}, "candidates": [], "seek_text": True}

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", not_found)
    third = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": "https://www.instagram.com/p/Cp3anutNoReview3/", "idempotency_key": "no-review-saved-3"},
    ).json()["job_id"]
    assert place_analysis_jobs._run_job(third)
    assert analysis_push.deliver_one() is True
    assert sent[-1]["title"] == "보내주신 장소를 찾지 못했어요"

    # 어떤 발송에도 '확인해 주세요' 문구가 없다.
    assert len(sent) == 3
    for push in sent:
        assert REVIEW_TEXT not in push["title"]
        assert REVIEW_TEXT not in push["body"]


def test_push_copy_table_has_no_review_notification():
    assert set(analysis_push.PUSH_COPY) == {"saved", "not_found"}
    for title, body in [*analysis_push.PUSH_COPY.values(), analysis_push.DUPLICATE_COPY]:
        assert REVIEW_TEXT not in title
        assert REVIEW_TEXT not in body
