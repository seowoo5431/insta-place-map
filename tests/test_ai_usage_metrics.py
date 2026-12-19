"""계정별 일일 AI 호출·추정 원가 계측(3차 C, 2026-12-18).

- OpenAI 응답의 `usage` 숫자만 저장한다(프롬프트·이미지·응답 본문 없음).
- `ai_daily_usage`의 숫자 칸 + 엔드포인트/모델 라벨(JSON)로 남는다.
- PostHog 하루 집계 이벤트는 키가 있을 때만, 요청을 막지 않고 보낸다.
"""

from __future__ import annotations

import json
import time

from app import db
from app.services import ai_extractor, ai_usage


def _row(user_id: str, day: str | None = None):
    with db.get_conn() as conn:
        return conn.execute(
            "SELECT * FROM ai_daily_usage WHERE user_id = ? AND day = ?",
            (user_id, day or db.ai_usage_day()),
        ).fetchone()


def test_usage_collector_writes_numbers_and_labels_only(client, login):
    session = login()
    user_id = session["user"]["id"]
    with ai_usage.collect(user_id, endpoint="places/extract") as usage:
        assert usage is not None
        usage.record("gpt-6-luna", {"prompt_tokens": 1000, "completion_tokens": 200})
        usage.record("gpt-6-luna", {"prompt_tokens": 1500, "completion_tokens": 200}, images=1)

    # 원가는 4차 회신과 같은 값(입력 $0.10·출력 $0.50/1M)으로 계산한다.
    # 2,500×0.10 + 400×0.50 = 450 microusd.
    row = _row(user_id)
    assert row["ai_calls"] == 2
    assert row["ai_images"] == 1
    assert row["tokens_in"] == 2500
    assert row["tokens_out"] == 400
    assert row["est_cost_microusd"] == 450
    assert json.loads(row["endpoints"]) == {"places/extract": 2}
    assert json.loads(row["models"]) == {"gpt-6-luna": 2}
    # 한도 계산용 값은 건드리지 않는다.
    assert row["used"] == 0


def test_daily_metrics_merge_across_requests(client, login):
    session = login()
    user_id = session["user"]["id"]
    db.add_ai_usage_metrics(user_id, ai_calls=1, ai_images=1, tokens_in=10, tokens_out=5,
                            est_cost_microusd=3, endpoints={"places/extract-captures": 1},
                            models={"gpt-6-luna": 1})
    totals = db.add_ai_usage_metrics(user_id, ai_calls=2, tokens_in=20, tokens_out=10,
                                     est_cost_microusd=7, endpoints={"places/extract": 2},
                                     models={"gpt-6-luna": 2})
    assert totals["ai_calls"] == 3 and totals["tokens_in"] == 30
    row = _row(user_id)
    assert json.loads(row["endpoints"]) == {"places/extract": 2, "places/extract-captures": 1}


def test_anonymous_usage_is_not_collected():
    with ai_usage.collect(None, endpoint="places/extract") as usage:
        assert usage is None
        ai_usage.record_response("gpt-6-luna", {"prompt_tokens": 10, "completion_tokens": 1})


def test_price_override_env(monkeypatch):
    monkeypatch.setenv("AI_PRICE_IN_USD_PER_MTOK", "1")
    monkeypatch.setenv("AI_PRICE_OUT_USD_PER_MTOK", "2")
    assert ai_usage.estimate_cost_microusd("gpt-6-luna", 1_000_000, 1_000_000) == 3_000_000


def test_release_posthog_is_noop_even_with_keys(monkeypatch):
    monkeypatch.setenv("POSTHOG_PROJECT_API_KEY", "synthetic-test-only")
    monkeypatch.setenv("EXPO_PUBLIC_POSTHOG_KEY", "synthetic-test-only")
    assert ai_usage.send_daily_event("us_1", {"day": "2026-12-18"}) is False


