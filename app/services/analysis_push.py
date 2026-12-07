"""공유 결과를 원래 앱을 보는 중에도 기기로 전달한다."""
from __future__ import annotations

import json
import logging
import time
from typing import Any

import httpx

from .. import db
from ..http_retry import post_with_retry

LOGGER = logging.getLogger(__name__)

# 분석 알림은 앱의 결과 상태와 같은 네 가지로 나눈다.
# - saved: 장소를 지도에 담았다(saved_place_id 있음)
# - ready: 장소 후보를 찾았다(초안·후보가 있고 저장 버튼을 기다린다. iOS 공유의 수동 저장 포함)
# - needs_more_info: 장소를 확정하려면 캡션·가게 이름 같은 정보가 더 필요하다(seek_text)
# - failed: 분석 자체가 실패했다(status='failed')
# 상태별로 알림을 눌렀을 때 여는 분석 화면의 딥링크는 예전과 똑같이 둔다.
PUSH_COPY: dict[str, tuple[str, str]] = {
    'saved': ('장소를 담았어요', '땅콩에서 저장한 장소를 확인해 보세요.'),
    'ready': ('장소 후보를 찾았어요', '땅콩에서 확인하고 내 지도에 저장해 보세요.'),
    'needs_more_info': ('조금 더 알려 주세요', '캡션이나 가게 이름을 함께 보내 주세요.'),
    'failed': ('장소를 저장하지 못했어요', '링크를 다시 확인하거나 가게를 직접 검색해 보세요.'),
}


def result_state(status: str, saved_place_id: str | None, result: dict[str, Any] | None) -> str:
    """알림 하나가 알릴 결과 상태를 정한다(앱의 결과함 상태와 같은 순서).

    저장 완료 → 실제 실패 → 후보 준비 → 추가 정보 필요 순으로 본다. 후보가 여럿이거나
    (수동 저장으로) 아직 저장 버튼을 누르지 않은 작업은 실패가 아니라 '후보 준비'다.
    """
    if saved_place_id:
        return 'saved'
    if status == 'failed':
        return 'failed'
    if result and result.get('candidates'):
        return 'ready'
    if result and result.get('seek_text'):
        return 'needs_more_info'
    # 분석은 끝났고 초안이 있는데 아직 저장 전(manual_save)인 경우도 후보 준비다.
    return 'ready'


def notification_copy(status: str, saved_place_id: str | None, result: dict[str, Any] | None) -> tuple[str, str]:
    """상태에 맞는 (제목, 본문)."""
    return PUSH_COPY[result_state(status, saved_place_id, result)]


def _parsed_result(raw: Any) -> dict[str, Any] | None:
    """결과 JSON이 깨져 있어도 알림은 기본 문구로 보낸다(워커를 죽이지 않는다)."""
    if not raw:
        return None
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def enqueue(job_id: str, receipt_id: str, push_token: str) -> None:
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt)
               VALUES (?, ?, ?, ?) ON CONFLICT (job_id, receipt_id) DO NOTHING""",
            (job_id, receipt_id, push_token, int(time.time())),
        )


def deliver_one() -> bool:
    """보낼 알림 하나를 전송한다. 어떤 오류도 워커 스레드 밖으로 내보내지 않는다."""
    try:
        return _deliver_one()
    except Exception:  # DB 끊김·푸시 오류가 데몬 스레드를 죽이지 않게 한다(5차 점검 F1).
        LOGGER.exception("analysis push delivery failed")
        return False


def _deliver_one() -> bool:
    now = int(time.time())
    with db.get_conn() as conn:
        row = conn.execute(
            """SELECT d.*, j.saved_place_id, j.status, j.result_json FROM analysis_push_deliveries d
               JOIN place_analysis_jobs j ON j.id=d.job_id
               WHERE d.next_attempt <= ? AND j.status IN ('succeeded', 'failed', 'canceled')
               ORDER BY d.next_attempt LIMIT 1""", (now,),
        ).fetchone()
        if not row:
            return False
        attempts = row['attempts'] + 1
        claimed = conn.execute(
            """UPDATE analysis_push_deliveries SET attempts=?, next_attempt=?
               WHERE job_id=? AND receipt_id=? AND attempts=?""",
            (attempts, now + 60 * attempts, row['job_id'], row['receipt_id'], row['attempts']),
        )
        if not claimed.rowcount:
            return False
    retry = False
    if row['status'] != 'canceled' and attempts <= 3:
        # 후보를 찾았는데도(수동 저장 대기) '저장하지 못했어요'를 보내지 않는다.
        title, body = notification_copy(row['status'], row['saved_place_id'], _parsed_result(row['result_json']))
        try:
            response = post_with_retry('https://exp.host/--/api/v2/push/send', json={
                'to': row['push_token'], 'title': title, 'body': body, 'sound': 'default',
                'data': {'url': f"pinmap://analysis/{row['job_id']}"},
            }, timeout=5, attempts=1)
            retry = response.status_code >= 500
        except httpx.TransportError:
            retry = True
        except Exception:
            # 재시도해도 같은 결과일 오류(잘못된 토큰 등)는 그대로 실패로 마무리한다.
            LOGGER.warning("analysis push send failed", exc_info=True)
            retry = False
    if not retry or attempts >= 3:
        with db.get_conn() as conn:
            # 완료 행은 중복 공유 재전송을 막되, 전송 토큰은 보관하지 않는다.
            conn.execute(
                'UPDATE analysis_push_deliveries SET push_token=?, next_attempt=? WHERE job_id=? AND receipt_id=?',
                ('', 2**31 - 1, row['job_id'], row['receipt_id']),
            )
    return True
