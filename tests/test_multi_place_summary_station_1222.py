"""14차 P1 #37·#38: 여러 곳 글의 초안 요약·역이 다른 장소 설명을 섞지 않는다 (2026-12-22).

운영 재측정(#37·#38)에서 대표 초안 이름과 다른 블록의 주소·분위기·역이 요약과 station 칸에
들어갔다. 원인은 build_ai_summary와 _station_from이 여러 곳 캡션 전체를 읽은 것이다.

- #37형: 대표 블록(별마당도서관) 밖의 용산몰 블록 문장(`테라스`)과 `용산역`이 분위기·제목·역에 섞였다.
- #38형: 대표 블록 밖 다른 가게의 `한적`·`대기`(다대기) 문장이 분위기·웨이팅 팁·제목에 섞였고,
  주소 앞부분 `부산광역시`의 `부산광역`이 역으로 오추출됐다.

여러 곳 글은 대표 상호와 짝지어진 블록 안 문장만 요약·역에 쓰고, 블록을 특정할 수 없으면
다른 장소가 섞이지 않게 비운다. 아래 캡션은 실제 공개 캡션이 아니라 같은 구조를 본뜬 합성이다.
"""

from __future__ import annotations

import json

from app.services import ai_extractor, extractor

# #37 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님). 대표는 ③ 별마당도서관.
CAPTION_37_LIKE = (
    "서울 스팟 4곳\n"
    "① 강남백화점 본점\n"
    "• 서울 강남구 테헤란로 100\n"
    "\n"
    "② 중구백화점 본점\n"
    "• 서울 중구 남대문로 81\n"
    "\n"
    "③ 코엑스 별마당도서관\n"
    "• 서울 강남구 영동대로 513\n"
    "\n"
    "④ 용산몰\n"
    "• 서울 용산구 한강대로23길 55 (도파민 스테이션 – 용산역 통로 / 4층 테라스, 더 가든)"
)

# #37형이지만 대표 블록 안에 자기 역 안내가 있는 캡션.
CAPTION_37_OWN_STATION = (
    "서울 스팟 4곳\n"
    "① 강남백화점 본점\n"
    "• 서울 강남구 테헤란로 100\n"
    "\n"
    "② 중구백화점 본점\n"
    "• 서울 중구 남대문로 81\n"
    "\n"
    "③ 코엑스 별마당도서관\n"
    "• 서울 강남구 영동대로 513\n"
    "2호선 삼성역 5번 출구\n"
    "\n"
    "④ 용산몰\n"
    "• 서울 용산구 한강대로23길 55 (도파민 스테이션 – 용산역 통로 / 4층 테라스, 더 가든)"
)

# #38 공개 캡션 구조를 그대로 본뜬 합성 캡션(실제 상호·주소 아님).
CAPTION_38_LIKE = (
    "부산 맛집 2곳\n\n"
    "1.달빛횟집\n\n"
    "바다가 보이는 포구의 작은 횟집\n\n"
    "📍 부산광역시 기장군 일광면 달빛리 51-1\n\n"
    "2.구름식당\n\n"
    "한적한 시골길을 따라 한참을 들어가야 나오는 숨은 갈매기살 맛집\n\n"
    "📍 부산광역시 해운대구 구름로8번길 78\n\n"
    "3.바다포차\n\n"
    "다대기 풀면서 속까지 확 풀리는 해운대 원탑 대구탕\n\n"
    "📍 부산광역시 해운대구 달맞이길62번가길 31\n\n"
    "*순서는 무관합니다.\n\n"
    "#최자맛집 #구름로드"
)


# 여러 곳 글에서 대표 블록에는 가격 메뉴가 없고 다른 블록에만 있는 합성 캡션(실제 상호·주소 아님).
CAPTION_MENU_ONLY_IN_OTHER_BLOCK = (
    "서울 맛집 2곳\n"
    "1. 바다국수 가상점\n"
    "• 서울 강남구 테헤란로 100\n"
    "\n"
    "2. 산들밥상 가상점\n"
    "• 서울 마포구 월드컵로 200\n"
    "대표 메뉴: 얼큰칼국수 9,000원 · 수제비 8,000원\n"
    "한적한 골목 분위기\n"
)

