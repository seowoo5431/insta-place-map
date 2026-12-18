"""13차 #36·#37 상호·주소 블록 짝짓기 회귀 테스트(2026-12-18).

38건 재측정 로컬 진단에서 `561209b`는 여러 곳을 나열한 글의 대표 초안에 다른 장소의
주소를 붙였다.

- #36형: 번호 목록 1번 상호 아래에 3번째 장소(`… 71 3층`) 주소가 붙었다. `_full_address`
  가 글 순서가 아니라 층 포함 도로명 패턴을 먼저 찾고, `_address_from(body)`가 글 전체를
  검색한 탓이다. 상호와 주소 사이에 핸들 줄이 한 줄 있어도 같은 블록이어야 한다.
- #37형: 3번째 상호에 본문 첫 도로명(1번 장소) 주소가 붙었다. 주소 검색 순서만 바꾸면
  이 혼합은 막지 못한다.
- 합성 1·2번(`scripts/check_pairs.py`): `📍상호 / 주소` 두 쌍을 순서를 바꿔 넣어도
  상호와 주소가 같은 쌍이어야 한다. 2번은 읍·리 지번 주소의 `부산광역시 기장군 일광읍`이
  빠지지 않아야 한다.

여러 곳 글에서 상호와 주소의 짝이 불확실하면(블록 주소 없음·둘 이상·상호 블록 못 찾음)
주소·좌표·장소 키를 비우고 확인 필요로 내린다. 다중 경고와 `auto_save_match=false`는 유지한다.

널 검토 2건(2026-12-18)과 니오 경계 제안 4건도 고정한다.
- 검토 ①(#38형): 해시태그에서 뽑힌 대표명이 블록 상호 줄과 연결되지 않으면 블록 끝
  해시태그를 상호 근거로 쓰지 않고 주소·좌표·장소 키를 비운다.
- 검토 ②(널 4줄 합성): `📍상호 / 지번: 주소` 아래 다른 상호의 도로명 주소가 와도
  지번 주소는 자기 블록에, 다른 상호 주소는 다른 블록에 둔다. 같은 매장의 도로명+지번
  병기(`( 지번: … )`)는 한 곳으로 유지한다.
- 경계: 상호와 주소 사이 설명 줄 2줄 이상, 층만 있는 줄(`3층`), 지번 병기 짝,
  상호 줄 없이 해시태그만 남은 블록.
"""

from __future__ import annotations

import pytest

from app.services import extractor, geocode

# #36 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님).
CAPTION_36_STYLE = (
    "말차 디저트 맛집 3곳\n"
    "1️⃣ 달빛카페\n"
    "@moon_cafe\n"
    "• 서울 종로구 달빛로1길 40-37\n"
    "• 40-37, Dalbit-ro 1-gil, Jongno-gu, Seoul\n"
    "\n"
    "2️⃣ 구름베이커리\n"
    "@cloud_bakery\n"
    "• 서울 마포구 구름로 71-12\n"
    "• 71-12, Gureum-ro, Mapo-gu, Seoul\n"
    "\n"
    "3️⃣ 별빛다방\n"
    "@star_dabang\n"
    "• 서울 관악구 별빛로14길 71 3층\n"
    "• 3F, 71, Byeolbit-ro 14-gil, Gwanak-gu, Seoul"
)

# #37 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님).
CAPTION_37_STYLE = (
    "무료 스팟 3곳\n"
    "① 강남백화점 본점\n"
    "• 서울 강남구 테헤란로 100\n"
    "\n"
    "② 중구백화점 본점\n"
    "• 서울 중구 남대문로 81\n"
    "\n"
    "③ 코엑스 별마당도서관\n"
    "• 서울 강남구 영동대로 513"
)

PAIRS_1 = [
    ("달빛카페", "서울 종로구 달빛로1길 40-37"),
    ("구름카페", "서울 관악구 구름로14길 71 3층"),
]
PAIRS_2 = [
    ("바다횟집", "부산광역시 기장군 일광읍 가상리 51-1"),
    ("구름식당", "부산광역시 해운대구 가상순환로8번길 78"),
]


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


def _pinned(pairs: list[tuple[str, str]]) -> str:
    return "\n".join(f"📍{name}\n{address}" for name, address in pairs)


