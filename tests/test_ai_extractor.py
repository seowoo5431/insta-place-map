"""OpenAI 하이브리드 정밀 추출 테스트 (모의 응답 — 실제 네트워크 없음).

- 확실한 캡션은 AI를 부르지 않는다(0원).
- 애매한 캡션만 `gpt-6-luna`가 보완하고, 읽은 이름+지역으로 로컬 검색을 한 번 더 돌린다.
- 키 미설정·타임아웃·오류·깨진 JSON은 규칙 결과로 조용히 폴백한다.
- 캡처는 `text_hint`가 없을 때 비전으로 읽고, 키가 없으면 기존 오프라인 폴백 그대로다.
"""

from __future__ import annotations

import base64
import json

import httpx
import pytest

from app.services import ai_extractor, capture, extractor, geocode

CONFIDENT_CAPTION = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""

AMBIGUOUS_CAPTION = "오늘 다녀온 곳인데 너무 좋아서 또 가고 싶어요. 다음에 또 갈래요 ☕️"

AI_FIELDS = {
    "name": "어니언 성수",
    "region": "성수동",
    "category": "카페",
    "menus": [{"name": "팡도르", "price": 7000}, {"name": "아메리카노", "price": 6000}],
    "summary": "오래된 공장을 고친 성수동 카페",
    "tags": ["데이트", "분위기"],
}

# 1x1 PNG (실제 파일 시그니처 — main._decode_image가 PNG로 인식한다)
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


class FakeResponse:
    def __init__(self, payload=None, status_code: int = 200):
        self.status_code = status_code
        self._payload = payload if payload is not None else {}

    def json(self):
        return self._payload


def openai_payload(fields: dict | None = None, *, content: str | None = None) -> dict:
    text = content if content is not None else json.dumps(fields, ensure_ascii=False)
    return {"choices": [{"message": {"role": "assistant", "content": text}}]}


def patch_openai(monkeypatch, *, fields=None, content=None, status_code=200, exc=None):
    """`httpx.post`를 OpenAI 응답으로 바꾼다. 호출 기록을 돌려준다."""
    calls: list[dict] = []

    def fake_post(url, **kwargs):
        calls.append({"url": url, **kwargs})
        if exc is not None:
            raise exc
        return FakeResponse(openai_payload(fields, content=content), status_code)

    monkeypatch.setattr(httpx, "post", fake_post)
    return calls


def exact_item(name: str = "어니언 성수", place_id: str = "12345") -> dict:
    return {
        "name": name,
        "lat": 37.5446,
        "lng": 127.0559,
        "address": "서울 성동구 성수동2가 271-1",
        "road_address": "서울 성동구 성수이로 78",
        "phone": "02-1234-5678",
        "place_url": f"https://place.map.kakao.com/{place_id}",
        "category": "음식점 > 카페",
        "source": "kakao",
        "precision": "exact",
        "distance": None,
    }


def patch_search(monkeypatch, *, name: str = "어니언 성수", place_id: str = "12345", only_name: str | None = None):
    """`geocode.search_places` 대역. `only_name`이 있으면 그 이름이 든 질의에만 후보를 준다."""
    queries: list[str] = []

    def fake_search(query, *, limit=5, setting=None, allow_network=None, address=None):
        queries.append(query)
        if only_name and only_name not in query:
            return {"query": query, "provider": None, "items": [], "warnings": [], "cached": False}
        return {
            "query": query,
            "provider": "kakao",
            "items": [exact_item(name, place_id)],
            "warnings": [],
            "cached": False,
        }

    monkeypatch.setattr(geocode, "search_places", fake_search)
    return queries


# --------------------------------------------------------------------------- #
# 1) 확실하면 AI 미호출(0원)
# --------------------------------------------------------------------------- #
def test_confident_caption_skips_ai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_search(monkeypatch)

    def fail_post(*_args, **_kwargs):  # pragma: no cover - 호출되면 실패
        raise AssertionError("확실한 캡션에는 AI를 부르면 안 된다")

    monkeypatch.setattr(httpx, "post", fail_post)

    result = extractor.extract_place(text=CONFIDENT_CAPTION, allow_network=True)

    assert result["draft"]["name"] == "어니언 성수"
    assert result["draft"]["coord_accuracy"] == "exact"
    assert result["confidence"] >= ai_extractor.CONFIDENCE_FLOOR
    assert result["signals"]["ai_attempted"] is False
    assert result["signals"]["ai_used"] is False


def test_no_key_skips_ai_without_http(monkeypatch):
    # conftest가 OPENAI_API_KEY를 지운 상태 그대로.
    monkeypatch.setattr(httpx, "post", lambda *_a, **_k: pytest.fail("키가 없으면 HTTP를 부르지 않는다"))
    patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert result["draft"]["name"] == "이름 미확인"
    assert result["signals"]["ai_attempted"] is False
    assert result["signals"]["ai_used"] is False


