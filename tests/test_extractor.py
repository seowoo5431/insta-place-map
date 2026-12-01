"""추출기 단위 테스트 (한국어 인스타 캡션 위주)."""

from __future__ import annotations

import pytest

from app.services import extractor

MARKER_CAPTION = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""

BRACKET_CAPTION = """[연남동] 카페 노티드
줄 서서 먹는 도넛 맛집. 우유 생크림 도넛 4,500원
혼자 가도 좋아요. #디저트 #가성비"""

QUOTE_CAPTION = """요즘 핫한 성수동 신상 카페 다녀왔어요 ☕️
바로 '카페 할아버지공장'인데요, 크림라떼 6,500원이 시그니처예요.
주소는 서울 성동구 성수이로 78 이에요.
#성수동카페 #데이트코스"""

LABEL_CAPTION = """가게명: 을지로 장수맥주
을지로 노포 골목 안 조용한 술집입니다.
수제 맥주 9,000원, 감자튀김 8,000원
#을지로 #술집 #야식"""


def _extract(text=None, url=None, fetcher=None):
    return extractor.extract_place(text=text, url=url, fetcher=fetcher, allow_network=False)


def test_marker_name_and_region():
    result = _extract(text=MARKER_CAPTION)
    draft = result["draft"]
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert result["signals"]["name_source"] == "marker"
    assert result["confidence"] >= 0.8
    assert result["seek_text"] is False


def test_menus_with_prices():
    draft = _extract(text=MARKER_CAPTION)["draft"]
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert {"name": "아메리카노", "price": 6000} in draft["menus"]


def test_bracket_region_and_dessert_category():
    draft = _extract(text=BRACKET_CAPTION)["draft"]
    assert draft["name"] == "카페 노티드"
    assert draft["region"] == "연남동"
    assert draft["category"] == "디저트"
    assert "디저트" in draft["tags"]
    assert "혼밥" in draft["tags"]  # "혼자 가도 좋아요"


def test_quoted_name_and_address():
    draft = _extract(text=QUOTE_CAPTION)["draft"]
    assert draft["name"] == "카페 할아버지공장"
    assert draft["region"] == "성수동"
    assert draft["address"] == "서울 성동구 성수이로 78"
    assert draft["coord_accuracy"] == "approx"
    assert draft["lat"] and draft["lng"]


def test_label_name_and_bar_category():
    draft = _extract(text=LABEL_CAPTION)["draft"]
    assert draft["name"] == "을지로 장수맥주"
    assert draft["category"] == "바"
    assert "술집" in draft["tags"]


def test_tags_are_restricted_to_vocabulary():
    draft = _extract(text="#핫플 #인스타감성 #데이트 " + MARKER_CAPTION)["draft"]
    assert set(draft["tags"]) <= set(extractor.TAG_VOCAB)
    assert len(draft["tags"]) <= 5


def test_empty_input_returns_low_confidence():
    result = _extract(text="")
    assert result["seek_text"] is True
    assert result["confidence"] < 0.3
    assert "name" in result["needs_review"]


def test_instagram_og_description_is_used():
    og = (
        "1,234 likes, 56 comments - 어니언 (@onion) on Instagram: "
        '"성수동 어니언 성수 오늘도 팡도르 7,000원 #성수카페 #데이트"'
    )

    def fetcher(url: str):
        return {"ok": True, "status": 200, "meta": {"og:title": "어니언", "og:description": og}, "html": ""}

    result = extractor.extract_place(url="https://www.instagram.com/p/Cabc123/", fetcher=fetcher, allow_network=False)
    assert result["signals"]["fetched_source"] == "instagram_og"
    assert result["draft"]["name"] == "어니언 성수"
    assert result["draft"]["source_url"].startswith("https://www.instagram.com/")


def test_login_wall_falls_back_with_warning():
    result = _extract(url="https://www.instagram.com/p/Cabc123/")
    assert result["signals"]["fetched_source"] == "instagram_blocked"
    assert result["seek_text"] is True
    assert any("캡션" in warning for warning in result["warnings"])


def test_url_plus_caption_prefers_caption():
    def fetcher(url: str):
        return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": ""}

    result = extractor.extract_place(
        url="https://www.instagram.com/p/Cabc123/", text=MARKER_CAPTION, fetcher=fetcher, allow_network=False
    )
    assert result["draft"]["name"] == "어니언 성수"
    assert result["seek_text"] is False


def test_phone_numbers_are_not_menus():
    draft = _extract(text="카페 테스트\n문의 010-1234-5678\n아메리카노 4,500원")["draft"]
    names = [item["name"] for item in draft["menus"]]
    assert names == ["아메리카노"]


@pytest.mark.parametrize(
    "region,expected",
    [("성수", "성수동"), ("성수동", "성수동"), ("[연남동]", "연남동"), ("해운대", "해운대")],
)
def test_region_normalization(region, expected):
    assert extractor.normalize_region(region) == expected
