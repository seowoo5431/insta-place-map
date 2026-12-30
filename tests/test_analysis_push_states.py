"""분석 완료 푸시 알림 문구 (2026-12-25 서우 님 3단계 알림 · 2026-12-30 확인 필요 알림 제거).

- 저장 완료: saved_place_id 있음 → '{장소명} 장소가 확인되어 저장되었습니다' + 되돌리기 안내
- 중복: 이미 담은 장소예요
- 찾지 못함: 결과 없음·비장소 글·실패 → '보내주신 장소를 찾지 못했어요'
- 확인 필요(needs_review): 알림을 보내지 않는다. 분석 작업 결과·결과함 기록은 그대로 남는다.

알림을 눌렀을 때 여는 분석 화면 딥링크(`pinmap://analysis/<job_id>`)는 예전 그대로다.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from app import db
from app.services import analysis_push

DRAFT = {"name": "어니언 성수", "region": "성수동", "lat": 37.544, "lng": 127.056}
NOT_FOUND_TITLE = "보내주신 장소를 찾지 못했어요"
NOT_FOUND_BODY = "눌러서 링크를 다시 확인하거나 다시 공유해 주세요."
SAVED_BODY = "잘못 담았으면 알림을 눌러 되돌릴 수 있어요."


def _job(job_id: str, *, status: str, result: dict | None, saved_place_id: str | None = None,
         manual_save: int = 0, result_raw: str | None = None) -> None:
    now = db.timestamp()
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO place_analysis_jobs
               (id, owner_id, owner_scope, input_key, idempotency_key, url, text, status, attempts,
                result_json, saved_place_id, manual_save, created_at, updated_at)
               VALUES (?, NULL, '', ?, ?, NULL, '성수동 어니언 성수', ?, 1, ?, ?, ?, ?, ?)""",
            (job_id, f"key_{job_id}", f"idem_{job_id}", status,
             result_raw if result_raw is not None else (json.dumps(result, ensure_ascii=False) if result else None),
             saved_place_id, manual_save, now, now),
        )
        conn.execute(
            "INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt) VALUES (?, ?, ?, 0)",
            (job_id, f"receipt_{job_id}", "ExponentPushToken[state-test]"),
        )
        conn.commit()


def _deliver(monkeypatch) -> list[dict]:
    sent: list[dict] = []

    def fake_post(url, **kwargs):
        sent.append(kwargs.get("json") or {})
        return SimpleNamespace(status_code=200)

    monkeypatch.setattr(analysis_push, "post_with_retry", fake_post)
    assert analysis_push.deliver_one() is True
    return sent


@pytest.mark.parametrize(
    ("status", "saved_place_id", "result", "expected"),
    [
        # 저장 완료: '{장소명} 장소가 확인되어 저장되었습니다'.
        ("succeeded", "place_saved", {"draft": {"name": "골목식당"}, "candidates": [], "seek_text": False},
         ("골목식당 장소가 확인되어 저장되었습니다", SAVED_BODY)),
        ("succeeded", "place_saved", {"draft": DRAFT}, ("어니언 성수 장소가 확인되어 저장되었습니다", SAVED_BODY)),
        # 이름이 없으면 이름 없는 제목.
        ("succeeded", "place_saved", {"draft": {}}, ("장소가 확인되어 저장되었습니다", SAVED_BODY)),
        # 상호나 후보가 있어 확인만 하면 저장할 수 있으면 알림을 보내지 않는다(needs_review 억제).
        ("succeeded", None, {"draft": DRAFT, "candidates": [], "seek_text": False}, None),
        ("succeeded", None, {"draft": DRAFT, "candidates": [{"name": "다른 가게"}], "seek_text": True}, None),
        # 상호·후보가 모두 없으면 '보내주신 장소를 찾지 못했어요'.
        ("succeeded", None, {"draft": {"name": ""}, "candidates": [], "seek_text": True}, (NOT_FOUND_TITLE, NOT_FOUND_BODY)),
        ("succeeded", None, {"draft": {"name": "이름 미확인"}, "candidates": [], "seek_text": False}, (NOT_FOUND_TITLE, NOT_FOUND_BODY)),
        ("succeeded", None, {"draft": DRAFT, "candidates": [], "signals": {"non_place_guard": True}}, (NOT_FOUND_TITLE, NOT_FOUND_BODY)),
        ("failed", None, None, (NOT_FOUND_TITLE, NOT_FOUND_BODY)),
    ],
)
def test_notification_copy_for_three_share_steps(status, saved_place_id, result, expected):
    assert analysis_push.notification_copy(status, saved_place_id, result) == expected


def test_push_copy_has_only_saved_and_not_found_and_review_is_suppressed():
    assert set(analysis_push.PUSH_COPY) == {"saved", "not_found"}
    assert analysis_push.PUSH_COPY["not_found"][0] == NOT_FOUND_TITLE
    # 확인 필요 상태 자체는 남지만(result_state) 보낼 문구는 없다(notification_copy → None).
    assert analysis_push.result_state("succeeded", None, {"draft": DRAFT}) == "needs_review"
    assert analysis_push.notification_copy("succeeded", None, {"draft": DRAFT}) is None


def _stored(job_id: str) -> tuple[dict, dict]:
    with db.get_conn() as conn:
        delivery_row = conn.execute(
            "SELECT push_token, next_attempt, attempts FROM analysis_push_deliveries WHERE job_id=?",
            (job_id,),
        ).fetchone()
        job_row = conn.execute(
            "SELECT status, result_json, saved_place_id FROM place_analysis_jobs WHERE id=?", (job_id,),
        ).fetchone()
    delivery = {key: delivery_row[key] for key in delivery_row.keys()}
    job = {key: job_row[key] for key in job_row.keys()}
    return delivery, job


