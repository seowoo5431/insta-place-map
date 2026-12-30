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

# 2026-12-25 서우 님 요청(공유 3단계 알림):
#   ① 공유 접수(공유 확장): '현재 장소를 분석하는 중입니다'
#   ② 장소 확인·자동 저장: '{장소명} 장소가 확인되어 저장되었습니다'
#   ③ 장소를 찾지 못함: '보내주신 장소를 찾지 못했어요'
# 2026-12-30 서우 님 지시("확인해주세요 안나오게해"):
#   후보를 찾았지만 확인이 필요한 경우(needs_review)에는 알림을 보내지 않는다.
#   분석 작업 결과와 결과함 기록은 지우지 않고 그대로 남겨 앱에서 후보를 고르거나 저장할 수 있게 한다.
# 이 파일은 완료 알림(②③)과 중복 안내만 보낸다.
PUSH_COPY: dict[str, tuple[str, str]] = {
    'saved': ('{name} 장소가 확인되어 저장되었습니다', '잘못 담았으면 알림을 눌러 되돌릴 수 있어요.'),
    'not_found': ('보내주신 장소를 찾지 못했어요', '눌러서 링크를 다시 확인하거나 다시 공유해 주세요.'),
}
# 장소명이 비어 있을 때의 저장 완료 제목.
SAVED_WITHOUT_NAME = '장소가 확인되어 저장되었습니다'
# 이미 내 지도에 있는 곳(중복)을 다시 공유했을 때는 저장 완료 대신 확인 화면으로 안내한다.
DUPLICATE_COPY: tuple[str, str] = ('이미 담은 장소예요', '전에 저장한 가게예요. 눌러서 확인해 보세요.')
# 제목에 이름이 길게 들어가지 않게 자른다.
NAME_IN_PUSH_MAX = 16


def _place_not_found(result: dict[str, Any] | None) -> bool:
    """장소를 찾지 못한 결과인지 — 결과 없음·비장소 글·상호와 후보가 모두 없는 경우.

    후보가 남아 있거나 상호가 잡혔으면(확인만 하면 저장할 수 있는 상태) 찾지 못한 것이 아니라
    '확인 필요'다. 다만 첫 줄·해시태그에서 짐작한 이름이 주소·지역·좌표·지도 장소 id 어느 것도
    없이 달랑 남은 경우는 장소를 찾은 것이 아니다 — `살아,살아서 행복추가해` 같은 릴스 캡션이
    가게명으로 올라와 '찾은 장소를 확인해 주세요' 알림이 가던 자리(2026-12-30 @booo__kkkk).
    비장소 글(레시피·광고 등)은 찾지 못한 쪽으로 안내한다.
    """
    if not isinstance(result, dict):
        return True
    signals = result.get('signals') if isinstance(result.get('signals'), dict) else {}
    if signals.get('non_place_guard'):
        return True
    draft = result.get('draft') if isinstance(result.get('draft'), dict) else {}
    name = str(draft.get('name') or '').strip()
    if name and name != '이름 미확인':
        has_location = bool(
            draft.get('address') or draft.get('provider_place_id') or draft.get('region')
            or draft.get('lat') is not None or draft.get('lng') is not None
        )
        source = str(signals.get('name_source') or '').strip()
        # 캡션 첫 줄·해시태그·계정 표시명에서 짐작한 이름은 위치 근거가 없으면 '찾은 장소'가 아니다.
        if not has_location and source in WEAK_NAME_SOURCES:
            return not (result.get('candidates') or [])
        return False
    return not (result.get('candidates') or [])


# 이름의 근거가 약한 자리(문장 짐작·해시태그·계정 표시명). 위치 근거 없이 이 이름만 있으면 못 찾은 것으로 본다.
WEAK_NAME_SOURCES = frozenset({'first_line', 'hashtag', 'account', 'menu_guard', 'fallback'})


def result_state(status: str, saved_place_id: str | None, result: dict[str, Any] | None) -> str:
    """알림 종류를 정한다 — `saved`(저장 완료) · `needs_review`(확인 필요) · `not_found`(장소를 찾지 못함).

    저장 완료만 성공 알림이고, 상호·후보가 전혀 없는 완료(실패 포함)는 '보내주신 장소를 찾지
    못했어요'로 보낸다. 후보를 찾아 확인만 남은 `needs_review`는 알림을 보내지 않는다(2026-12-30).
    취소된 작업은 호출부에서 걸러진다.
    """
    if saved_place_id:
        return 'saved'
    if status == 'failed' or _place_not_found(result):
        return 'not_found'
    return 'needs_review'


def notification_copy(status: str, saved_place_id: str | None, result: dict[str, Any] | None,
                      *, duplicate: bool = False) -> tuple[str, str] | None:
    """상태에 맞는 (제목, 본문). 저장 완료에는 장소명을 넣는다(C S3: 알림에 장소명+되돌리기).

    이미 저장된 장소(같은 가게·이미 담은 링크)면 저장 완료가 아니라 확인 화면으로 안내한다.
    확인만 남은 상태(`needs_review`)는 발송할 알림이 없으므로 None을 돌려준다 — 결과함에는 남는다.
    """
    state = result_state(status, saved_place_id, result)
    if state == 'needs_review':
        return None
    if state == 'saved' and (duplicate or (isinstance(result, dict) and result.get('auto_save') == 'existing')):
        return DUPLICATE_COPY
    title, body = PUSH_COPY[state]
    name = ''
    if state == 'saved' and isinstance(result, dict):
        draft = result.get('draft') if isinstance(result.get('draft'), dict) else {}
        saved = result.get('auto_save') or result.get('saved') or {}
        raw = (saved.get('name') if isinstance(saved, dict) else None) or draft.get('name') or ''
        name = str(raw).strip()[:NAME_IN_PUSH_MAX]
    if state != 'saved':
        return title, body
    return (title.format(name=name) if name else SAVED_WITHOUT_NAME, body)


def _parsed_result(raw: Any) -> dict[str, Any] | None:
    """결과 JSON이 깨져 있어도 알림은 기본 문구로 보낸다(워커를 죽이지 않는다)."""
    if not raw:
        return None
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def enqueue(job_id: str, receipt_id: str, push_token: str, *, duplicate: bool = False) -> None:
    with db.get_conn() as conn:
        conn.execute(
            """INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt, duplicate)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT (job_id, receipt_id) DO NOTHING""",
            (job_id, receipt_id, push_token, int(time.time()), int(duplicate)),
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
        parsed = _parsed_result(row['result_json'])
        copy = notification_copy(
            row['status'], row['saved_place_id'], parsed, duplicate=bool(row['duplicate']),
        )
        if copy is not None:
            # 확인 필요(needs_review)는 copy가 None이라 발송을 건너뛴다 — 결과함 기록은 그대로 남는다.
            title, body = copy
            # 이미 저장된 장소(중복)는 눌렀을 때 장소 지도가 아니라 확인 화면으로 연다.
            needs_check = bool(row['saved_place_id']) and (
                bool(row['duplicate']) or (isinstance(parsed, dict) and parsed.get('auto_save') == 'existing')
            )
            url = f"pinmap://analysis/{row['job_id']}" + ('?check=1' if needs_check else '')
            try:
                response = post_with_retry('https://exp.host/--/api/v2/push/send', json={
                    'to': row['push_token'], 'title': title, 'body': body, 'sound': 'default',
                    'data': {'url': url},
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