def _assert_multi_warning_and_no_auto(result: dict) -> None:
    signals = result["signals"]
    assert signals["multiple_places"] is True
    assert signals["auto_save_match"] is False
    assert any("여러 곳" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 1. #36형·#37형: 상호와 주소는 같은 장소 블록에서만 짝지어진다
# --------------------------------------------------------------------------- #
def test_36_style_pairs_first_name_with_its_own_block_address():
    result = _extract(CAPTION_36_STYLE)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛카페"
    # 수정 전에는 3번째 주소(`서울 관악구 별빛로14길 71 3층`)가 붙었다.
    assert draft["address"] == "서울 종로구 달빛로1길 40-37"
    assert draft["region"] == "종로구"
    _assert_multi_warning_and_no_auto(result)
    assert signals["multiple_place_count"] == 3
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))
    assert draft["coord_accuracy"] != "exact"


def test_37_style_pairs_chosen_name_with_its_own_block_address():
    result = _extract(CAPTION_37_STYLE)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "별마당도서관"
    # 수정 전에는 글 첫 도로명(`서울 강남구 테헤란로 100` = 1번 블록)이 붙었다.
    assert draft["address"] == "서울 강남구 영동대로 513"
    assert draft["region"] == "강남구"
    _assert_multi_warning_and_no_auto(result)
    assert "address" in result["needs_review"]
    assert "name" in result["needs_review"]
    assert signals["multiple_place_count"] >= 2


# --------------------------------------------------------------------------- #
# 2. 합성 1·2번(check_pairs.py): 순서를 바꿔도 같은 쌍, 읍·리 주소 온전히
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("reversed_order", [False, True])
def test_synthetic_case1_keeps_each_name_with_its_own_address(reversed_order):
    pairs = PAIRS_1[::-1] if reversed_order else PAIRS_1
    result = _extract(_pinned(pairs))
    draft = result["draft"]

    assert (draft["name"], draft["address"]) in pairs
    _assert_multi_warning_and_no_auto(result)


@pytest.mark.parametrize("reversed_order", [False, True])
def test_synthetic_case2_keeps_full_eup_ri_address_and_pairing(reversed_order):
    pairs = PAIRS_2[::-1] if reversed_order else PAIRS_2
    result = _extract(_pinned(pairs))
    draft = result["draft"]

    assert (draft["name"], draft["address"]) in pairs
    # 수정 전에는 1번 블록의 `부산광역시 기장군 일광읍`을 읽지 못해 다중으로 잡지도 못했고
    # 다른 블록 주소가 붙었다. 이제 읍·리 지번 주소도 온전히 읽고 같은 블록끼리 짝짓는다.
    assert draft["address"] == ("부산광역시 기장군 일광읍 가상리 51-1" if draft["name"] == "바다횟집"
                                else "부산광역시 해운대구 가상순환로8번길 78")
    _assert_multi_warning_and_no_auto(result)


# --------------------------------------------------------------------------- #
# 3. 짝이 불확실하면 주소·좌표·장소 키를 비우고 확인 필요로 내린다
# --------------------------------------------------------------------------- #
def test_name_block_without_address_clears_address_coords_and_place_keys(monkeypatch):
    caption = (
        "서울 카페 3곳\n"
        "1️⃣ 달빛카페\n"
        "@moon_cafe\n"
        "2️⃣ 구름베이커리\n"
        "• 서울 마포구 구름로 71-12\n"
        "3️⃣ 별빛다방\n"
        "• 서울 관악구 별빛로14길 71 3층"
    )
    # 지도 검색이 좌표를 찾아줘도 블록 짝이 불확실하면 좌표를 남기지 않는다.
    monkeypatch.setattr(geocode, "geocode", lambda *_args, **_kwargs: (37.5665, 126.9780, "exact"))

    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛카페"
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert draft["canonical_place_key"] is None
    assert signals["provider_place_id"] is None
    assert signals["canonical_place_key"] is None
    assert signals["coord_source"] == "block_uncertain"
    assert signals["location_review_reason"] == "multiple_place_block_uncertain"
    _assert_multi_warning_and_no_auto(result)
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