def test_allow_network_false_skips_ai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    monkeypatch.setattr(httpx, "post", lambda *_a, **_k: pytest.fail("오프라인 모드에서는 AI를 부르지 않는다"))

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=False)

    assert result["signals"]["ai_used"] is False


# --------------------------------------------------------------------------- #
# 2) 애매한 캡션 → AI 보완 + 카카오 매칭
# --------------------------------------------------------------------------- #
def test_ambiguous_caption_refined_by_ai_and_matched(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    calls = patch_openai(monkeypatch, fields=AI_FIELDS)
    queries = patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)
    draft = result["draft"]

    assert len(calls) == 1
    body = calls[0]["json"]
    assert calls[0]["url"] == ai_extractor.OPENAI_URL
    assert calls[0]["timeout"] == 8.0
    assert body["model"] == "gpt-6-luna"
    assert body["response_format"] == {"type": "json_object"}
    assert calls[0]["headers"]["Authorization"] == "Bearer sk-test"

    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert draft["summary"] == "오래된 공장을 고친 성수동 카페"
    assert "데이트" in draft["tags"]
    # 읽은 이름+지역으로 로컬 검색을 한 번 더 → 실제 좌표 exact
    assert "어니언 성수 성수동" in queries
    assert (draft["lat"], draft["lng"]) == (37.5446, 127.0559)
    assert draft["coord_accuracy"] == "exact"
    assert draft["address"] == "서울 성동구 성수이로 78"
    assert draft["canonical_place_key"] == "kakao:12345"
    assert result["signals"]["ai_used"] is True
    assert result["signals"]["ai_model"] == "gpt-6-luna"
    assert result["signals"]["ai_matched_place"] is True
    assert result["signals"]["name_source"] == "ai"
    assert result["confidence"] >= ai_extractor.CONFIDENCE_FLOOR


def test_openai_model_override(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    monkeypatch.setenv("OPENAI_MODEL", "gpt-6-luna-2024-07-18")
    calls = patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert calls[0]["json"]["store"] is False
    assert calls[0]["json"]["model"] == "gpt-6-luna-2024-07-18"
    assert result["signals"]["ai_model"] == "gpt-6-luna-2024-07-18"


def test_ai_autosave_needs_published_name_and_matching_address(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    address = "주소: 서울 성동구 성수이로 78"
    unsupported = extractor.extract_place(text=f"디저트가 맛있어요\n{address}", allow_network=True)
    assert unsupported["signals"]["auto_save_match"] is False
    supported = extractor.extract_place(text=f"어니언 성수에서 빵을 먹었어요\n{address}", allow_network=True)
    assert supported["signals"]["auto_save_match"] is True


def test_ai_fields_are_validated(monkeypatch):
    """모델이 이상한 값을 줘도 6가지 카테고리·태그 사전·가격 범위 안으로 접는다."""
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(
        monkeypatch,
        fields={
            "name": "  '어니언 성수'  ",
            "region": "성수",
            "category": "디저트",
            "menus": [{"name": "팡도르", "price": "7,000원"}, {"name": "", "price": 1}],
            "summary": "  공장을 고친 카페  ",
            "tags": ["데이트", "없는태그", "#커피"],
        },
    )
    patch_search(monkeypatch, only_name="어니언")

    draft = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)["draft"]

    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"  # 디저트 → 카페
    assert draft["menus"] == [{"name": "팡도르", "price": 7000}]
    assert draft["tags"] == ["데이트", "커피"]  # 사전 밖 태그는 버린다


# --------------------------------------------------------------------------- #
# 3) 키 없음·타임아웃·오류·깨진 JSON → 규칙 결과 그대로
# --------------------------------------------------------------------------- #
def test_ai_timeout_falls_back(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, exc=httpx.TimeoutException("timed out"))
    patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert result["draft"]["name"] == "이름 미확인"
    assert result["signals"]["ai_attempted"] is True
    assert result["signals"]["ai_used"] is False
    assert result["draft"]["coord_accuracy"] in (None, "approx")


def test_ai_http_error_falls_back(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, fields=AI_FIELDS, status_code=429)
    patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert result["signals"]["ai_attempted"] is True
    assert result["signals"]["ai_used"] is False
    assert result["draft"]["name"] == "이름 미확인"


def test_ai_broken_json_falls_back(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, content="이건 JSON이 아니에요")
    patch_search(monkeypatch, only_name="어니언")

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert result["signals"]["ai_used"] is False
    assert result["draft"]["name"] == "이름 미확인"


def test_ai_but_no_place_match_keeps_rule_coords(monkeypatch):
    """AI가 이름을 읽어도 로컬 검색이 비면 좌표는 규칙 결과(approx) 그대로 둔다."""
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="없는가게")  # 어떤 질의에도 후보 없음

    result = extractor.extract_place(text=AMBIGUOUS_CAPTION, allow_network=True)

    assert result["draft"]["name"] == "어니언 성수"
    assert result["draft"]["coord_accuracy"] in (None, "approx")
    assert result["signals"]["ai_matched_place"] is False


