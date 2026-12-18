"""13차 서버 P0 — 메뉴명 오인 가드 (`용용선생 마라도원 → 직화마라탕` 유형).

12차 A 30개 측정에서 1건(3.3%)이 메뉴 이름을 상호로 확정했다. 캡션 마지막 줄
`✔️직화마라탕 19,900원 / 버터깐풍기 16,900원`이 표지(✔️)로 시작해, 표지 줄을 믿는
규칙(0.95)이 메뉴를 상호로 올린 경우다.

규칙(구름이 승인 조건):
- 이름이 메뉴·레시피 사전 단어와 같고, 메뉴 문맥(가격 줄·대표 메뉴 목록)에서만 나오면
  상호 확정을 취소하고 `needs_review: name`으로 내린다. 캡션에 다른 상호 후보가 있으면
  그 후보를 이름으로 쓰되 역시 확정하지 않는다.
- 반대로 캡션 상호와 지도 상호가 같고 주소까지 맞으면, 메뉴와 같은 이름이어도 실제
  가게일 수 있으므로 확정을 유지한다.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.services import extractor, venue_menus

# 12차 #21 `용용선생 마라도원` 릴스 캡션(측정 당시 source_text 축약본).
CAPTION_MENU_LINE = """드디어 성수에도 상륙한 투도우펀!!🥹 *광고

하.. 진심 투도우펀 사랑하는데..
성수동에서 지금 젤 핫한 마라탕집에서
투도우펀 토핑이 출시됨ㅠ.ㅠ‼️

#용용선생마라도원 #성수동맛집 #마라탕 #투도우펀 #마라탕맛집
✔️서울 성동구 아차산로11길 3
✔️매일 16:00-22:00
✔️직화마라탕 19,900원 / 버터깐풍기 16,900원"""


def _extract(text: str, *, url: str | None = None, searcher=None) -> dict:
    return extractor.extract_place(url=url, text=text, searcher=searcher, allow_network=False, allow_ai=False)


def _place(name: str, address: str, *, precision: str = "exact") -> dict:
    return {
        "items": [
            {
                "name": name,
                "road_address": address,
                "address": address,
                "lat": 37.5440,
                "lng": 127.0590,
                "place_url": "https://place.map.kakao.com/1234567",
                "category": "음식점 > 중식",
                "precision": precision,
            }
        ]
    }


# --------------------------------------------------------------------------- #
# 1. 메뉴명이 상호로 오인된 케이스 — 확정 취소
# --------------------------------------------------------------------------- #


def test_menu_line_is_not_confirmed_as_a_shop_name():
    """`직화마라탕 19,900원`(메뉴 줄)이 상호로 확정되지 않고 확인 필요로 내려간다."""
    result = _extract(CAPTION_MENU_LINE, url="https://www.instagram.com/reel/DbE_tPZTGjg")
    draft = result["draft"]

    assert draft["name"] != "직화마라탕"
    # 캡션의 다른 상호 후보(해시태그)를 이름으로 쓰되, 확정은 하지 않는다.
    assert draft["name"] == "용용선생마라도원"
    assert result["signals"]["name_source"] == "menu_guard"
    assert result["signals"]["menu_name_guard"] == "caption_menu"
    assert result["signals"]["menu_name_replaced_from"] == "직화마라탕"
    assert "name" in result["needs_review"]
    assert extractor.MENU_NAME_WARNING in result["warnings"]
    # 메뉴 줄에서 올라온 이름은 다시 후보로 보여 주지 않는다.
    assert all(candidate["name"] != "직화마라탕" for candidate in result["candidates"])


def test_menu_name_without_another_candidate_is_still_sent_to_review():
    """다른 상호 후보가 없으면 이름은 그대로 두고 확정만 취소한다."""
    text = """성수동에서 제일 핫한 마라탕집

✔️서울 성동구 아차산로11길 3
✔️직화마라탕 19,900원 / 버터깐풍기 16,900원"""
    result = _extract(text)
    draft = result["draft"]

    assert draft["name"] == "직화마라탕"
    assert result["signals"]["menu_name_guard"] == "caption_menu"
    assert result["signals"]["confidence_breakdown"]["name"] <= 0.35 * 0.5
    assert "name" in result["needs_review"]


def test_menu_dictionary_word_with_two_price_lines_is_sent_to_review():
    """캡션 메뉴 목록에 없더라도, 메뉴 사전 단어가 가격 줄 사이에만 있으면 취소한다."""
    text = """여기는 진짜 맛집이에요

마라탕 9,000원
꿔바로우 13,000원
서울 성동구 아차산로11길 3
#성수동맛집 마라탕"""
    result = _extract(text)
    assert result["signals"].get("menu_name_guard") in {"price_line", "menu_dictionary", "caption_menu"}
    assert "name" in result["needs_review"]