def test_block_with_two_addresses_is_treated_as_uncertain():
    caption = (
        "서울 카페 2곳\n"
        "1️⃣ 달빛카페\n"
        "• 서울 종로구 달빛로1길 40-37\n"
        "• 서울 종로구 달빛로1길 99\n"
        "2️⃣ 구름베이커리\n"
        "• 서울 마포구 구름로 71-12"
    )
    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛카페"
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert signals["coord_source"] == "block_uncertain"
    _assert_multi_warning_and_no_auto(result)
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


# --------------------------------------------------------------------------- #
# 4. 단일 장소 정상 케이스는 주소를 그대로 유지한다
# --------------------------------------------------------------------------- #
def test_single_place_post_keeps_address_without_block_guard():
    caption = "📍성수동 어니언 성수\n서울 성동구 성수이로 78 2층\n#성수카페"
    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "어니언 성수"
    assert draft["address"] == "서울 성동구 성수이로 78 2층"
    assert signals["multiple_places"] is False
    assert signals["coord_source"] != "block_uncertain"
    assert "address" not in result["needs_review"]


# --------------------------------------------------------------------------- #
# 5. 널 검토 ①: 해시태그 대표명이 블록 상호와 연결되지 않으면 주소·좌표·키를 비운다 (#38형)
# --------------------------------------------------------------------------- #
# #38 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님):
# 번호 상호 → 설명 줄 → 📍 주소, 맨 끝 해시태그가 마지막 블록 안에 붙어 있다.
CAPTION_38_STYLE = (
    "부산 맛집 2곳\n\n"
    "1.달빛횟집\n\n"
    "바다가 보이는 포구의 작은 횟집\n\n"
    "📍 부산광역시 기장군 일광면 달빛리 51-1\n\n"
    "2.구름식당\n\n"
    "다대기 풀면서 속까지 확 풀리는 해운대 원탑 대구탕\n\n"
    "📍 부산광역시 해운대구 구름로8번길 78\n\n"
    "*순서는 무관합니다.\n\n"
    "#최자맛집 #구름로드"
)


def test_38_style_hashtag_name_is_not_paired_to_another_block_address():
    result = _extract(CAPTION_38_STYLE)
    draft, signals = result["draft"], result["signals"]

    # 대표명은 해시태그에서 뽑힌 `구름로드`로, 어느 블록 상호(달빛횟집·구름식당)와도 다르다.
    assert draft["name"] == "구름로드"
    assert signals["name_source"] == "hashtag"
    # 수정 전에는 마지막 블록 끝의 `#구름로드`를 상호 근거로 삼아 마지막 블록 주소가 붙었다.
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert draft["canonical_place_key"] is None
    assert signals["provider_place_id"] is None
    assert signals["canonical_place_key"] is None
    assert signals["coord_source"] == "block_uncertain"
    assert signals["location_review_reason"] == "multiple_place_block_uncertain"
    _assert_multi_warning_and_no_auto(result)
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


def test_block_tags_are_not_name_evidence_but_block_header_is():
    # 블록을 연 상호 줄은 상호 근거다. 블록 끝 해시태그에만 있는 이름은 근거가 아니다.
    assert extractor._paired_block_address(CAPTION_38_STYLE, "달빛횟집") == (
        "부산광역시 기장군 일광면 달빛리 51-1"
    )
    assert extractor._paired_block_address(CAPTION_38_STYLE, "구름식당") == (
        "부산광역시 해운대구 구름로8번길 78"
    )
    assert extractor._paired_block_address(CAPTION_38_STYLE, "구름로드") is None


def test_hashtag_only_tail_without_name_line_is_not_paired():
    caption = (
        "서울 카페 2곳\n\n"
        "1.달빛카페\n서울 종로구 달빛로1길 40-37\n\n"
        "2.구름베이커리\n서울 마포구 구름로 71-12\n\n"
        "*순서는 무관합니다.\n\n"
        "#서울카페 #구름로드"
    )
    blocks = extractor._place_blocks(caption)
    assert [header for _text, _addresses, header in blocks] == ["달빛카페", "구름베이커리"]
    assert "#구름로드" in blocks[-1][0]  # 해시태그만 마지막 블록 안에 있고 상호 줄은 없다

    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]
    assert draft["name"] == "구름로드"
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["provider_place_id"] is None
    assert signals["coord_source"] == "block_uncertain"
    assert signals["location_review_reason"] == "multiple_place_block_uncertain"
    _assert_multi_warning_and_no_auto(result)