def test_manual_save_candidate_sends_no_push_and_keeps_inbox_result(client, monkeypatch):
    """수동 저장(manual_save=1)으로 남은 확인 필요 작업은 알림을 보내지 않는다 — 결과는 그대로 남는다."""
    _job("paj_state_ready", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False},
         manual_save=1)
    monkeypatch.setattr(analysis_push, "post_with_retry", pytest.fail)
    assert analysis_push.deliver_one() is True  # 전송 없이 대기열에서 정리한다.
    assert analysis_push.deliver_one() is False
    delivery, job = _stored("paj_state_ready")
    assert delivery["push_token"] == ""
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert json.loads(job["result_json"]) == {"draft": DRAFT, "candidates": [], "seek_text": False}


def test_candidate_list_sends_no_push_and_keeps_inbox_result(client, monkeypatch):
    _job("paj_state_candidates", status="succeeded",
         result={"draft": DRAFT, "candidates": [{"name": "어니언 성수 2호점"}], "seek_text": True})
    monkeypatch.setattr(analysis_push, "post_with_retry", pytest.fail)
    assert analysis_push.deliver_one() is True
    delivery, job = _stored("paj_state_candidates")
    assert delivery["push_token"] == ""
    assert json.loads(job["result_json"])["candidates"] == [{"name": "어니언 성수 2호점"}]
    assert job["saved_place_id"] is None


def test_missing_caption_is_announced_as_not_found(client, monkeypatch):
    _job("paj_state_needs_info", status="succeeded",
         result={"draft": {"name": ""}, "candidates": [], "seek_text": True})
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == [NOT_FOUND_TITLE]
    assert pushes[0]["body"] == NOT_FOUND_BODY
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_needs_info"


def test_real_failure_is_announced_as_not_found(client, monkeypatch):
    _job("paj_state_failed", status="failed", result=None)
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == [NOT_FOUND_TITLE]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_failed"


def test_saved_place_is_announced_with_place_name_and_undo_hint(client, monkeypatch):
    _job("paj_state_saved", status="succeeded", result={"draft": DRAFT}, saved_place_id="place_saved_1")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["어니언 성수 장소가 확인되어 저장되었습니다"]
    assert "되돌릴" in pushes[0]["body"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_saved"


def test_saved_place_uses_autosaved_name_when_present(client, monkeypatch):
    _job("paj_state_autosave_name", status="succeeded",
         result={"draft": {"name": "사진 속 이름"}, "auto_save": {"name": "확정된 가게"}},
         saved_place_id="place_saved_2")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확정된 가게 장소가 확인되어 저장되었습니다"]


def test_already_saved_place_is_announced_for_the_confirm_screen(client, monkeypatch):
    """같은 가게를 다시 공유(auto_save=existing)하면 '이미 담은 장소예요' + 확인 화면 딥링크."""
    _job("paj_state_existing", status="succeeded",
         result={"draft": DRAFT, "auto_save": "existing", "saved": {"name": "어니언 성수"}},
         saved_place_id="place_existing_1")
    pushes = _deliver(monkeypatch)
    assert len(pushes) == 1
    assert pushes[0]["title"] == "이미 담은 장소예요"
    assert pushes[0]["body"] == "전에 저장한 가게예요. 눌러서 확인해 보세요."
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_existing?check=1"


def test_duplicate_link_delivery_is_announced_for_the_confirm_screen(client, monkeypatch):
    """같은 링크 재공유로 예약된 알림(duplicate=1)도 저장 완료가 아닌 확인 화면으로 간다."""
    _job("paj_state_duplicate", status="succeeded", result={"draft": DRAFT},
         saved_place_id="place_dup_1")
    with db.get_conn() as conn:
        conn.execute("UPDATE analysis_push_deliveries SET duplicate=1 WHERE job_id='paj_state_duplicate'")
        conn.commit()
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["이미 담은 장소예요"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_duplicate?check=1"


def test_notification_copy_marks_duplicates_without_a_third_push_kind():
    assert analysis_push.notification_copy("succeeded", "place_1", {"draft": DRAFT}, duplicate=True) == (
        "이미 담은 장소예요", "전에 저장한 가게예요. 눌러서 확인해 보세요.",
    )
    assert analysis_push.notification_copy("succeeded", "place_1", {"draft": DRAFT, "auto_save": "existing"})[0] == "이미 담은 장소예요"


def test_canceled_job_sends_nothing_and_finishes_row(client, monkeypatch):
    _job("paj_state_canceled", status="canceled", result=None)
    monkeypatch.setattr(analysis_push, "post_with_retry", pytest.fail)
    assert analysis_push.deliver_one() is True  # 전송 없이 대기열에서 정리한다.
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT push_token FROM analysis_push_deliveries WHERE job_id='paj_state_canceled'"
        ).fetchone()
    assert row["push_token"] == ""


def test_broken_result_json_still_sends_not_found(client, monkeypatch):
    _job("paj_state_broken", status="succeeded", result=None, result_raw="{not json")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == [NOT_FOUND_TITLE]


def test_delivery_keeps_payload_contract(client, monkeypatch):
    """딥링크·reviewId 계약이 바뀌지 않았는지: data.url 하나만 담고 같은 분석 초안을 연다."""
    _job("paj_state_payload", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False},
         saved_place_id="place_payload_1")
    pushes = _deliver(monkeypatch)
    assert set(pushes[0]) >= {"to", "title", "body", "sound", "data"}
    assert pushes[0]["data"] == {"url": "pinmap://analysis/paj_state_payload"}
