"""분석 푸시 알림은 **두 종류만** 보낸다(12차 C S2).

- 저장 완료: saved_place_id 있음 → '어니언 성수를 담았어요' + 되돌리기 안내
- 확인 필요: 후보 준비·추가 정보 필요·실패 모두 → '확인해 주세요'

알림을 눌렀을 때 여는 분석 화면 딥링크(`pinmap://analysis/<job_id>`)는 예전 그대로다.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from app import db
from app.services import analysis_push

DRAFT = {"name": "어니언 성수", "region": "성수동", "lat": 37.544, "lng": 127.056}
REVIEW_BODY = "공유한 링크에서 찾은 장소를 땅콩에서 확인해 주세요."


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
    ("status", "saved_place_id", "result", "expected_title", "expected_body"),
    [
        # 저장 완료: 알림 제목에 장소명 + 목적격 조사(받침 있음 '을').
        ("succeeded", "place_saved", {"draft": {"name": "골목식당"}, "candidates": [], "seek_text": False},
         "골목식당을 담았어요", "잘못 담았으면 알림을 눌러 되돌릴 수 있어요."),
        # 받침 없으면 '를'.
        ("succeeded", "place_saved", {"draft": DRAFT}, "어니언 성수를 담았어요", "잘못 담았으면 알림을 눌러 되돌릴 수 있어요."),
        # 이름이 없으면 이름 없는 제목.
        ("succeeded", "place_saved", {"draft": {}}, "장소를 담았어요", "잘못 담았으면 알림을 눌러 되돌릴 수 있어요."),
        # 나머지는 모두 '확인 필요' 한 종류.
        ("succeeded", None, {"draft": DRAFT, "candidates": [], "seek_text": False}, "확인해 주세요", REVIEW_BODY),
        ("succeeded", None, {"draft": DRAFT, "candidates": [{"name": "다른 가게"}], "seek_text": True}, "확인해 주세요", REVIEW_BODY),
        ("succeeded", None, {"draft": {"name": ""}, "candidates": [], "seek_text": True}, "확인해 주세요", REVIEW_BODY),
        ("failed", None, None, "확인해 주세요", REVIEW_BODY),
    ],
)
def test_notification_copy_has_only_two_kinds(status, saved_place_id, result, expected_title, expected_body):
    assert analysis_push.notification_copy(status, saved_place_id, result) == (expected_title, expected_body)


def test_only_two_push_states_exist():
    assert set(analysis_push.PUSH_COPY) == {"saved", "needs_review"}


def test_manual_save_candidate_is_announced_as_needs_review(client, monkeypatch):
    """수동 저장(manual_save=1)으로 남은 작업은 saved_place_id 가 없다 → '확인 필요' 하나로 알린다."""
    _job("paj_state_ready", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False},
         manual_save=1)
    pushes = _deliver(monkeypatch)
    assert len(pushes) == 1
    assert pushes[0]["title"] == "확인해 주세요"
    assert pushes[0]["body"] == REVIEW_BODY
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_ready"


def test_candidate_list_is_announced_as_needs_review(client, monkeypatch):
    _job("paj_state_candidates", status="succeeded",
         result={"draft": DRAFT, "candidates": [{"name": "어니언 성수 2호점"}], "seek_text": True})
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확인해 주세요"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_candidates"


def test_missing_caption_is_announced_as_needs_review(client, monkeypatch):
    _job("paj_state_needs_info", status="succeeded",
         result={"draft": {"name": ""}, "candidates": [], "seek_text": True})
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확인해 주세요"]
    assert pushes[0]["body"] == REVIEW_BODY
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_needs_info"


def test_real_failure_is_announced_as_needs_review(client, monkeypatch):
    _job("paj_state_failed", status="failed", result=None)
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확인해 주세요"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_failed"


def test_saved_place_is_announced_with_place_name_and_undo_hint(client, monkeypatch):
    _job("paj_state_saved", status="succeeded", result={"draft": DRAFT}, saved_place_id="place_saved_1")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["어니언 성수를 담았어요"]
    assert "되돌릴" in pushes[0]["body"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_saved"


def test_saved_place_uses_autosaved_name_when_present(client, monkeypatch):
    _job("paj_state_autosave_name", status="succeeded",
         result={"draft": {"name": "사진 속 이름"}, "auto_save": {"name": "확정된 가게"}},
         saved_place_id="place_saved_2")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확정된 가게를 담았어요"]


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


def test_broken_result_json_still_sends_needs_review(client, monkeypatch):
    _job("paj_state_broken", status="succeeded", result=None, result_raw="{not json")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["확인해 주세요"]


def test_delivery_keeps_payload_contract(client, monkeypatch):
    """딥링크·reviewId 계약이 바뀌지 않았는지: data.url 하나만 담고 같은 분석 초안을 연다."""
    _job("paj_state_payload", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False})
    pushes = _deliver(monkeypatch)
    assert set(pushes[0]) >= {"to", "title", "body", "sound", "data"}
    assert pushes[0]["data"] == {"url": "pinmap://analysis/paj_state_payload"}