# 대표 블록 안에 자기 가격 메뉴가 있는 합성 캡션.
CAPTION_MENU_IN_OWN_BLOCK = (
    "서울 맛집 2곳\n"
    "1. 바다국수 가상점\n"
    "• 서울 강남구 테헤란로 100\n"
    "대표 메뉴: 바지락국수 9,000원\n"
    "\n"
    "2. 산들밥상 가상점\n"
    "• 서울 마포구 월드컵로 200\n"
    "대표 메뉴: 얼큰칼국수 7,000원\n"
)


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


def test_multi_place_summary_and_station_use_only_representative_block():
    result = _extract(CAPTION_37_LIKE)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "별마당도서관"
    assert draft["address"] == "서울 강남구 영동대로 513"
    # 다른 블록(④ 용산몰)의 역·테라스 문장이 섞이지 않는다.
    assert draft["station"] is None
    assert signals["station_line"] is None
    assert signals["station_exit"] is None
    summary_text = json.dumps(draft["ai_summary"], ensure_ascii=False)
    assert "용산" not in summary_text
    assert "한강대로" not in summary_text
    assert "테라스" not in summary_text
    assert draft["ai_summary"]["bullets"] == []
    assert draft["ai_summary"]["headline"] == "강남구 쇼핑"
    assert signals["ai_summary_bullets"] == 0
    assert signals["ai_summary_tip"] is None


def test_multi_place_station_keeps_own_block_station_not_other_block():
    result = _extract(CAPTION_37_OWN_STATION)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "별마당도서관"
    assert draft["station"] == "2호선 삼성역 5번 출구"
    assert signals["station_line"] == "2호선"
    assert signals["station_exit"] == "5번 출구"
    assert "용산역" not in json.dumps(draft["ai_summary"], ensure_ascii=False)