def test_posthog_event_carries_only_aggregates(monkeypatch):
    monkeypatch.setattr(ai_usage, "posthog_key", lambda: "phc_test")
    captured: list[dict] = []
    monkeypatch.setattr(ai_usage, "_send_posthog", lambda payload: captured.append(payload))
    assert ai_usage.send_daily_event("us_1", {"day": "2026-12-18", "ai_calls": 2}) is True
    deadline = time.time() + 2
    while not captured and time.time() < deadline:
        time.sleep(0.01)
    payload = captured[0]
    assert payload["event"] == ai_usage.POSTHOG_EVENT
    assert payload["distinct_id"] == "us_1"
    assert payload["properties"]["ai_calls"] == 2
    # 이벤트에는 본문·프롬프트 자리가 없다.
    assert "prompt" not in json.dumps(payload)
    assert "image" not in json.dumps(payload).lower()


class _FakeResponse:
    status_code = 200

    def __init__(self, payload: dict):
        self._payload = payload

    def json(self) -> dict:
        return self._payload


def test_post_chat_records_usage_numbers(monkeypatch, client, login):
    """`_post_chat`이 응답의 usage만 수집기에 넘긴다(본문은 넘기지 않는다)."""
    session = login()
    user_id = session["user"]["id"]
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    from app import http_retry

    def fake_post(*_args, **_kwargs):
        return _FakeResponse({
            "choices": [{"message": {"content": json.dumps({"name": "테스트 가게"})}}],
            "usage": {"prompt_tokens": 1234, "completion_tokens": 56},
        })

    monkeypatch.setattr(http_retry, "post_with_retry", fake_post)
    with ai_usage.collect(user_id, endpoint="places/extract"):
        assert ai_extractor.extract_fields("테스트 가게입니다") is not None
    row = _row(user_id)
    assert row["ai_calls"] == 1
    assert row["tokens_in"] == 1234 and row["tokens_out"] == 56
    # 저장된 라벨은 엔드포인트·모델 이름뿐이다(프롬프트·응답 본문 없음).
    assert "테스트 가게" not in (row["endpoints"] or "")
    assert "테스트 가게" not in (row["models"] or "")


def test_extract_route_writes_usage(monkeypatch, client, login):
    """링크/캡션 분석 라우트를 지나면 그 계정의 하루 칸에 호출이 남는다."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    session = login()
    user_id = session["user"]["id"]
    from app import http_retry

    def fake_post(*_args, **_kwargs):
        return _FakeResponse({
            "choices": [{"message": {"content": json.dumps({"name": "어니언 성수"})}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 10},
        })

    monkeypatch.setattr(http_retry, "post_with_retry", fake_post)
    caption = "오늘 다녀온 곳인데 너무 좋아서 또 가고 싶어요. 다음에 또 갈래요 ☕️"
    response = client.post(
        "/api/places/extract",
        json={"text": caption},
        headers={"Authorization": f"Bearer {session['access_token']}"},
    )
    assert response.status_code == 200
    row = _row(user_id)
    assert row["ai_calls"] == 1
    assert row["tokens_in"] == 100 and row["tokens_out"] == 10
    assert json.loads(row["endpoints"]) == {"places/extract": 1}


def test_extract_captures_route_has_per_minute_limit(client, login, monkeypatch):
    """캡처 라우트에도 분당 한도가 있다(3차 B). 하루 차감(`used`)은 그대로다."""
    monkeypatch.setenv("EXTRACT_CAPTURES_RATE_LIMIT", "3")
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    png = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    payload = {"captures": [{"data_base64": png, "mime": "image/png"}]}
    codes = [client.post("/api/places/extract-captures", json=payload, headers=headers).status_code for _ in range(4)]
    assert codes[:3] == [200, 200, 200]
    assert codes[3] == 429
    fifth = client.post("/api/places/extract-captures", json=payload, headers=headers)
    assert fifth.status_code == 429, fifth.text
    body = fifth.json()
    assert body["error"]["code"] == "rate_limited"
    assert "캡처" in body["error"]["message"]
    # 하루 차감은 라우트 한도와 별개다(이 요청들은 AI를 부르지 않았다).
    assert db.get_ai_usage(session["user"]["id"])["used"] == 0


def test_extract_captures_default_limit_is_ten():
    from app.main import RATE_LIMIT_PER_BUCKET

    assert RATE_LIMIT_PER_BUCKET["extract_captures"] == 10

