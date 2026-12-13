"""인스타 캡션 상호 추출 정밀 5차(2026-12-13) 회귀 테스트.

10,000건 오프라인 검증에서 남은 오답 다섯 갈래를 고친 자리다.

- S1. `주소 : 광주 북구 … 1층 차즈카".` 처럼 주소 줄 끝에 상호를 붙여 쓴 줄에서
  마침표·따옴표 때문에 문장으로 오해해 이름을 버리던 문제.
- S2. `1층~3층`처럼 층 범위로 적은 표기를 층 표기로 보지 못해 상호에 섞이던 문제.
- S3. `🍴#한이식당`·`📍#수산물회백화점`처럼 줄 전체가 태그 하나인데 업종 말로 끝나
  상호 후보에서 빠지던 문제(단 `#광주맛집`·`#성수동맛집`은 계속 상호가 아니다).
- S4. `5호점`을 호실(`202호`)로 오인해 상호 줄을 통째로 버리던 문제.
- S5. 조사가 붙은 안내·설명 줄(`한옥 실내 분위기에`)과 쉼표 숫자(가격)를 상호로 쓰던 문제.
- S6. 영문으로만 적힌 상호를 캡션의 한글 표기로 바꾼다(`mijo` → `미조`, `#캡 #CAP` → `캡`).
- S7. 브랜드 가운데 말이 끼어든 같은 가게를 같은 주소 후보에서만 잇는다
  (`또와순대국 5호점` ↔ `또와돌솥밥순대국 5호점`).
"""

from __future__ import annotations

import pytest

from app.services import extractor


def _extract(caption: str, searcher=None):
    def fetch(_url: str, *, follow_redirects: bool = True) -> dict:
        return {"ok": False, "meta": {}, "html": "", "reason": "thin_meta"}

    def oembed(_url: str) -> dict:
        return {"ok": True, "title": caption, "thumbnail_url": None}

    return extractor.extract_place(
        url="https://www.instagram.com/reel/AAA/",
        text="",
        fetcher=fetch,
        searcher=searcher or (lambda query=None, limit=5, **_: {"items": []}),
        instagram_oembed_fetcher=oembed,
        allow_ai=False,
    )


# --------------------------------------------------------------------------- #
# S1. 주소 줄 끝 상호 + 마침표·따옴표
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ('주소 : 광주 북구 무등로202번길 26 1층 차즈카".', "차즈카"),
        ("주소 : 광주 광산구 신창로 69 1층 호호만두", "호호만두"),
        ("위치: 광주 광산구 신흥동길22 리멤버미", "리멤버미"),
    ],
)
def test_address_line_trailing_name_ignores_end_punctuation(line, expected):
    assert extractor._name_from_address_line(line) == expected


def test_address_line_without_name_stays_nameless():
    assert extractor._name_from_address_line("주소 : 광주 북구 무등로202번길 26 1층") is None


# --------------------------------------------------------------------------- #
# S2. 층 범위(`1층~3층`)
# --------------------------------------------------------------------------- #
def test_floor_range_is_not_a_store_name():
    assert extractor._is_building_unit("1층~3층") is True
    assert extractor._is_building_unit("~2층") is True
    assert extractor._is_building_unit("202호") is True
    assert extractor._is_building_unit("인헤르또") is False


def test_address_line_with_floor_range_finds_name():
    line = "📍전남광주 광산구 장신로 280-14 1층~3층 인헤르또 신창점"
    assert extractor._name_from_marker(line)[0] == "인헤르또 신창점"


# --------------------------------------------------------------------------- #
# S3. 줄 전체가 태그 하나인 상호
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("line", ["🍴#한이식당", "📍#수산물회백화점", "🏠#마실계절맛집", "📍#커피콩"])
def test_whole_line_hashtag_is_the_store_name(line):
    assert extractor._name_from_marker(line)[0] is not None


@pytest.mark.parametrize("line", ["📍#광주맛집", "📍#성수동맛집", "📍#부산카페", "📍#카페"])
def test_region_or_category_hashtag_is_not_a_name(line):
    assert extractor._name_from_marker(line)[0] is None


# --------------------------------------------------------------------------- #
# S4. `5호점`은 지점 이름이지 호실이 아니다
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("name", ["또와순대국 5호점", "또와돌솥반순대국 5호점"])
def test_branch_number_is_not_room_number(name):
    assert extractor._name_noise(name) is None
    assert extractor._plausible_name(name, max_words=3) == name


