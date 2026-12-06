"""공유 결과를 원래 앱을 보는 중에도 기기로 전달한다."""
from __future__ import annotations

import hashlib
import json
import logging
import time

import httpx

from .. import db
from ..http_retry import post_with_retry

LOGGER = logging.getLogger(__name__)


def enqueue(job_id: str, push_token: str) -> None:
    # 공유를 다시 하면 접수 ID가 바뀐다. 동일 작업의 기기별 결과는 한 번만 보낸다.
    receipt_id = "device_" + hashlib.sha256(push_token.encode()).hexdigest()
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt)
               VALUES (?, ?, ?, ?) ON CONFLICT (job_id, receipt_id) DO NOTHING""",
            (job_id, receipt_id, push_token, int(time.time())),
        )


def _result_of(raw: str | None) -> dict:
    """저장된 결과 JSON. 손상된 본문은 빈 결과로 보고 알림은 계속 보낸다."""
    if not raw:
        return {}
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        LOGGER.warning("analysis push result_json is malformed", exc_info=True)
        return {}
    return value if isinstance(value, dict) else {}


def deliver_one() -> bool:
    """보낼 알림 하나를 전송한다. 어떤 오류도 워커 스레드 밖으로 내보내지 않는다."""
    try:
        return _deliver_one()
    except Exception:  # DB 끊김·손상된 본문·푸시 오류가 데몬 스레드를 죽이지 않게 한다(5차 점검 F1).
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
        result = _result_of(row['result_json'])
        if row['saved_place_id']:
            title = '이미 담은 장소예요' if result.get('auto_save') == 'existing' else '장소를 담았어요'
            body = (result.get('saved') or {}).get('name') or '지도에서 장소를 확인해 보세요.'
        elif row['status'] == 'succeeded' and (result.get('candidates') or not result.get('seek_text')):
            title = '장소 후보를 찾았어요'
            body = '가게 이름과 주소를 확인해 주세요.'
        else:
            title = '장소를 저장하지 못했어요'
            body = '공유한 링크의 결과를 확인해 보세요.'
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