# --------------------------------------------------------------------------- #
# 2. 실제 상호가 메뉴명인 케이스 — 확정 유지
# --------------------------------------------------------------------------- #


def test_real_shop_named_like_a_menu_keeps_confirmation():
    """지도 상호·주소가 캡션과 맞으면 메뉴와 같은 이름이어도 실제 가게다."""
    text = """성수동 마라탕 맛집 다녀왔어요

직화마라탕 19,900원 / 버터깐풍기 16,900원
서울 성동구 아차산로11길 3"""
    result = _extract(
        text,
        url="https://map.kakao.com/link/map/직화마라탕,37.5440,127.0590",
        searcher=lambda query, limit=5, **_: _place("직화마라탕", "서울 성동구 아차산로11길 3"),
    )
    draft = result["draft"]

    assert draft["name"] == "직화마라탕"
    assert result["signals"].get("menu_name_guard") is None
    assert "name" not in result["needs_review"]


def test_map_match_at_a_different_address_still_cancels():
    """지도 상호만 같고 주소가 다르면 실제 가게 확인이 아니다 — 확정을 취소한다."""
    text = """성수동 마라탕 맛집 다녀왔어요

직화마라탕 19,900원 / 버터깐풍기 16,900원
서울 성동구 아차산로11길 3"""
    result = _extract(
        text,
        url="https://map.kakao.com/link/map/직화마라탕,37.5440,127.0590",
        searcher=lambda query, limit=5, **_: _place("직화마라탕", "서울 마포구 월드컵북로 88"),
    )
    assert result["signals"].get("menu_name_guard") in {"price_line", "caption_menu"}
    assert "name" in result["needs_review"]


# --------------------------------------------------------------------------- #
# 3. 단위 — 메뉴 문맥 판별과 사전
# --------------------------------------------------------------------------- #


def test_menu_context_only_fires_with_menu_evidence():
    menus = [{"name": "직화마라탕", "price": 19900}]
    assert extractor._menu_context("직화마라탕", "직화마라탕 19,900원", menus) == "caption_menu"
    assert extractor._menu_context("직화마라탕", "직화마라탕 19,900원", []) == "price_line"
    # 메뉴 문맥이 없으면(상호로만 적힌 줄) 가드가 걸리지 않는다.
    assert extractor._menu_context("직화마라탕", "📍직화마라탕 성수점", []) is None
    assert extractor._menu_context("", "", []) is None


def test_menu_lexicon_has_dish_words_but_not_long_tail_names():
    keys = venue_menus.menu_name_keys()
    assert {"마라탕", "김밥", "갈비탕"} <= keys
    assert "직화마라탕" not in keys  # 사전은 요리 이름만 담는다(상호가 아니다)


def test_menu_key_ignores_spacing_and_case():
    assert extractor._menu_key("마라탕 (400g)") == extractor._menu_key("마라탕400g")
    assert extractor._menu_key("직화 마라탕") == "직화마라탕"


# --------------------------------------------------------------------------- #
# 4. 13차 P1 — 여러 곳 목록의 나머지 보기·단계별 시간
# --------------------------------------------------------------------------- #


def test_multi_extract_request_accepts_the_limit_the_app_sends():
    """앱은 12차부터 limit 30으로 보내는데 서버가 8까지만 받아 422가 났다."""
    from app.models import MultiExtractRequest

    assert MultiExtractRequest(url="https://www.instagram.com/reel/x", text="가", limit=30).limit == 30
    with pytest.raises(ValidationError):
        MultiExtractRequest(url="https://www.instagram.com/reel/x", text="가", limit=31)


def test_multi_extract_returns_labels_of_blocks_it_could_not_read():
    """목록에 못 올린 덩어리도 머리줄을 내려 '더 보기'로 볼 수 있게 한다."""
    from app.services import multi_place

    text = "🐓 골목식당\n📍 제주 제주시 중앙로 63-9\n🐖 흑돼지본가\n📍 제주 제주시 관덕로 15"
    result = multi_place.extract_many(None, text, 30)
    assert {"unreadable", "unreadable_count"} <= set(result)
    assert isinstance(result["unreadable"], list)


def test_extract_place_reports_stage_durations():
    """단계별 소요 시간(링크 수집·지도 검색·AI)을 signals 에 남긴다(화면 문구 아님)."""
    result = extractor.extract_place(text="📍어니언 성수 서울 성동구 성수이로 78", allow_network=False, allow_ai=False)
    durations = result["signals"]["durations_ms"]
    assert set(durations) == {"fetch", "map", "ai", "total"}
    assert all(value >= 0 for value in durations.values())
    assert durations["total"] >= durations["map"]