# --------------------------------------------------------------------------- #
# 6. 널 검토 ②: 지번 표기는 같은 매장 병기와 다른 블록 주소를 구별한다
# --------------------------------------------------------------------------- #
NULL_CASE2_CAPTION = (
    "📍달빛카페\n"
    "지번: 서울 종로구 달빛동 123-4\n"
    "📍구름카페\n"
    "서울 강남구 가상로 23 2층"
)


def test_lot_label_under_pin_is_paired_with_its_own_shop_not_next_shop():
    result = _extract(NULL_CASE2_CAPTION)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛카페"
    # 수정 전에는 다음 상호 `구름카페`의 도로명 주소가 달빛카페에 붙고 다중으로도 보지 않았다.
    assert draft["address"] == "서울 종로구 달빛동 123-4"
    assert draft["address"] != "서울 강남구 가상로 23 2층"
    assert draft["region"] == "종로구"
    _assert_multi_warning_and_no_auto(result)
    assert signals["multiple_addresses"] is True
    assert signals["multiple_place_count"] == 2
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


def test_lot_notation_pair_same_store_kept_single_and_other_shop_separated():
    # (a) 한 매장의 도로명+지번 병기: 한 곳으로 유지하고 도로명 주소를 쓴다(#28형).
    same_store = (
        "📍달빛카페\n"
        "서울 종로구 달빛로1길 40-37\n"
        "( 지번: 서울 종로구 달빛동 123-4 )"
    )
    result = _extract(same_store)
    draft, signals = result["draft"], result["signals"]
    assert draft["name"] == "달빛카페"
    assert draft["address"] == "서울 종로구 달빛로1길 40-37"
    assert signals["multiple_places"] is False
    assert signals["multiple_addresses"] is False
    assert not any("여러 곳" in warning for warning in result["warnings"])
    assert "address" not in result["needs_review"]

    # (b) 널 ② 4줄: 상호 표지 아래 지번만 있는 블록은 다른 매장 주소와 섞지 않는다.
    other_shop = _extract(NULL_CASE2_CAPTION)
    assert other_shop["draft"]["address"] == "서울 종로구 달빛동 123-4"
    assert other_shop["signals"]["multiple_places"] is True


# --------------------------------------------------------------------------- #
# 7. 경계 사례(니오 제안): 설명 줄 여러 개·떨어진 층 줄도 같은 블록을 깨지 않는다
# --------------------------------------------------------------------------- #
def test_two_description_lines_between_name_and_address_keep_same_block():
    caption = (
        "서울 카페 2곳\n\n"
        "1️⃣ 달빛카페\n"
        "분위기 좋은 카페\n"
        "영업시간 10:00-22:00\n"
        "📍 서울 종로구 달빛로1길 40-37\n\n"
        "2️⃣ 구름베이커리\n"
        "📍 서울 마포구 구름로 71-12"
    )
    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛카페"
    assert draft["address"] == "서울 종로구 달빛로1길 40-37"
    assert draft["address"] != "서울 마포구 구름로 71-12"
    _assert_multi_warning_and_no_auto(result)
    assert signals["coord_source"] != "block_uncertain"


@pytest.mark.parametrize("floor_line", ["3층", "📍3층"])
def test_floor_only_line_does_not_start_new_block_or_attach_to_next_shop(floor_line):
    caption = (
        "서울 카페 2곳\n"
        "1️⃣ 달빛카페\n"
        f"{floor_line}\n"
        "• 서울 종로구 달빛로1길 40-37\n"
        "2️⃣ 구름베이커리\n"
        "• 서울 마포구 구름로 71-12"
    )
    blocks = extractor._place_blocks(caption)
    assert [header for _text, _addresses, header in blocks] == ["달빛카페", "구름베이커리"]

    result = _extract(caption)
    draft = result["draft"]
    assert draft["name"] == "달빛카페"
    assert draft["address"] == "서울 종로구 달빛로1길 40-37"
    assert draft["address"] != "서울 마포구 구름로 71-12"
    _assert_multi_warning_and_no_auto(result)


