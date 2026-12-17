"""10차 A·B·C — 핸들 상호명 후보, 다른 지점 주소 가드, 술집·동네 규칙.

오프라인 근거는 `work/5차/image-shrink-set/results/r1~r3.json`(2026-12-18 실측)이고,
여기서는 규칙이 그 근거대로 동작하는지만 고정한다(실서버 재측정은 승인 뒤 별도).
"""

from __future__ import annotations

from app.services import ai_extractor, capture, handle_names


# --------------------------------------------------------------------------- #
# A. 핸들 → 상호명 후보
# --------------------------------------------------------------------------- #
def test_hangul_handle_becomes_candidate():
    found = handle_names.handle_name_candidate("@성수온실성수본점_34")
    assert found is not None
    assert found["candidate"] == "성수온실성수본점"
    assert found["source"] == "handle"


def test_handle_trailing_number_and_region_suffix_are_stripped():
    assert handle_names.handle_name_candidate("@카페온도_seoul")["candidate"] == "카페온도"
    assert handle_names.handle_name_candidate("@을지작업장.12")["candidate"] == "을지작업장"


def test_latin_personal_handles_are_not_candidates():
    """실측: 같은 80곳의 실제 계정 핸들 80개가 모두 사람 아이디였다(한글 상호명 0건)."""
    for handle in ("coco._records", "jack__foodie", "_plan_book", "hungryn_", "my_season___"):
        assert handle_names.handle_name_candidate(handle) is None


def test_handle_candidate_needs_two_characters():
    assert handle_names.handle_name_candidate("@a_1") is None
    assert handle_names.handle_name_candidate("@") is None
    assert handle_names.handle_name_candidate(None) is None


def test_body_name_wins_over_handle(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda raw, mime, tag_vocab=None: {"name": "어니언 성수", "region": "성수동", "handle": "@성수온실_34"},
    )
    monkeypatch.setattr(ai_extractor, "match_place", lambda *args, **kwargs: None)
    item = capture.extract_capture(0, b"\x89PNG", mime="image/png")
    assert item["draft"]["name"] == "어니언 성수"
    assert item["name_source"] == "image"
    assert "name" not in item["needs_review"]


def test_handle_fills_empty_name_as_needs_review(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda raw, mime, tag_vocab=None: {"name": None, "region": "성수동", "handle": "@성수온실_34"},
    )
    monkeypatch.setattr(ai_extractor, "match_place", lambda *args, **kwargs: None)
    item = capture.extract_capture(0, b"\x89PNG", mime="image/png")
    assert item["draft"]["name"] == "성수온실"
    assert item["name_source"] == "handle"
    assert item["draft"]["name_candidate"] is True
    assert "name" in item["needs_review"]
    assert capture.HANDLE_CANDIDATE_HINT in item["warnings"]


# --------------------------------------------------------------------------- #
# B. 다른 지점 주소 오부착 가드
# --------------------------------------------------------------------------- #
def test_addresses_agree_rejects_other_branch():
    assert ai_extractor.addresses_agree("서울 마포구 연희로1길 45-6", "울산 울주군 삼동면 대암둔기로 197") is False
    assert ai_extractor.addresses_agree("서울 성동구 연무장길 39", "서울 마포구 월드컵로15길 27") is False


def test_addresses_agree_accepts_same_road_number_and_floor_difference():
    assert ai_extractor.addresses_agree("서울 성동구 연무장길 39 1층", "서울 성동구 연무장길 39") is True


def test_addresses_agree_says_unknown_for_jibun_vs_road():
    """도로명↔지번은 비교할 수 없다 — 모르는 것을 '틀렸다'로 내리지 않는다."""
    assert ai_extractor.addresses_agree("원당동 1030-12", "부산 부산진구 동천로 116") is None
    assert ai_extractor.addresses_agree("용현동 622-11", "용현동 622-11") is True


