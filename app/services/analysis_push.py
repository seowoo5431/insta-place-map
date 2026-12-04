"""공유 결과를 원래 앱을 보는 중에도 기기로 전달한다."""
from __future__ import annotations

import time

import httpx

from .. import db
from ..http_retry import post_with_retry


def enqueue(job_id: str, receipt_id: str, push_token: str) -> None:
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt)
               VALUES (?, ?, ?, ?) ON CONFLICT (job_id, receipt_id) DO NOTHING""",
            (job_id, receipt_id, push_token, int(time.time())),
        )


def deliver_one() -> bool:
    now = int(time.time())
    with db.get_conn() as conn:
        row = conn.execute(
            """SELECT d.*, j.saved_place_id, j.status FROM analysis_push_deliveries d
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
        title = '장소를 담았어요' if row['saved_place_id'] else '장소를 저장하지 못했어요'
        body = '땅콩에서 결과를 확인해 보세요.'
        try:
            response = post_with_retry('https://exp.host/--/api/v2/push/send', json={
                'to': row['push_token'], 'title': title, 'body': body, 'sound': 'default',
                'data': {'url': f"pinmap://analysis/{row['job_id']}"},
            }, timeout=5, attempts=1)
            retry = response.status_code >= 500
        except httpx.TransportError:
            retry = True
    if not retry or attempts >= 3:
        with db.get_conn() as conn:
            # 완료 행은 중복 공유 재전송을 막되, 전송 토큰은 보관하지 않는다.
            conn.execute(
                'UPDATE analysis_push_deliveries SET push_token=?, next_attempt=? WHERE job_id=? AND receipt_id=?',
                ('', 2**31 - 1, row['job_id'], row['receipt_id']),
            )
    return True
