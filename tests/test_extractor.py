"""추출기 단위 테스트 (한국어 인스타 캡션 위주)."""

from __future__ import annotations

import json
from urllib.parse import quote

import pytest

from app.services import extractor


def test_menu_prices_keep_thousands_separator_and_ignore_promotions():
    menus = extractor._menus_from("할인 쿠폰 3,000원\n대표 메뉴: 일리 라떼 6,500 / 청포도 에이드 7,000원")
    assert {menu['name']: menu['price'] for menu in menus} == {"일리 라떼": 6500, "청포도 에이드": 7000}


def test_post_menus_exclude_unpriced_and_conflicting_prices():
    text = "메뉴: 레몬 사이다 5,000원 / 아메리카노 / 세트 12,000원부터\n라떼 6,000원\n라떼 7,000원"
    assert extractor._menus_from(text, priced_only=True) == [{"name": "레몬 사이다", "price": 5000}]


@pytest.mark.parametrize(("short", "full", "platform", "key"), [
    ("https://kko.to/sample", "https://place.map.kakao.com/1234", "kakao_map", "kakao:1234"),
    ("https://naver.me/sample", "https://map.naver.com/p/entry/place/1234", "naver_map", "naver:1234"),
])
def test_map_short_link_resolves_place_on_the_same_platform(short, full, platform, key):
    result = extractor.extract_place(
        url=short, text="📍성수동 모퉁이 카페", allow_network=False,
        fetcher=lambda _: {"ok": True, "final_url": full},
        searcher=lambda *args, **kwargs: {"items": []},
    )
    assert result["source_platform"] == platform
    assert result["draft"]["source_url"] == full
    assert result["draft"]["provider_place_id"] == key


@pytest.mark.parametrize("case", ["confirmed", "wrong_branch", "ambiguous"])
def test_naver_search_share_confirms_name_and_street_number_together(case):
    address = "대전 대덕구 덕암로 247"
    query = f"뜰에식당 {address}"
    url = f"https://map.naver.com/p/search/{quote(query)}"
    place = {"name": "뜰에식당", "road_address": "대전광역시 대덕구 덕암로 247",
             "lat": 36.442, "lng": 127.423, "precision": "exact", "source": "naver",
             "place_url": "https://m.place.naver.com/restaurant/16069976/home"}
    other = {**place, "road_address": address.replace("247", "249"), "place_url": "https://map.naver.com/p/entry/place/2"}

    def search(requested, **_):
        assert requested == query
        if case == "wrong_branch":
            return {"items": [other]}
        if case == "ambiguous":
            return {"items": [place, {**other, "road_address": address}]}
        return {"items": [other, place]}

    def fetch(_):
        pytest.fail("주소가 포함된 검색 링크는 네이버 웹 페이지를 읽을 필요가 없다")

    result = extractor.extract_place(url=url, fetcher=fetch, searcher=search, allow_network=False)
    draft = result["draft"]
    assert draft["name"] == "뜰에식당" and draft["address"] == address
    assert draft["menus"] == []
    assert result["signals"]["auto_save_match"] is (case == "confirmed")
    assert draft["provider_place_id"] == ("naver:16069976" if case == "confirmed" else None)
    assert draft["coord_accuracy"] == ("exact" if case == "confirmed" else None)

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
    assert draft["category"] == "카페"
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
    assert draft["category"] == "술집"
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


@pytest.mark.parametrize(("page_url", "reason", "expected"), [
    ("https://www.instagram.com/p/Example1/", "thin_meta", "instagram_structured"),
    ("https://www.instagram.com/p/WrongPost/", "thin_meta", "instagram_blocked"),
    ("https://www.instagram.com/p/Example1/", "login_wall", "instagram_blocked"),
])
def test_instagram_public_structured_caption_belongs_to_shared_post(page_url, reason, expected):
    address = "서울 성동구 아차산로9길 8"
    payload = json.dumps({
        "@type": "SocialMediaPosting", "url": page_url,
        "articleBody": f"📍 어니언 성수\n주소: {address}\n메뉴: 팡도르 7,000원",
    })
    result = extractor.extract_place(
        url="https://www.instagram.com/p/Example1/", allow_network=False,
        fetcher=lambda _: {"ok": False, "reason": reason, "html": f'<script type="application/ld+json">{payload}</script>'},
    )
    assert result["signals"]["fetched_source"] == expected
    if expected == "instagram_structured":
        assert result["draft"]["address"] == address
    else:
        assert result["draft"]["address"] is None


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


