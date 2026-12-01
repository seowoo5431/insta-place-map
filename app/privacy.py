"""로그 개인정보 보호 (issue #12).

근처 장소 조회(`GET /api/places/nearby?lat=…&lng=…`)는 사용자의 **현재 위치**를 쿼리로 받는다.
앱은 이 값을 저장하지 않지만, uvicorn 액세스 로그는 요청 라인을 그대로 남겨 좌표가 로그 파일에
쌓일 수 있다. 여기서는 액세스 로그의 쿼리만 지운다(경로·상태 코드는 그대로 두어 디버깅은 가능).

- `redact_path`: 문자열에서 근처 조회의 쿼리 스트링을 `?<redacted>`로 바꾼다.
- `NearbyQueryLogFilter`: `uvicorn.access` 로거에 붙이는 필터.
- `install_access_log_filter`: 앱 시작 시 한 번 호출(중복 부착 방지).
"""

from __future__ import annotations

import logging
import re

SENSITIVE_PATH = "/api/places/nearby"
_QUERY = re.compile(r"^(?P<path>[^?]*)\?(?P<query>.*)$")


def redact_path(value: str) -> str:
    """`/api/places/nearby?lat=…&lng=…` → `/api/places/nearby?<redacted>` (다른 경로는 그대로)."""
    match = _QUERY.match(value)
    if not match:
        return value
    if match.group("path").rstrip("/") != SENSITIVE_PATH:
        return value
    return f"{match.group('path')}?<redacted>"


class NearbyQueryLogFilter(logging.Filter):
    """uvicorn 액세스 로그의 요청 라인에서 근처 조회 좌표를 지운다."""

    def filter(self, record: logging.LogRecord) -> bool:  # noqa: A003 - logging.Filter 계약
        args = record.args
        if isinstance(args, tuple):
            record.args = tuple(redact_path(arg) if isinstance(arg, str) else arg for arg in args)
        elif isinstance(args, dict):
            record.args = {key: redact_path(value) if isinstance(value, str) else value for key, value in args.items()}
        elif isinstance(args, str):
            record.args = redact_path(args)
        return True


def install_access_log_filter() -> None:
    """`uvicorn.access` 로거에 필터를 붙인다(여러 번 호출해도 하나만)."""
    logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(existing, NearbyQueryLogFilter) for existing in logger.filters):
        logger.addFilter(NearbyQueryLogFilter())
