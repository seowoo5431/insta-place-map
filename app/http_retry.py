"""외부 HTTP GET/POST 공통 재시도(tenacity): 일시 오류만 짧게 다시 시도한다.

- 재시도 대상: 전송 오류(`httpx.TransportError` — 타임아웃·연결 실패·프로토콜 오류)와 5xx 응답
- 재시도 안 함: 4xx(401·403·404·429 …). 키·요청·한도 문제라 다시 보내도 결과가 같다.
- 소셜 로그인(카카오·네이버)의 토큰·사용자 조회도 같은 정책을 쓴다(`get_with_retry`·`post_with_retry`).
  인가 코드는 1회용이라, 토큰 교환에서 이미 코드가 소모된 뒤의 4xx는 재시도하지 않고 그대로 401로 돌린다.
- 최대 3회(첫 시도 + 2회), 대기 합계는 1초 안팎(지수 백오프 + 지터). 요청 스레드를 오래
  붙잡지 않도록 짧게 잡는다. 각 시도의 타임아웃은 호출부가 준 값을 그대로 쓴다.
- 5xx가 끝까지 이어지면 **마지막 응답을 그대로 돌려준다**. 호출부의 기존 4xx/5xx 분기
  (`ProviderError("server")`, `reason: "http"`, `raise_for_status()` -> AuthError)를 바꾸지 않는다.
- 호출부가 `on_attempt` 콜백을 주면 실제 전송 시도(첫 시도·재시도 포함)마다 전송 직전에 부른다.
  동선 길찾기(`route_directions`)의 호출량 한도가 재시도 횟수까지 세는 데 쓴다.
  콜백이 올린 예외는 재시도 대상이 아니므로 그대로 밖으로 나간다(다음 시도를 보내지 않는다).
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

RETRY_ATTEMPTS = 3  # 첫 시도 + 재시도 2회
RETRY_WAIT_MULTIPLIER = 0.1  # 1차 0.1초, 2차 0.2초 수준(지터 최대 0.1초)
RETRY_WAIT_MAX = 0.5
RETRY_WAIT_JITTER = 0.1
RETRYABLE_STATUS_MIN = 500

_SLEEP: Callable[[float], None] = time.sleep


class TransientStatusError(Exception):
    """5xx 응답을 재시도 신호로만 쓰는 내부 예외. 이 모듈 밖으로 새지 않는다."""

    def __init__(self, response: Any) -> None:
        super().__init__(f"HTTP {getattr(response, 'status_code', '?')}")
        self.response = response


def is_retryable_status(status_code: int) -> bool:
    """5xx만 일시 오류로 본다(4xx는 재시도하지 않는다)."""
    return status_code >= RETRYABLE_STATUS_MIN


def _request_with_retry(
    method: str,
    url: str,
    *,
    attempts: int | None = None,
    on_attempt: Callable[[], None] | None = None,
    **kwargs: Any,
) -> Any:
    """`httpx.get`/`httpx.post`에 같은 일시 오류 재시도를 붙이는 공통 구현.

    전송 오류가 재시도 후에도 남으면 그 예외를 그대로 올리고, 5xx만 남으면 마지막 응답을
    돌려준다. 그 밖의 예외·응답은 재시도 없이 즉시 전달한다(4xx 포함).

    `client`를 주면 그 `httpx.Client`(연결 재사용)로 보낸다. 네이버 플레이스처럼 요청을 여러 번
    연달아 내는 곳은 keep-alive 연결로 TLS 핸드셰이크를 아끼고, 나머지는 예전처럼 `httpx.get`을 쓴다.
    `on_attempt`를 주면 실제 전송 시도(첫 시도·재시도)마다 전송 직전에 부른다.
    """
    import httpx
    from tenacity import Retrying, retry_if_exception_type, stop_after_attempt, wait_exponential_jitter

    client = kwargs.pop("client", None)

    def send() -> Any:
        if on_attempt is not None:
            on_attempt()
        if client is not None:
            response = client.request(method.upper(), url, **kwargs)
        else:
            # `httpx.get`/`httpx.post`를 직접 부른다(테스트가 이 이름을 대역으로 바꿔 끼운다).
            sender = getattr(httpx, method.lower())
            response = sender(url, **kwargs)
        if is_retryable_status(response.status_code):
            raise TransientStatusError(response)
        return response

    retryer = Retrying(
        stop=stop_after_attempt(attempts or RETRY_ATTEMPTS),
        wait=wait_exponential_jitter(
            multiplier=RETRY_WAIT_MULTIPLIER,
            max=RETRY_WAIT_MAX,
            jitter=RETRY_WAIT_JITTER,
        ),
        retry=retry_if_exception_type((httpx.TransportError, TransientStatusError)),
        sleep=_SLEEP,
        reraise=True,
    )
    # 외부 HTTP 호출(재시도 대기 포함) 동안은 요청 스코프의 DB 연결을 쥐지 않는다.
    # 서비스 안에서 캐시를 먼저 읽어 연결이 다시 잡혔더라도, 실제 요청 직전에 풀에 돌려준다.
    from . import db

    with db.without_request_connection():
        try:
            return retryer(send)
        except TransientStatusError as exc:  # 재시도해도 5xx → 마지막 응답으로 기존 분기를 유지
            return exc.response


def get_with_retry(
    url: str,
    *,
    attempts: int | None = None,
    on_attempt: Callable[[], None] | None = None,
    **kwargs: Any,
) -> Any:
    """`httpx.get`에 일시 오류 재시도를 붙인 버전. `on_attempt`는 실제 전송 시도마다 불린다."""
    return _request_with_retry("GET", url, attempts=attempts, on_attempt=on_attempt, **kwargs)


def post_with_retry(
    url: str,
    *,
    attempts: int | None = None,
    on_attempt: Callable[[], None] | None = None,
    **kwargs: Any,
) -> Any:
    """`httpx.post`에 일시 오류 재시도를 붙인 버전(소셜 로그인 토큰 교환 등)."""
    return _request_with_retry("POST", url, attempts=attempts, on_attempt=on_attempt, **kwargs)
