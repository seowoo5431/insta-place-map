"""캡처 일괄 읽기: AI 일일 한도에 막혀도 나머지는 살린다.

- 한도 신호(429 `ai_daily_limit_reached`)를 빈 카드로 덮지 않고 응답의 `ai_limit`으로 올려 보낸다.
  (앱은 이 신호로 기존 AiQuotaSheet — 광고 보고 +5회 / 광고 제거 — 를 띄운다.)
- AI가 필요 없는 캡처(붙인 글자·상호명만으로 확실한 캡처)는 한도와 상관없이 그대로 읽는다.
- 한 장이 일반 오류로 끝나도 다른 장의 결과는 남는다(부분 성공).
"""

from __future__ import annotations

import pytest

from app.services import ai_extractor, billing, capture, extractor

PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
# 규칙만으로 상호명·지역을 확실히 잡는 캡처 글자(AI 보완이 필요 없다).
CONFIDENT_CAPTION = """📍성수동 어니언 성수
서울 성동구 아차산로9길 8
오래된 공장을 고친 카페라 분위기가 좋아요.
시그니처 팡도르 7,000원, 아메리카노 6,000원
주말엔 웨이팅 30분이라 오픈런 추천!"""
AMBIGUOUS_CAPTION = "오늘 다녀온 곳인데 너무 좋아서 또 가고 싶어요. 다음에 또 갈래요 ☕️"


def _headers(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


def _capture(text_hint: str | None = None) -> dict:
    item: dict = {"data_base64": PNG_B64, "mime": "image/png"}
    if text_hint is not None:
        item["text_hint"] = text_hint
    return item


@pytest.fixture()
def vision(monkeypatch):
    """OpenAI를 부르지 않고 비전 호출만 센다. 확실한 캡처 글자는 AI 보완을 부르지 않게 한다."""
    calls: list[str] = []
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)

    def fake_vision(raw, mime, *, tag_vocab=None):
        calls.append(mime)
        return {"name": "성심당", "region": "은행동", "category": "카페"}

    def fake_fields(text, *, name=None, region=None, category=None, candidates=None, timeout=0, tag_vocab=None):
        calls.append("text")
        return {"name": "성심당", "region": "은행동", "category": "카페"}

    def needs_refinement(*, name=None, confidence=None, accuracy=None, text=None, **kwargs):
        return "어니언" not in (text or "")

    monkeypatch.setattr(ai_extractor, "extract_fields_from_image", fake_vision)
    monkeypatch.setattr(ai_extractor, "extract_fields", fake_fields)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", needs_refinement)
    return calls


def _use_up_limit(client, session) -> None:
    """무료 AI 분석 1회를 실제로 쓴다(애매한 캡션 → AI 보완)."""
    response = client.post("/api/places/extract", json={"text": AMBIGUOUS_CAPTION}, headers=_headers(session))
    assert response.status_code == 200, response.text


def _quota(client, session) -> dict:
    return client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]


def test_mixed_batch_at_limit_keeps_rules_only_capture_and_signals_quota(client, login, vision, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    _use_up_limit(client, session)
    assert _quota(client, session)["remaining"] == 0
    vision.clear()

    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(), _capture(CONFIDENT_CAPTION)]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()

    # 한도 신호가 응답에 실려 온다(앱의 AiQuotaSheet가 이 값으로 뜬다).
    assert body["ai_limit"]["code"] == "ai_daily_limit_reached"
    assert body["ai_limit"]["remaining"] == 0
    assert body["ai_limit"]["resets_at"].endswith("+09:00")

    # AI가 필요한 캡처: 빈 카드 + 한도 안내(앱에서 상호명을 채우면 저장된다).
    ai_item = body["items"][0]
    assert ai_item["ai_limited"] is True
    assert ai_item["has_name"] is False
    assert capture.AI_LIMIT_HINT in ai_item["warnings"]

    # AI가 필요 없는 캡처: 한도와 상관없이 그대로 읽혔다.
    rules_item = body["items"][1]
    assert rules_item["has_name"] is True
    assert rules_item["draft"]["name"] == "어니언 성수"
    assert "ai_limited" not in rules_item
    assert capture.AI_LIMIT_HINT not in rules_item["warnings"]

    # 막힌 캡처는 OpenAI를 부르지도, 횟수를 더 쓰지도 않는다.
    assert vision == []
    assert _quota(client, session)["used"] == 1


def test_batch_without_ai_needs_is_unaffected_by_limit(client, login, vision, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    _use_up_limit(client, session)

    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(CONFIDENT_CAPTION)]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "ai_limit" not in body
    assert body["named_count"] == 1


def test_batch_under_limit_has_no_quota_signal(client, login, vision):
    session = login()
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(), _capture(CONFIDENT_CAPTION)]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "ai_limit" not in body
    assert body["items"][0]["has_name"] is True  # 비전으로 읽었다
    assert body["items"][1]["has_name"] is True


def test_one_photo_error_does_not_discard_other_results(monkeypatch):
    def fake_extract(index, raw, **kwargs):
        if index == 0:
            raise RuntimeError("vision timeout")
        return {
            "index": index,
            "has_name": True,
            "draft": {"name": "성심당"},
            "warnings": [],
            "needs_review": [],
            "text_source": "text_hint",
        }

    monkeypatch.setattr(capture, "extract_capture", fake_extract)
    items = capture.extract_capture_batch([{"index": 0, "raw": b"x"}, {"index": 1, "raw": b"y"}])
    assert [item["index"] for item in items] == [0, 1]
    assert items[0]["has_name"] is False
    assert items[1]["draft"]["name"] == "성심당"
    assert items.ai_limit is None


def test_batch_reports_limit_even_when_no_capture_can_be_read(client, login, vision, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    _use_up_limit(client, session)

    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(), _capture()]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ai_limit"]["code"] == "ai_daily_limit_reached"
    assert body["named_count"] == 0
    assert [item["ai_limited"] for item in body["items"]] == [True, True]


def test_quota_error_raised_by_gate_is_not_swallowed(monkeypatch):
    """게이트가 한도 오류를 올리면 빈 카드로 삼키지 않고 배치의 ai_limit으로 올라온다."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    error = billing.AIQuotaExceeded({"remaining": 0, "resets_at": "2026-12-08T00:00:00+09:00"})

    def gate():
        raise error

    items = capture.extract_capture_batch(
        [{"index": 0, "raw": b"x", "mime": "image/png"}],
        before_ai=gate,
    )
    assert items.ai_limit is not None
    assert items.ai_limit["code"] == "ai_daily_limit_reached"
    assert items.ai_limit["remaining"] == 0
    assert items[0]["ai_limited"] is True
    assert capture.AI_LIMIT_HINT in items[0]["warnings"]