# --------------------------------------------------------------------------- #
# 8. 구름이 17:13 최종 기준: 해시태그 상호 금지·지번 양방향·층 표기 보존
# --------------------------------------------------------------------------- #
def test_hashtag_only_name_is_not_paired_even_if_it_matches_a_block_header():
    caption = (
        "서울 카페 2곳\n\n"
        "1.달빛카페\n\n서울 종로구 달빛로1길 40-37\n\n"
        "2.구름다방\n\n서울 마포구 구름로 71-12\n\n"
        "#구름다방 #카페투어"
    )
    # 이름이 블록 상호 줄과 글자까지 같아도, 해시태그만으로 뽑힌 이름은 상호 근거가 아니다.
    assert extractor._paired_block_address(caption, "구름다방") == "서울 마포구 구름로 71-12"
    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "구름다방"
    assert signals["name_source"] == "hashtag"
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert draft["canonical_place_key"] is None
    assert signals["coord_source"] == "block_uncertain"
    assert signals["location_review_reason"] == "multiple_place_block_uncertain"
    _assert_multi_warning_and_no_auto(result)
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


@pytest.mark.parametrize(
    "first, second",
    [
        (("달빛카페", "지번: 서울 종로구 달빛동 123-4"), ("구름카페", "서울 강남구 가상로 23 2층")),
        (("달빛카페", "서울 종로구 달빛로1길 40-37"), ("구름카페", "지번: 서울 강남구 구름동 23-4")),
        (("구름카페", "서울 강남구 가상로 23 2층"), ("달빛카페", "지번: 서울 종로구 달빛동 123-4")),
        (("구름카페", "지번: 서울 강남구 구름동 23-4"), ("달빛카페", "서울 종로구 달빛로1길 40-37")),
    ],
)
def test_lot_label_and_road_address_between_two_shops_warn_and_never_mix(first, second):
    # 지번 표기 위치·두 상호 순서를 모두 뒤집어도(양방향) 다중 경고를 켜고 섞지 않는다.
    caption = f"📍{first[0]}\n{first[1]}\n📍{second[0]}\n{second[1]}"
    result = _extract(caption)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == first[0]
    expected_address = first[1].removeprefix("지번: ")
    other_address = second[1].removeprefix("지번: ")
    assert draft["address"] == expected_address
    assert draft["address"] != other_address
    _assert_multi_warning_and_no_auto(result)
    assert signals["multiple_addresses"] is True
    assert signals["multiple_place_count"] == 2
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


def test_floor_line_directly_after_address_is_kept_on_that_address():
    caption = (
        "서울 카페 2곳\n"
        "1️⃣ 달빛카페\n"
        "• 서울 종로구 달빛로1길 40-37\n"
        "3층\n"
        "2️⃣ 구름베이커리\n"
        "• 서울 마포구 구름로 71-12"
    )
    result = _extract(caption)
    draft = result["draft"]

    assert draft["name"] == "달빛카페"
    # 같은 블록에서 주소 바로 다음 줄에 독립으로 적은 층은 그 주소에 이어 보존한다.
    assert draft["address"] == "서울 종로구 달빛로1길 40-37 3층"
    assert extractor._paired_block_address(caption, "구름베이커리") == "서울 마포구 구름로 71-12"
    _assert_multi_warning_and_no_auto(result)


@pytest.mark.parametrize(
    "caption, first_address, second_address",
    [
        (
            "서울 카페 2곳\n1️⃣ 달빛카페\n• 서울 종로구 달빛로1길 40-37\n분위기 설명입니다\n3층\n"
            "2️⃣ 구름베이커리\n• 서울 마포구 구름로 71-12",
            "서울 종로구 달빛로1길 40-37",
            "서울 마포구 구름로 71-12",
        ),
        (
            "서울 카페 2곳\n1️⃣ 달빛카페\n• 서울 종로구 달빛로1길 40-37\n"
            "2️⃣ 구름베이커리\n3층\n• 서울 마포구 구름로 71-12",
            "서울 종로구 달빛로1길 40-37",
            "서울 마포구 구름로 71-12",
        ),
    ],
)
def test_ambiguous_floor_line_is_not_attached_to_any_address(caption, first_address, second_address):
    # 소속이 분명하지 않은 층 표기는 어느 주소에도, 다음 상호에도 붙이지 않는다.
    assert extractor._paired_block_address(caption, "달빛카페") == first_address
    assert extractor._paired_block_address(caption, "구름베이커리") == second_address
