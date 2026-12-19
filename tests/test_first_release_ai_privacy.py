"""The first-release build never sends generative input outside the server."""

from unittest.mock import Mock

from app import http_retry
from app.services import ai_extractor, capture, extractor, geocode

CAPTION = "📍성수동 어니언 성수\n서울 성동구 성수이로 78\n오래된 공장을 고친 카페예요."


def test_openai_privacy_gate_ignores_a_configured_key(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-test-only")
    provider = Mock(side_effect=AssertionError("OpenAI call forbidden"))
    monkeypatch.setattr(http_retry, "post_with_retry", provider)

    assert not ai_extractor.available(allow_network=True)
    assert ai_extractor.extract_fields("합성 본문") is None
    assert ai_extractor.extract_fields_from_image(b"synthetic-capture") is None
    provider.assert_not_called()


def test_release_rules_and_capture_fallback_do_not_charge_ai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-test-only")
    monkeypatch.setenv("GEOCODE_OFFLINE", "1")
    monkeypatch.setattr(geocode, "search_places", lambda *a, **kw: {"items": [], "warnings": []})
    provider = Mock(side_effect=AssertionError("OpenAI call forbidden"))
    monkeypatch.setattr(http_retry, "post_with_retry", provider)
    charge = Mock(side_effect=AssertionError("AI quota should not be touched"))

    result = extractor.extract_place(text=CAPTION, allow_network=True, allow_ai=True, before_ai=charge)
    assert result["draft"]["name"] != "이름 미확인"
    assert "성수이로 78" in result["draft"]["address"]
    result = capture.extract_capture(0, b"synthetic-capture", text_hint=CAPTION, before_ai=charge)
    assert result["text_source"] == "text_hint"

    monkeypatch.setattr(capture, "read_text", lambda *a, **kw: CAPTION)
    result = capture.extract_capture(1, b"synthetic-capture", allow_network=True, before_ai=charge)
    assert result["text_source"] == "ocr"
    assert result["draft"]["name"]

    monkeypatch.setattr(capture, "read_text", lambda *a, **kw: None)
    result = capture.extract_capture(2, b"synthetic-capture", allow_network=True, before_ai=charge)
    assert result["text_source"] == "none"
    assert not result["draft"]["name"]
    assert "name" in result["needs_review"]
    charge.assert_not_called()
    provider.assert_not_called()