@pytest.mark.parametrize("name", ["202호", "3층", "B1"])
def test_room_and_floor_is_noise(name):
    assert extractor._name_noise(name) == "address"


# --------------------------------------------------------------------------- #
# S5. 조사 붙은 안내 줄·가격 줄
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("body", ["한옥 실내 분위기에", "무드의 크리스마스 48,000", "좌측", "B1, 엘리베이터 우측"])
def test_instruction_lines_are_not_store_names(body):
    assert extractor._plausible_name(body, max_words=3) is None


def test_direction_word_inside_a_real_name_survives():
    assert extractor._plausible_name("골목 안쪽 해삼멍게말미잘", max_words=4) is not None


# --------------------------------------------------------------------------- #
# S6. 영문/한글 표기 — 한글을 쓴다
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("name", "caption", "expected"),
    [
        ("mijo", "⸜ mijo 미조 ( @mijo.coffee )\n▫️대구 동구 동부로34길 18", "미조"),
        ("CAP", "#뽀돈뽀산 ■ 동명동 #캡 #CAP ( @capspecialtycoffee )", "캡"),
    ],
)
def test_latin_name_uses_korean_alias(name, caption, expected):
    assert extractor._korean_alias(name, caption) == expected


def test_latin_name_without_korean_alias_is_kept():
    assert extractor._korean_alias("No Words", "No Words 경주점\n경북 경주시 …") is None


def test_korean_alias_skips_particles_and_verbs():
    assert extractor._korean_alias("esc2", "esc2 에서 소개해 드립니다") is None
    assert extractor._korean_alias("esc2", "esc2 소개해") is None


# --------------------------------------------------------------------------- #
# S7. 같은 주소 후보의 공식명 채택(브랜드 가운데 말 삽입)
# --------------------------------------------------------------------------- #
def test_same_store_with_inserted_word_in_brand():
    item = {"road_address": "인천 영종구 영종대로162번길 20", "lat": 37.4, "lng": 126.4}
    assert (
        extractor._address_same_store(
            "또와순대국 5호점", "또와돌솥밥순대국 5호점", "인천 중구 영종대로162번길 20", item
        )
        is True
    )


def test_official_name_compares_against_caption_name_not_ai_name():
    """AI·지도가 이름을 바꿔도 같은 주소의 공식명은 캡션 이름과 비교해 찾는다."""
    caption = "📍또와순대국 5호점\n📍인천 중구 영종대로162번길 20\n📍09:00-21:00"
    candidates = [
        {"name": "참들뼈해장국 영종본점", "road_address": "인천 영종구 영종대로162번길 20",
         "lat": 37.49, "lng": 126.49, "place_url": "http://place.map.kakao.com/1",
         "address": "인천 영종구 운서동 3090"},
        {"name": "또와돌솥밥순대국 5호점", "road_address": "인천 영종구 영종대로162번길 20",
         "lat": 37.49, "lng": 126.49, "place_url": "http://place.map.kakao.com/1799845908",
         "address": "인천 영종구 운서동 3090-1"},
    ]

    def searcher(query=None, limit=5, **_):
        if query and "영종대로162번길 20" in query:
            return {"items": candidates}
        if query and "또와순대국" in query:
            return {"items": [{"name": "영종또와 순대국 5호점", "road_address": "인천 영종구 영종대로162번길 20",
                               "lat": 37.49, "lng": 126.49, "place_url": "http://place.map.kakao.com/1799845908",
                               "address": "인천 영종구 운서동 3090-1", "ambiguous": True}]}
        return {"items": []}

    def fetch(_url: str, *, follow_redirects: bool = True) -> dict:
        return {"ok": False, "meta": {}, "html": "", "reason": "thin_meta"}

    def oembed(_url: str) -> dict:
        return {"ok": True, "title": caption, "thumbnail_url": None}

    result = extractor.extract_place(
        url="https://www.instagram.com/reel/AAA/", text="", fetcher=fetch,
        searcher=searcher, instagram_oembed_fetcher=oembed, allow_ai=False,
    )
    assert result["draft"]["name"] == "또와돌솥밥순대국 5호점"


def test_other_brand_at_same_address_is_not_same_store():
    item = {"road_address": "대전 유성구 월드컵대로275번길 49", "lat": 36.3, "lng": 127.3}
    assert (
        extractor._address_same_store("유성백송", "정식당", "대전 유성구 월드컵대로275번길 49", item)
        is False
    )