# --------------------------------------------------------------------------- #
# 인스타 링크 정규화
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "raw,expected",
    [
        (
            "https://www.instagram.com/p/Cabc123/?igsh=MWpx&utm_source=ig_web_copy_link",
            "https://www.instagram.com/p/Cabc123/",
        ),
        ("https://instagram.com/reel/Cxyz789?igsh=abc", "https://www.instagram.com/reel/Cxyz789/"),
        ("https://www.instagram.com/reels/Cxyz789/", "https://www.instagram.com/reel/Cxyz789/"),
        ("https://m.instagram.com/p/Cabc123/", "https://www.instagram.com/p/Cabc123/"),
        ("instagram.com/p/Cabc123", "https://www.instagram.com/p/Cabc123/"),
        ("https://www.instagram.com/p/Cabc123", "https://www.instagram.com/p/Cabc123/"),
        ("https://www.instagram.com/tv/Ctv123/?utm_medium=copy_link", "https://www.instagram.com/tv/Ctv123/"),
    ],
)
def test_normalize_instagram_url(raw, expected):
    assert extractor.normalize_instagram_url(raw) == expected


def test_normalize_url_strips_tracking_for_other_sites():
    assert extractor.normalize_instagram_url("https://blog.naver.com/post/1?utm_source=x&id=2") == (
        "https://blog.naver.com/post/1?id=2"
    )
    assert extractor.normalize_instagram_url("") == ""


def test_extract_stores_normalized_source_url():
    def fetcher(url: str):
        return {
            "ok": True,
            "status": 200,
            "meta": {"og:description": '1,234 likes - 어니언 (@onion) on Instagram: "성수동 어니언 성수 팡도르 7,000원 #데이트"'},
            "html": "",
        }

    result = extractor.extract_place(
        url="https://www.instagram.com/reels/Cabc123/?igsh=xyz", fetcher=fetcher, allow_network=False
    )
    assert result["draft"]["source_url"] == "https://www.instagram.com/reel/Cabc123/"
    assert result["signals"]["is_instagram"] is True


# --------------------------------------------------------------------------- #
# 지하철역·가격대·주소 보강
# --------------------------------------------------------------------------- #
def test_station_and_price_range_are_extracted():
    caption = """📍성수동 어니언 성수
2호선 성수역 3번 출구에서 3분
팡도르 7,000원 / 크림라떼 9,000원
#성수카페 #데이트"""
    result = _extract(text=caption)
    draft = result["draft"]

    assert draft["station"] == "2호선 성수역 3번 출구"
    assert result["signals"]["station_line"] == "2호선"
    assert result["signals"]["station_exit"] == "3번 출구"
    assert draft["price_range"]["min"] == 7000
    assert draft["price_range"]["max"] == 9000
    assert draft["price_range"]["label"] == "7,000~9,000원"


def test_station_ignores_non_station_words():
    draft = _extract(text="📍성수동 어니언 성수\n지역 맛집 무역센터 근처 번역 서비스")["draft"]
    assert draft["station"] is None
    assert draft["price_range"] is None


def test_road_address_with_city_and_district():
    caption = """📍판교 카페 테스트
경기 성남시 분당구 판교역로 235 2층
아메리카노 5,000원"""
    draft = _extract(text=caption)["draft"]
    assert draft["address"] == "경기 성남시 분당구 판교역로 235 2층"
    assert draft["station"] is None  # "판교역로"는 역이 아니다


def test_confidence_breakdown_is_reported():
    signals = _extract(text=MARKER_CAPTION)["signals"]
    breakdown = signals["confidence_breakdown"]
    assert set(breakdown) == {"name", "region", "category", "menus", "tags", "coords", "text_penalty"}
    assert breakdown["name"] > 0
    assert breakdown["text_penalty"] == 1.0
