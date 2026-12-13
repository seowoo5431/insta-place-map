"""주소 역검색(주소만 있는 인스타 글 → 상호) 안전 규칙.

실서버 신규 100건(2026-12-13, `sample_100_v4.json`)에서 주소로 상호를 찾던 자리가
같은 건물의 다른 업체를 덮어썼다(`돌격꽃게장 달성점` → `유미게장`). 그 자리를 고치면서
얻은 규칙을 실제 표본 그대로 회귀 테스트로 둔다.

- 전남·광주 통합 특별시 표기와 행정구역 개편(인천 중구→영종구)을 같은 건물로 본다.
- 같은 주소에 가게가 하나뿐이거나, 여럿이면 본문 키워드가 한 곳만 가리킬 때만 채택한다.
- 모호하면 상호를 덮지 않고 후보로만 남긴다.
"""

from __future__ import annotations

import pytest

from app.services import extractor

PLACE = {
    "name": "오징어청춘 광주상무점",
    "road_address": "전남광주통합특별시 서구 시청로56번길 17",
    "address": "전남광주통합특별시 서구 치평동 1228-5",
    "lat": 35.1521,
    "lng": 126.8431,
    "place_url": "http://place.map.kakao.com/2010190972",
    "category": "음식점 > 한식",
    "category_group": "맛집",
}


def _place(name, road, *, group="맛집", url="http://place.map.kakao.com/1", address=None, **extra):
    return {
        "name": name,
        "road_address": road,
        "address": address or road,
        "lat": 35.1,
        "lng": 126.9,
        "place_url": url,
        "category_group": group,
        "category": "음식점 > 한식" if group == "맛집" else group,
        **extra,
    }


def _extract(caption: str, places: list[dict], *, allow_ai: bool = False) -> dict:
    def stub_fetcher(_url, *, follow_redirects=True):
        return {"ok": False, "meta": {}, "html": "", "reason": "thin_meta"}

    def stub_searcher(_query=None, *, limit=5, **_kwargs):
        return {"items": list(places)}

    def stub_oembed(_url):
        return {"ok": True, "title": caption, "thumbnail_url": None}

    return extractor.extract_place(
        url="https://www.instagram.com/p/abc123/",
        text="",
        fetcher=stub_fetcher,
        searcher=stub_searcher,
        instagram_oembed_fetcher=stub_oembed,
        allow_ai=allow_ai,
    )


# --------------------------------------------------------------------------- #
# 1) 주소 비교 — 통합 특별시·행정구역 개편
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("cited", "match"),
    [
        # 캡션 `광주 서구 …`, 카카오 `전남광주통합특별시 서구 …`
        ("광주 서구 시청로56번길 17 1층", {"road_address": "전남광주통합특별시 서구 시청로56번길 17"}),
        ("전남 담양군 담양읍 객사2길 15-71", {"road_address": "전남광주통합특별시 담양군 담양읍 객사2길 15-71"}),
        # 행정구역 이름이 바뀐 같은 도로·번지(인천 중구→영종구, 서구→검단구)
        ("인천 중구 영종대로162번길 20", {"road_address": "인천 영종구 영종대로162번길 20"}),
        ("인천 서구 서로3로 198", {"road_address": "인천 검단구 서로3로 198"}),
    ],
)
def test_changed_sido_and_district_names_are_the_same_building(cited, match):
    assert extractor.matches_place_address(cited, match) is True


@pytest.mark.parametrize(
    ("cited", "match"),
    [
        ("인천 중구 영종대로162번길 20", {"road_address": "인천 영종구 영종대로162번길 21"}),
        ("인천 중구 영종대로162번길 20", {"road_address": "부산 중구 영종대로162번길 20"}),
        ("서울 성동구 성수이로 78", {"road_address": "서울 성동구 성수이로 79"}),
    ],
)
def test_other_building_or_other_city_still_conflicts(cited, match):
    assert extractor.matches_place_address(cited, match) is False


# --------------------------------------------------------------------------- #
# 2) place_from_address — 확실할 때만 채택
# --------------------------------------------------------------------------- #
ADDRESS = "광주 서구 시청로56번길 17 1층"


def test_single_shop_at_address_is_adopted():
    chosen, others = extractor.place_from_address(ADDRESS, lambda q, limit=5, **_: {"items": [PLACE]})
    assert chosen is PLACE
    assert others == []


def test_several_shops_at_address_are_not_forced():
    """같은 주소에 가게가 둘이면 고르지 않는다 — `돌격꽃게장 달성점`→`유미게장` 오탐 자리."""
    other = _place("인쌩맥주 광주시청로점", PLACE["road_address"], group="술집")
    chosen, others = extractor.place_from_address(
        ADDRESS, lambda q, limit=5, **_: {"items": [PLACE, other]}
    )
    assert chosen is None
    assert {item["name"] for item in others} == {"오징어청춘 광주상무점", "인쌩맥주 광주시청로점"}