def test_merge_keeps_image_address_and_records_search_address_as_candidate():
    draft: dict = {"name": "고스트블랙", "region": "연남동", "address": None}
    fields = {"name": "고스트블랙", "region": "연남동", "address": "서울 마포구 연희로1길 45-6"}
    matched = {
        "lat": 35.6, "lng": 129.3, "road_address": "울산 울주군 삼동면 대암둔기로 197",
        "address": "울산 울주군 삼동면 대암둔기로 197", "place_url": "https://place.map.kakao.com/999",
    }
    ai_extractor.merge_into_draft(draft, fields, matched=matched)
    assert draft["address"] == "서울 마포구 연희로1길 45-6"
    assert draft["address_source"] == "image"
    assert draft["address_candidate"] == "울산 울주군 삼동면 대암둔기로 197"
    # 좌표는 검색 결과를 그대로 쓴다(주소와 별개).
    assert draft["lat"] == 35.6


def test_capture_marks_address_needs_review_when_image_has_none(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda raw, mime, tag_vocab=None: {"name": "남산요이", "region": "용산"},
    )
    monkeypatch.setattr(
        ai_extractor,
        "match_place",
        lambda *args, **kwargs: {
            "lat": 37.5, "lng": 127.0, "road_address": "서울 중구 다산로29길 15",
            "place_url": "https://place.map.kakao.com/1",
        },
    )
    item = capture.extract_capture(0, b"\x89PNG", mime="image/png")
    assert item["draft"]["address"] == "서울 중구 다산로29길 15"
    assert item["address_source"] == "search"
    assert "address" in item["needs_review"]


def test_capture_keeps_image_address_when_search_disagrees(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda raw, mime, tag_vocab=None: {
            "name": "오무스", "region": "성수동", "address": "서울 성동구 연무장길 39",
        },
    )
    monkeypatch.setattr(
        ai_extractor,
        "match_place",
        lambda *args, **kwargs: {
            "lat": 37.5, "lng": 126.9, "road_address": "서울 마포구 월드컵로15길 27",
            "place_url": "https://place.map.kakao.com/2",
        },
    )
    item = capture.extract_capture(0, b"\x89PNG", mime="image/png")
    assert item["draft"]["address"] == "서울 성동구 연무장길 39"
    assert item["address_candidate"] == "서울 마포구 월드컵로15길 27"
    assert "address" in item["needs_review"]
    assert capture.ADDRESS_CANDIDATE_HINT in item["warnings"]


def test_capture_leaves_supported_address_confirmed(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda raw, mime, tag_vocab=None: {
            "name": "성심당 본점", "region": "은행동", "address": "대전 중구 대종로480번길 15",
        },
    )
    monkeypatch.setattr(
        ai_extractor,
        "match_place",
        lambda *args, **kwargs: {
            "lat": 36.3, "lng": 127.4, "road_address": "대전 중구 대종로480번길 15",
            "place_url": "https://place.map.kakao.com/3",
        },
    )
    item = capture.extract_capture(0, b"\x89PNG", mime="image/png")
    assert item["draft"]["address"] == "대전 중구 대종로480번길 15"
    assert item["address_source"] == "image+search"
    assert "address" not in item["needs_review"]


# --------------------------------------------------------------------------- #
# C. 술집 분류·동네 단위
# --------------------------------------------------------------------------- #
def test_pub_aliases_cover_korean_bar_words():
    for word in ("이자카야", "포차", "호프", "주점", "펍", "사케바", "하이볼", "야장"):
        assert ai_extractor._clean_category(word) == "술집", word


def test_prompt_asks_for_bar_signals_and_smallest_region_unit():
    prompt = ai_extractor.SYSTEM_PROMPT
    assert "이자카야" in prompt and "포차" in prompt and "하이볼" in prompt
    assert "가장 작은 단위" in prompt and "은행동" in prompt
    # 화면에 보이는 주소만 옮기라고 못 박는다(지도 검색 추측 금지).
    assert "화면·글에 보이는 글자만" in prompt


def test_legacy_bar_word_is_not_confused_with_syllables():
    """한 글자 `바`는 조각과 같을 때만 술집이다(쿠바·바다·바닐라 오분류 방지)."""
    assert ai_extractor._clean_category("쿠바 스타일") != "술집"
    assert ai_extractor._clean_category("바") == "술집"
