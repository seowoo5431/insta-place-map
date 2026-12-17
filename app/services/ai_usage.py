"""계정별 일일 AI 호출·추정 원가 측정 (3차 C, 2026-12-18).

목적: ad_free(무제한) 계정이 실제로 얼마나·얼마어치 AI를 쓰는지 계정·하루 단위로 본다.
정책(차감 방식·공정사용 상한)은 서우 님 결정 대기라 **바꾸지 않고 재기만 한다**.

저장하는 것
- `ai_daily_usage`의 숫자 칸: `ai_calls`(OpenAI 호출 수), `ai_images`(이미지 입력 수),
  `tokens_in`, `tokens_out`, `est_cost_microusd`(마이크로 달러), 그리고 라벨만 담은
  `endpoints`·`models`(예: `{"places/extract": 2}`, `{"gpt-6-luna": 3}`).
- 저장하지 않는 것: 프롬프트, 이미지, 모델 응답 본문. `_post_chat`은 응답의 `usage`
  숫자만 이 모듈에 넘긴다.

PostHog
- `POSTHOG_PROJECT_API_KEY` 또는 `EXPO_PUBLIC_POSTHOG_KEY`가 있으면 하루 집계 이벤트를
  **요청을 막지 않는 스레드**로 보낸다(없으면 no-op). 이벤트에는 계정 id·하루 합계·라벨만 있다.
- 전송 실패는 조용히 버린다(분석용이라 사용자 요청을 실패시키지 않는다).

원가 기준(4차 회신과 같은 값, 2026-12-18)
- gpt-6-luna: 입력 $0.10 / 출력 $0.50 per 1M tokens, 1,450원/$.
- 모델별 값은 `AI_PRICE_IN_USD_PER_MTOK`·`AI_PRICE_OUT_USD_PER_MTOK`로 바꿀 수 있다.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any

from .. import db

#: 모델별 (입력, 출력) 달러/1M tokens. 모르는 모델은 기본값으로 계산한다(추정치임을 남긴다).
MODEL_PRICES: dict[str, tuple[float, float]] = {
    "gpt-6-luna": (0.10, 0.50),
}
DEFAULT_PRICE: tuple[float, float] = (0.10, 0.50)
POSTHOG_EVENT = "server_ai_usage_daily"


def _env_float(name: str) -> float | None:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        return None


def price_for(model: str) -> tuple[float, float]:
    """모델의 (입력, 출력) 달러/1M tokens. 환경변수가 있으면 그 값을 쓴다."""
    in_price = _env_float("AI_PRICE_IN_USD_PER_MTOK")
    out_price = _env_float("AI_PRICE_OUT_USD_PER_MTOK")
    base_in, base_out = MODEL_PRICES.get(model, DEFAULT_PRICE)
    return (base_in if in_price is None else in_price, base_out if out_price is None else out_price)


def estimate_cost_microusd(model: str, tokens_in: int, tokens_out: int) -> int:
    """토큰 수 → 추정 원가(마이크로 달러). 1M tokens × $1 = 1,000,000 microusd."""
    in_price, out_price = price_for(model)
    return int(round(tokens_in * in_price + tokens_out * out_price))


class UsageCollector:
    """한 요청(또는 한 분석 작업)의 AI 호출을 모아 하루 칸에 더한다.

    캡처 배치는 5개 스레드가 동시에 부르므로 잠금으로 센다. `record()`는 `_post_chat`이
    부르고, `close()`는 호출부가 요청 끝에 한 번 부른다(여러 번 불러도 한 번만 저장).
    """

    def __init__(self, user_id: str | None, *, endpoint: str, day: str | None = None) -> None:
        self.user_id = user_id
        self.endpoint = endpoint
        self.day = day
        self.ai_calls = 0
        self.ai_images = 0
        self.tokens_in = 0
        self.tokens_out = 0
        self.est_cost_microusd = 0
        self.endpoints: dict[str, int] = {}
        self.models: dict[str, int] = {}
        self._lock = threading.Lock()
        self._closed = False

    def record(self, model: str, usage: dict[str, Any] | None, *, images: int = 0) -> None:
        """OpenAI 응답 하나의 `usage` 숫자를 더한다(본문은 받지 않는다)."""
        if not isinstance(usage, dict):
            usage = {}
        try:
            tokens_in = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
            tokens_out = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
        except (TypeError, ValueError):
            tokens_in = tokens_out = 0
        cost = estimate_cost_microusd(model, tokens_in, tokens_out)
        with self._lock:
            self.ai_calls += 1
            self.ai_images += max(0, int(images))
            self.tokens_in += max(0, tokens_in)
            self.tokens_out += max(0, tokens_out)
            self.est_cost_microusd += max(0, cost)
            self.endpoints[self.endpoint] = self.endpoints.get(self.endpoint, 0) + 1
            self.models[model] = self.models.get(model, 0) + 1

    def totals(self) -> dict[str, Any]:
        with self._lock:
            return {
                "ai_calls": self.ai_calls,
                "ai_images": self.ai_images,
                "tokens_in": self.tokens_in,
                "tokens_out": self.tokens_out,
                "est_cost_microusd": self.est_cost_microusd,
                "endpoints": dict(self.endpoints),
                "models": dict(self.models),
            }

    def close(self) -> dict[str, Any] | None:
        """모인 값을 하루 칸에 더하고 PostHog 이벤트를 보낸다(호출 0이면 아무것도 안 함)."""
        totals = self.totals()
        if self._closed or not self.user_id or totals["ai_calls"] <= 0:
            self._closed = True
            return None
        self._closed = True
        day_totals = db.add_ai_usage_metrics(
            self.user_id,
            day=self.day,
            ai_calls=totals["ai_calls"],
            ai_images=totals["ai_images"],
            tokens_in=totals["tokens_in"],
            tokens_out=totals["tokens_out"],
            est_cost_microusd=totals["est_cost_microusd"],
            endpoints=totals["endpoints"],
            models=totals["models"],
        )
        send_daily_event(
            self.user_id,
            {
                "day": day_totals.get("day"),
                "endpoint": self.endpoint,
                **{key: totals[key] for key in ("ai_calls", "ai_images", "tokens_in", "tokens_out", "est_cost_microusd")},
                "day_ai_calls": day_totals.get("ai_calls"),
                "day_ai_images": day_totals.get("ai_images"),
                "day_tokens_in": day_totals.get("tokens_in"),
                "day_tokens_out": day_totals.get("tokens_out"),
                "day_est_cost_microusd": day_totals.get("est_cost_microusd"),
            },
        )
        return day_totals

    @contextmanager
    def activate(self) -> Iterator[UsageCollector]:
        """이 스레드의 OpenAI 호출을 이 수집기에 모은다(캡처 병렬 읽기용)."""
        token = _CURRENT.set(self)
        try:
            yield self
        finally:
            _CURRENT.reset(token)


_CURRENT: ContextVar[UsageCollector | None] = ContextVar("ai_usage_collector", default=None)


def current() -> UsageCollector | None:
    return _CURRENT.get()


@contextmanager
def collect(user_id: str | None, *, endpoint: str, day: str | None = None) -> Iterator[UsageCollector | None]:
    """요청 하나를 감싸 AI 사용량을 모은다. 계정이 없으면 수집하지 않는다(`None`).

    ```python
    with ai_usage.collect(user["id"], endpoint="places/extract") as usage:
        ...
    # 블록을 나가면 하루 칸에 더하고 PostHog로 보낸다.
    ```
    """
    if not user_id:
        yield None
        return
    collector = UsageCollector(user_id, endpoint=endpoint, day=day)
    with collector.activate():
        try:
            yield collector
        finally:
            collector.close()


def record_response(model: str, usage: dict[str, Any] | None, *, images: int = 0) -> None:
    """`_post_chat`이 부르는 자리. 수집기가 없으면(테스트·스크립트) 아무것도 하지 않는다."""
    collector = _CURRENT.get()
    if collector is not None:
        collector.record(model, usage, images=images)


# --------------------------------------------------------------------------- #
# PostHog (서버 → 하루 집계, non-blocking)
# --------------------------------------------------------------------------- #
def posthog_key() -> str | None:
    for name in ("POSTHOG_PROJECT_API_KEY", "EXPO_PUBLIC_POSTHOG_KEY"):
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return None


def posthog_host() -> str:
    return ((os.environ.get("POSTHOG_HOST") or "").strip() or "https://us.i.posthog.com").rstrip("/")


def _send_posthog(payload: dict[str, Any]) -> None:
    """실제 전송. 실패는 조용히 버린다(분석용). 테스트는 이 함수를 바꿔 끼운다."""
    try:
        import httpx

        httpx.post(f"{posthog_host()}/capture/", json=payload, timeout=3.0)
    except Exception:  # noqa: BLE001 - 분석 전송 실패가 사용자 요청을 막지 않는다.
        return


def send_daily_event(distinct_id: str, properties: dict[str, Any]) -> bool:
    """PostHog 하루 집계 이벤트를 스레드로 보낸다. 키가 없으면 `False`(no-op)."""
    key = posthog_key()
    if not key:
        return False
    payload = {
        "api_key": key,
        "event": POSTHOG_EVENT,
        "distinct_id": distinct_id,
        "properties": {
            **properties,
            "$lib": "pinmap-server",
        },
    }
    threading.Thread(target=_send_posthog, args=(payload,), name="pinmap-posthog", daemon=True).start()
    return True