def test_caption_keyword_picks_one_of_several_shops():
    other = _place("인쌩맥주 광주시청로점", PLACE["road_address"], group="술집")
    caption = "오늘은 오징어청춘에서 저녁\n광주 서구 시청로56번길 17 1층\n#오징어청춘 #광주맛집"
    chosen, _others = extractor.place_from_address(
        ADDRESS,
        lambda q, limit=5, **_: {"items": [other, PLACE]},
        place_text=caption,
        name="이름 미확인",
    )
    assert chosen is PLACE


def test_keyword_matching_two_shops_is_still_ambiguous():
    first = _place("유미게장", ADDRESS, url="http://place.map.kakao.com/11")
    second = _place("돌격꽃게장 달성점", ADDRESS, url="http://place.map.kakao.com/12")
    caption = "간장게장 맛집\n광주 서구 시청로56번길 17 1층\n#게장"
    chosen, others = extractor.place_from_address(
        ADDRESS, lambda q, limit=5, **_: {"items": [first, second]}, place_text=caption, name="이름 미확인"
    )
    assert chosen is None
    assert len(others) == 2


def test_shop_is_adopted_when_other_candidates_are_offices():
    realty = _place("대전탑부동산", PLACE["road_address"], group="기타", url="http://place.map.kakao.com/3")
    chosen, _others = extractor.place_from_address(
        ADDRESS, lambda q, limit=5, **_: {"items": [realty, PLACE]}
    )
    assert chosen is PLACE


# --------------------------------------------------------------------------- #
# 3) 본문이 상호를 확인한 글 — 공식 표기·지점 보강
# --------------------------------------------------------------------------- #
OFFICIAL = _place("노워즈 경주점", "경북 경주시 태종로 744", group="카페")


def test_confirmed_name_takes_official_branch_name():
    caption = "🚝No Words\n경북 경주시 태종로 744 2층\n#경주여행 #경주카페"
    result = _extract(caption, [OFFICIAL])
    assert result["draft"]["name"] == "노워즈 경주점", result["draft"]["name"]
    assert result["signals"]["name_source"] == "address_search"


def test_confirmed_name_is_not_replaced_by_another_shop_at_same_address():
    """본문이 코토리를 말하는데 같은 주소의 다른 가게(순정순대원조)로 덮지 않는다."""
    other = _place("순정순대원조", "광주 동구 동명로 47", group="맛집", url="http://place.map.kakao.com/9")
    caption = "코토리베이커리&로스터리\n광주 동구 동명로 47\n크루아상 맛집 #코토리"
    result = _extract(caption, [other])
    assert result["draft"]["name"].startswith("코토리"), result["draft"]["name"]


def test_address_only_post_gets_single_shop_name():
    caption = "오늘 다녀온 곳\n광주 서구 시청로56번길 17 1층\n정말 맛있었어요 #광주맛집"
    result = _extract(caption, [PLACE])
    assert result["draft"]["name"] == "오징어청춘 광주상무점"
    assert result["signals"]["name_source"] == "address_search"


def test_address_only_post_with_two_shops_keeps_fallback():
    other = _place("인쌩맥주 광주시청로점", PLACE["road_address"], group="술집")
    caption = "오늘 다녀온 곳\n광주 서구 시청로56번길 17 1층\n정말 맛있었어요 #광주맛집"
    result = _extract(caption, [PLACE, other])
    assert result["draft"]["name"] == "이름 미확인", result["draft"]["name"]
    assert "name" in result["needs_review"]


def test_marker_name_gets_official_branch_name():
    """표지와 해시태그로 확인된 이름도 같은 주소의 공식 지점명으로 보강한다."""
    branch = _place("부부더상록 상무점", "광주 서구 상무중앙로78번길 5-6", group="카페")
    caption = "📍부부더상록\n광주 서구 상무중앙로78번길 5-6\n#부부더상록 #광주카페"
    result = _extract(caption, [branch])
    assert result["draft"]["name"] == "부부더상록 상무점", result["draft"]["name"]
    assert result["signals"]["name_source"] == "address_search"


def test_label_name_with_hashtag_is_not_replaced_by_address_shop():
    """`상호명: #천객가`처럼 라벨에 해시태그로 적은 상호는 주소 검색이 덮지 않는다."""
    other = _place("코코호도 상동점", "경기 부천시 원미구 상동로117번길 31")
    caption = "상호명: #천객가\n위치: 경기 부천시 원미구 상동로117번길 31 1층 105호\n#부천상동맛집"
    result = _extract(caption, [other])
    assert result["draft"]["name"] == "천객가", result["draft"]["name"]


def test_region_account_hashtag_does_not_block_address_shop():
    """`#광주톡톡`처럼 지역+계정 태그는 주소로 찾은 가게 이름(`츄룹`)을 막지 않는다."""
    shop = _place("츄룹", "광주 동구 문화전당로35번길 3", group="카페")
    caption = "광주 젤라또 맛집 모음\n츄룹\n📍광주 동구 문화전당로35번길 3 1층\n#광주톡톡 #젤라또맛집"
    result = _extract(caption, [shop])
    assert result["draft"]["name"] == "츄룹", result["draft"]["name"]
    assert result["signals"]["name_source"] == "address_search"