def test_multi_place_ai_renamed_name_blocks_other_shop_summary_and_city_station(monkeypatch):
    # 실측 #38처럼 AI가 대표 이름을 블록 상호 줄(`달빛횟집`)과 같게 고른 경로.
    monkeypatch.setattr(ai_extractor, "available", lambda *a, **k: True)
    monkeypatch.setattr(ai_extractor, "needs_refinement", lambda **k: True)
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields",
        lambda *a, **k: {
            "name": "달빛횟집",
            "region": "해운대",
            "summary": "바다가 보이는 포구의 작은 횟집",
        },
    )

    result = extractor.extract_place(text=CAPTION_38_LIKE, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "달빛횟집"
    assert signals["name_source"] == "ai"
    assert draft["address"] == "부산광역시 기장군 일광면 달빛리 51-1"
    assert draft["region"] == "일광면"
    # `부산광역시` 앞부분이 역으로 오추출되지 않는다.
    assert draft["station"] is None
    # 다른 가게의 `한적`·`대기`(다대기) 문장이 요약·제목에 섞이지 않는다.
    assert draft["ai_summary"]["headline"] == "일광면 맛집"
    assert draft["ai_summary"]["bullets"] == []
    summary_text = json.dumps(draft["ai_summary"], ensure_ascii=False)
    assert "웨이팅" not in summary_text
    assert "한적" not in summary_text
    assert "대구탕" not in summary_text
    assert signals["ai_summary_bullets"] == 0
    assert signals["ai_summary_tip"] is None


def test_hashtag_representative_in_multi_place_blanks_summary_and_station():
    # 오프라인처럼 대표명이 해시태그에서 나오면 어느 블록인지 특정할 수 없어 요약·역을 비운다.
    result = _extract(CAPTION_38_LIKE)
    draft, signals = result["draft"], result["signals"]

    assert signals["name_source"] == "hashtag"
    assert draft["station"] is None
    assert draft["ai_summary"]["bullets"] == []
    assert signals["ai_summary_bullets"] == 0
    assert "웨이팅" not in json.dumps(draft["ai_summary"], ensure_ascii=False)


def test_paired_block_text_is_limited_to_matching_block_and_none_when_name_mismatches():
    block_text = extractor._paired_block_text(CAPTION_37_LIKE, "별마당도서관")
    assert block_text is not None
    assert "영동대로 513" in block_text
    assert "한강대로" not in block_text

    # 지도 검색이 덧붙인 공식명처럼 블록 상호 줄과 글자까지 같지 않으면 특정하지 않는다(#37 실측).
    assert extractor._paired_block_text(CAPTION_37_LIKE, "별마당도서관 스타필드코엑스몰") is None


def test_station_from_ignores_city_and_region_suffix_words():
    assert extractor._station_from("부산광역시 기장군 일광면 동백리 51-1")["station"] is None
    assert extractor._station_from("대전광역시 유성구 대학로 99")["station"] is None
    assert extractor._station_from("서울 강남구 강남지역 맛집")["station"] is None
    assert extractor._station_from("동네 영역 안내")["station"] is None
    # 실제 역 표기는 그대로 읽는다.
    info = extractor._station_from("2호선 성수역 3번 출구")
    assert info["station"] == "성수역"
    assert info["line"] == "2호선"
    assert info["exit"] == "3번 출구"


def test_station_from_keeps_daegu_stations_and_blocks_city_word():
    # 끝말 `구역` 차단이 동대구역·대구역·서대구역을 지우던 회귀(니오 12/22 교차 확인).
    assert extractor._station_from("동대구역 3번 출구")["station"] == "동대구역"
    assert extractor._station_from("대구역 근처")["station"] == "대구역"
    assert extractor._station_from("서대구역에서 가까워요")["station"] == "서대구역"
    # `영역` 끝말 차단도 빼야 부산 2호선 수영역이 살아남는다.
    assert extractor._station_from("부산 2호선 수영역 1번 출구")["station"] == "수영역"
    # 행정구역 조각(`부산광역시`의 `부산광역`)은 여전히 역이 아니다.
    assert extractor._station_from("부산광역시 기장군 일광면 동백리 51-1")["station"] is None
    assert extractor._station_from("대전광역시 유성구 대학로 99")["station"] is None


def test_multi_place_menus_do_not_mix_from_other_block():
    result = _extract(CAPTION_MENU_ONLY_IN_OTHER_BLOCK)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "바다국수 가상점"
    assert draft["menus"] == []
    assert draft["price_range"] is None
    summary_text = json.dumps(draft["ai_summary"], ensure_ascii=False)
    assert "얼큰칼국수" not in summary_text
    assert "수제비" not in summary_text
    assert "9,000원" not in summary_text
    assert "한적" not in summary_text
    assert draft["ai_summary"]["headline"] == "강남구 맛집"
    assert draft["ai_summary"]["bullets"] == []
    assert signals["ai_summary_bullets"] == 0


def test_multi_place_menus_use_only_own_block_menu():
    result = _extract(CAPTION_MENU_IN_OWN_BLOCK)
    draft = result["draft"]

    assert draft["name"] == "바다국수 가상점"
    assert [menu["name"] for menu in draft["menus"]] == ["바지락국수"]
    assert draft["menus"][0]["price"] == 9000
    summary_text = json.dumps(draft["ai_summary"], ensure_ascii=False)
    assert "바지락국수" in summary_text
    assert "얼큰칼국수" not in summary_text
    assert "7,000원" not in summary_text


def test_station_from_skips_zone_words_and_continues_to_real_station():
    for word in (
        "주차구역", "흡연구역", "업무영역", "장애인전용주차구역", "실외흡연구역", "공동업무영역",
        "구역", "승하차구역", "공사구역", "통제구역", "위험구역", "대기구역", "놀이구역",
        "금연구역", "보호구역", "어린이보호구역", "주차금지구역", "출입금지구역", "안전구역", "제한구역", "행정구역",
    ):
        assert extractor._station_from(f"{word} 안내")["station"] is None
        assert extractor._station_from(f"{word} 옆 2호선 수영역 3번 출구") == {
            "station": "수영역",
            "line": "2호선",
            "exit": "3번 출구",
        }


def test_station_from_keeps_real_stations_after_zone_filter():
    for station in ("대구역", "동대구역", "서대구역", "수영역", "서울역", "성수역", "홍대입구역", "서울대입구역", "건대입구역"):
        assert extractor._station_from(f"{station} 근처")["station"] == station
        assert extractor._station_from(f"통제구역 옆 {station}")["station"] == station


def test_station_from_skips_entrance_zones_but_keeps_station_names():
    assert extractor._station_from("출입구역 옆 성수역")["station"] == "성수역"
    assert extractor._station_from("주출입구역 앞 망원역")["station"] == "망원역"
    for station in ("홍대입구역", "을지로입구역", "건대입구역"):
        assert extractor._station_from(f"출입구역 옆 {station}")["station"] == station
