"""로그 개인정보 보호 (issue #12 · 2차 보안 점검 H7).

앱은 현재 위치·지도 중심 좌표를 쿼리로 보낸다(`/api/places/nearby`, `/api/places`,
`/api/places/search`, `/api/places/map-symbol`, `/api/discover`, `/api/discover/nearby-events` …).
서버는 그 값을 저장하지 않지만, uvicorn 액세스 로그는 요청 라인을 그대로 남겨 좌표가 로그
파일에 쌓일 수 있다. 경로·상태 코드는 디버깅에 필요하므로 두고, **좌표 값만** 지운다.

- `redact_path`: 쿼리의 `lat=`·`lng=`(그리고 `latitude`·`longitude`) 값을 `<redacted>`로 바꾼다.
- `NearbyQueryLogFilter`: `uvicorn.access` 로거에 붙이는 필터.
- `install_access_log_filter`: 앱 시작 시 한 번 호출(중복 부착 방지).
"""

from __future__ import annotations

import logging
import re

# 좌표로 쓰이는 쿼리 파라미터. 대소문자·따옴표 인코딩(%22) 변형도 함께 지운다.
_COORD_PARAM = re.compile(r"(?i)(?:^|[?&])(?:lat|lng|latitude|longitude|center|bbox)=[^&\s]*")

REDACTED = "<redacted>"


def redact_path(value: str) -> str:
    """요청 경로의 좌표 쿼리 값을 지운다. 좌표가 없으면 원래 문자열 그대로."""
    if not value or "?" not in value:
        return value

    def _replace(match: re.Match[str]) -> str:
        token = match.group(0)
        prefix = "?" if token.startswith("?") else "&"
        name = token.lstrip("?&").split("=", 1)[0]
        return f"{prefix}{name}={REDACTED}"

    return _COORD_PARAM.sub(_replace, value)


class NearbyQueryLogFilter(logging.Filter):
    """uvicorn 액세스 로그의 요청 라인에서 위치·지도 좌표를 지운다."""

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