def test_needs_refinement_matrix():
    assert ai_extractor.needs_refinement(name="어니언", confidence=0.9, accuracy="exact", text="본문") is False
    assert ai_extractor.needs_refinement(name="이름 미확인", confidence=0.9, accuracy="exact", text="본문") is True
    assert ai_extractor.needs_refinement(name="어니언", confidence=0.6, accuracy="exact", text="본문") is True
    assert ai_extractor.needs_refinement(name="어니언", confidence=0.9, accuracy="approx", text="본문") is True
    assert ai_extractor.needs_refinement(name="어니언", confidence=0.9, accuracy="exact", text="") is False


# --------------------------------------------------------------------------- #
# 4) 캡처 비전 읽기
# --------------------------------------------------------------------------- #
def test_capture_vision_extracts_and_matches(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    calls = patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    item = capture.extract_capture(0, PNG_BYTES, mime="image/png", allow_network=True)

    assert len(calls) == 1
    assert calls[0]["json"]["store"] is False
    content = calls[0]["json"]["messages"][1]["content"]
    image_part = next(part for part in content if part.get("type") == "image_url")
    assert image_part["image_url"]["url"].startswith("data:image/png;base64,")

    assert item["text_source"] == "vision"
    assert item["has_name"] is True
    draft = item["draft"]
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert draft["coord_accuracy"] == "exact"
    assert draft["canonical_place_key"] == "kakao:12345"
    assert draft["source_label"] == "캡처"
    # 비전이 읽은 뒤에는 extractor가 AI를 또 부르지 않는다.
    assert len(calls) == 1


def test_capture_without_key_keeps_offline_fallback(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *_a, **_k: pytest.fail("키가 없으면 비전 호출 없음"))

    item = capture.extract_capture(0, PNG_BYTES, mime="image/png", allow_network=True)

    assert item["text_source"] == "none"
    assert item["has_name"] is False
    assert item["draft"]["name"] is None
    assert capture.OCR_UNAVAILABLE_HINT in item["warnings"]


def test_capture_text_hint_skips_vision(monkeypatch):
    """`text_hint`가 있으면 이미지를 보내지 않는다(텍스트 보완 AI 호출은 별개)."""
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    calls = patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    item = capture.extract_capture(
        0, PNG_BYTES, text_hint="📍성수동 어니언 성수\n팡도르 7,000원", mime="image/png", allow_network=True
    )

    assert item["text_source"] == "text_hint"
    assert item["draft"]["name"] == "어니언 성수"
    for call in calls:
        for message in call["json"]["messages"]:
            content = message.get("content")
            assert not isinstance(content, list) or not any(part.get("type") == "image_url" for part in content)


def test_capture_vision_name_missing_leaves_name_empty(monkeypatch):
    """동네·메뉴만 읽었으면 상호명은 앱에서 채우게 비워 둔다(`성수동`이 이름이 되면 안 된다)."""
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(
        monkeypatch,
        fields={"name": None, "region": "성수동", "category": "카페", "menus": [{"name": "팡도르", "price": 7000}],
                "summary": None, "tags": ["데이트"]},
    )
    patch_search(monkeypatch)

    item = capture.extract_capture(0, PNG_BYTES, mime="image/png", allow_network=True)

    assert item["draft"]["name"] is None
    assert item["draft"]["region"] == "성수동"
    assert item["has_name"] is False
    assert "name" in item["needs_review"]


# --------------------------------------------------------------------------- #
# 5) API 통합 — /api/places/extract · /api/places/extract-captures
# --------------------------------------------------------------------------- #
def test_api_extract_uses_ai_for_ambiguous_caption(client, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    calls = patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    response = client.post("/api/places/extract", json={"text": AMBIGUOUS_CAPTION})

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["draft"]["name"] == "어니언 성수"
    assert data["draft"]["coord_accuracy"] == "exact"
    assert data["signals"]["ai_used"] is True
    assert len(calls) == 1


def test_api_extract_captures_reports_vision_provider(client, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "_third_party_analysis_enabled", lambda: True)
    patch_openai(monkeypatch, fields=AI_FIELDS)
    patch_search(monkeypatch, only_name="어니언")

    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": base64.b64encode(PNG_BYTES).decode(), "mime": "image/png"}]},
    )

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["provider"] == "openai_vision"
    assert data["named_count"] == 1
    assert data["items"][0]["text_source"] == "vision"
    assert data["items"][0]["draft"]["name"] == "어니언 성수"


def test_api_extract_captures_without_key_offline(client, monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *_a, **_k: pytest.fail("키가 없으면 비전 호출 없음"))

    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": base64.b64encode(PNG_BYTES).decode(), "mime": "image/png"}]},
    )

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["provider"] == "offline_rules"
    assert data["items"][0]["text_source"] == "none"
    assert capture.OCR_UNAVAILABLE_HINT in data["warnings"]

