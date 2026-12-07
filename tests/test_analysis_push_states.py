"""분석 푸시 알림이 결과 상태 4가지를 구분하는지 확인한다.

- 후보 준비: 장소를 찾았지만 아직 저장 전(iOS 공유의 수동 저장 포함) → '장소 후보를 찾았어요'
- 추가 정보 필요: 캡션·가게 이름이 더 필요(seek_text) → '조금 더 알려 주세요'
- 실제 분석 실패: status='failed' → '장소를 저장하지 못했어요'
- 저장 완료: saved_place_id 있음 → '장소를 담았어요'

알림을 눌렀을 때 여는 분석 화면 딥링크(`pinmap://analysis/<job_id>`)는 예전 그대로다.
"""

from __future__ import annotations

import json
import time
from types import SimpleNamespace

import pytest

from app import db
from app.services import analysis_push

DRAFT = {"name": "어니언 성수", "region": "성수동", "lat": 37.544, "lng": 127.056}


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
        ("succeeded", "place_saved", {"draft": DRAFT, "candidates": [], "seek_text": False},
         "장소를 담았어요", "땅콩에서 저장한 장소를 확인해 보세요."),
        ("succeeded", None, {"draft": DRAFT, "candidates": [], "seek_text": False},
         "장소 후보를 찾았어요", "땅콩에서 확인하고 내 지도에 저장해 보세요."),
        ("succeeded", None, {"draft": DRAFT, "candidates": [{"name": "다른 가게"}], "seek_text": True},
         "장소 후보를 찾았어요", "땅콩에서 확인하고 내 지도에 저장해 보세요."),
        ("succeeded", None, {"draft": {"name": ""}, "candidates": [], "seek_text": True},
         "조금 더 알려 주세요", "캡션이나 가게 이름을 함께 보내 주세요."),
        ("failed", None, None, "장소를 저장하지 못했어요", "링크를 다시 확인하거나 가게를 직접 검색해 보세요."),
    ],
)
def test_notification_copy_for_each_result_state(status, saved_place_id, result, expected_title, expected_body):
    assert analysis_push.notification_copy(status, saved_place_id, result) == (expected_title, expected_body)


def test_manual_save_candidate_is_not_reported_as_failure(client, monkeypatch):
    """iOS 공유는 항상 수동 저장이라 saved_place_id 가 없다. 후보를 찾았으면 후보 알림을 보낸다."""
    _job("paj_state_ready", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False},
         manual_save=1)
    pushes = _deliver(monkeypatch)
    assert len(pushes) == 1
    assert pushes[0]["title"] == "장소 후보를 찾았어요"
    assert pushes[0]["body"] == "땅콩에서 확인하고 내 지도에 저장해 보세요."
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_ready"


def test_candidate_list_is_announced_as_candidates_not_missing_info(client, monkeypatch):
    _job("paj_state_candidates", status="succeeded",
         result={"draft": DRAFT, "candidates": [{"name": "어니언 성수 2호점"}], "seek_text": True})
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["장소 후보를 찾았어요"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_candidates"


def test_missing_caption_is_announced_as_need_more_info(client, monkeypatch):
    _job("paj_state_needs_info", status="succeeded",
         result={"draft": {"name": ""}, "candidates": [], "seek_text": True})
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["조금 더 알려 주세요"]
    assert pushes[0]["body"] == "캡션이나 가게 이름을 함께 보내 주세요."
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_needs_info"


def test_real_failure_is_announced_as_failure(client, monkeypatch):
    _job("paj_state_failed", status="failed", result=None)
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["장소를 저장하지 못했어요"]
    assert pushes[0]["body"] == "링크를 다시 확인하거나 가게를 직접 검색해 보세요."
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_failed"


def test_saved_place_is_announced_as_saved(client, monkeypatch):
    _job("paj_state_saved", status="succeeded", result={"draft": DRAFT}, saved_place_id="place_saved_1")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["장소를 담았어요"]
    assert pushes[0]["data"]["url"] == "pinmap://analysis/paj_state_saved"


def test_canceled_job_sends_nothing_and_finishes_row(client, monkeypatch):
    _job("paj_state_canceled", status="canceled", result=None)
    monkeypatch.setattr(analysis_push, "post_with_retry", pytest.fail)
    assert analysis_push.deliver_one() is True  # 전송 없이 대기열에서 정리한다.
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT push_token FROM analysis_push_deliveries WHERE job_id='paj_state_canceled'"
        ).fetchone()
    assert row["push_token"] == ""


def test_broken_result_json_still_sends_candidate_alert(client, monkeypatch):
    _job("paj_state_broken", status="succeeded", result=None, result_raw="{not json")
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["장소 후보를 찾았어요"]


def test_delivery_keeps_payload_contract(client, monkeypatch):
    """딥링크·reviewId 계약이 바뀌지 않았는지: data.url 하나만 담고 같은 분석 초안을 연다."""
    _job("paj_state_payload", status="succeeded", result={"draft": DRAFT, "candidates": [], "seek_text": False})
    pushes = _deliver(monkeypatch)
    assert set(pushes[0]) >= {"to", "title", "body", "sound", "data"}
    assert pushes[0]["data"] == {"url": "pinmap://analysis/paj_state_payload"}


def test_expired_delivery_is_skipped(client, monkeypatch):
    """3회를 넘겨 재시도하던 알림은 다시 보내지 않는다(상태 문구와 무관)."""
    _job("paj_state_exhausted", status="succeeded", result={"draft": DRAFT})
    with db.get_conn() as conn:
        conn.execute("UPDATE analysis_push_deliveries SET attempts=3 WHERE job_id='paj_state_exhausted'")
        conn.commit()
    assert analysis_push.deliver_one() is True
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT push_token FROM analysis_push_deliveries WHERE job_id='paj_state_exhausted'"
        ).fetchone()
    assert row["push_token"] == ""


def test_time_is_not_used_to_guess_state(client, monkeypatch):
    """상태 판단이 시간에 기대지 않도록, 오래된 작업도 같은 문구를 쓴다."""
    _job("paj_state_old", status="succeeded", result={"draft": DRAFT, "seek_text": False})
    with db.get_conn() as conn:
        old = "2026-01-01T00:00:00+09:00"
        conn.execute("UPDATE place_analysis_jobs SET created_at=?, updated_at=? WHERE id='paj_state_old'", (old, old))
        conn.commit()
    pushes = _deliver(monkeypatch)
    assert [item["title"] for item in pushes] == ["장소 후보를 찾았어요"]
