"""지점 힌트(역·동네·호점)로 다지점 브랜드의 **맞는 지점**을 고른다.

직전 검증(2026-12-14)에서 `#성심당대전역맛집 #대전여행 #빵지순례`의 상호(`성심당`)는
규칙이 잘 뽑았지만, 지도 검색이 힌트(`대전역`)를 버리고 `성심당 본점`으로 덮어써
본점 좌표·사진이 붙었다. 힌트를 질의와 후보 점수에 넣고, 힌트를 담지 않은 같은
브랜드의 다른 지점으로는 덮지 않는다.

네트워크 없이 돈다(가짜 검색 함수).
"""

from __future__ import annotations

from app.services import ai_extractor, extractor

SIMSIMDANG_MAIN = {
    "id": "11871325",
    "name": "성심당 본점",
    "fullAddress": "대전광역시 중구 대종로480번길 15",
    "x": "127.4273419",
    "y": "36.3276671",
    "category": "베이커리",
}
SIMSIMDANG_STATION = {
    "id": "36731468",
    "name": "성심당 대전역점",
    "fullAddress": "대전광역시 동구 중앙로 215 대전역사 2F",
    "x": "127.4335969",
    "y": "36.3321587",
    "category": "베이커리",
}
SIMSIMDANG_LOTTE = {
    "id": "1400000001",
    "name": "성심당 롯데백화점 대전점",
    "fullAddress": "대전광역시 서구 계룡로 598",
    "x": "127.3845000",
    "y": "36.3510000",
    "category": "베이커리",
}
LONDON_ANGUK = {
    "id": "2000000001",
    "name": "런던베이글뮤지엄 안국",
    "fullAddress": "서울특별시 종로구 북촌로4길 20",
    "x": "126.9850000",
    "y": "37.5760000",
    "category": "카페,디저트",
}
LONDON_DOSAN = {
    "id": "2000000002",
    "name": "런던베이글 뮤지엄 도산",
    "fullAddress": "서울특별시 강남구 언주로168길 33",
    "x": "127.0360000",
    "y": "37.5250000",
    "category": "카페,디저트",
}
BD_SUM = {
    "id": "1026594418",
    "name": "bd버거 성수역연무장길 점심저녁",
    "fullAddress": "서울특별시 성동구 성수이로14길 7 2층",
    "x": "127.0564655",
    "y": "37.5410965",
    "category": "햄버거",
}
GYOCHON_1 = {
    "id": "11801995",
    "name": "교촌치킨 둔산1호점",
    "fullAddress": "대전광역시 서구 갈마역로 22",
    "x": "127.3770000",
    "y": "36.3520000",
    "category": "치킨,닭강정",
}
GYOCHON_2 = {
    "id": "11802186",
    "name": "교촌치킨 둔산2호점",
    "fullAddress": "대전광역시 서구 둔산로 238",
    "x": "127.3810000",
    "y": "36.3510000",
    "category": "치킨,닭강정",
}
TTAMTTAM_SEOMYEON = {
    "id": "3000000001",
    "name": "땀땀 롯데백화점 부산본점",
    "fullAddress": "부산광역시 부산진구 가야대로 772",
    "x": "129.0550000",
    "y": "35.1570000",
    "category": "맛집",
}


def _item(venue: dict) -> dict:
    """네이버/카카오 검색 결과 한 줄 모양으로 바꾼다."""
    return {
        "name": venue["name"],
        "place_url": f"https://place.map.kakao.com/{venue['id']}",
        "lat": float(venue["y"]),
        "lng": float(venue["x"]),
        "road_address": venue["fullAddress"],
        "address": venue["fullAddress"],
        "precision": "exact",
        "category": venue.get("category"),
    }


def _searcher(venues: list[dict], calls: list[str] | None = None):
    def search(query: str, limit: int = 5, **_: object) -> dict:
        if calls is not None:
            calls.append(query)
        return {"items": [_item(venue) for venue in venues][:limit], "provider": "kakao"}

    return search


# --------------------------------------------------------------------------- #
# 1. 힌트 추출 — 캡션·해시태그가 가리키는 지점
# --------------------------------------------------------------------------- #
def test_hints_from_hashtag_tail_keep_station_and_shop_together():
    # 해시태그 하나에 상호와 역 이름이 붙어 있어도(`성심당대전역맛집`) 역을 버리지 않는다.
    assert extractor._place_hints(
        "#성심당대전역맛집 #대전여행 #빵지순례",
        ["성심당대전역맛집", "대전여행", "빵지순례"],
        "성심당",
        "대전",
    ) == ["대전역"]
    assert extractor._place_hints(
        "#bd버거성수역점심저녁 #성수맛집",
        ["bd버거성수역점심저녁", "성수맛집"],
        "bd버거",
        "성수동",
    ) == ["성수역", "성수동"]


def test_hints_from_caption_sentence():
    assert extractor._place_hints("성심당 대전역점 다녀왔어요 #대전맛집", ["대전맛집"], "성심당", "대전") == [
        "대전역"
    ]
    assert extractor._place_hints("대전역 근처 성심당 빵지순례", [], "성심당", "대전") == ["대전역"]
    assert extractor._place_hints("서면에서 먹은 땀땀", [], "땀땀", "부산 서면") == ["서면"]
    assert extractor._place_hints("오늘 성수에서 커피 #블루보틀", ["블루보틀"], "블루보틀", "성수동") == [
        "성수동"
    ]


def test_hints_from_branch_number_and_area():
    # 지점 번호는 지우지 않는다 — 1호점과 2호점을 가르는 유일한 표기다.
    assert extractor._place_hints("#교촌치킨둔산2호점 #대전맛집", ["교촌치킨둔산2호점", "대전맛집"], "교촌치킨둔산2호점") == [
        "2호점"
    ]
    assert extractor._place_hints("교촌치킨 둔산2호점", [], "교촌치킨 둔산2호점", "대전 서구") == ["2호점"]
    # `#안국맛집`·`#땀땀서면`·`#블루보틀성수`처럼 동네 이름이 붙은 태그
    assert extractor._place_hints("#런던베이글뮤지엄 #안국맛집", ["런던베이글뮤지엄", "안국맛집"], "런던베이글뮤지엄", "서울") == [
        "안국"
    ]
    assert extractor._place_hints("#땀땀서면 #부산맛집 #서면맛집", ["땀땀서면", "부산맛집", "서면맛집"], "땀땀", "부산 서면") == [
        "서면"
    ]
    assert extractor._place_hints("#블루보틀성수", ["블루보틀성수"], "블루보틀", "성수동") == ["성수동"]
    assert extractor._place_hints("#미쁘동 #서면점", ["미쁘동", "서면점"], "미쁘동", "부산") == ["서면점"]


def test_no_hint_when_caption_only_names_the_region():
    # 지역(시·도)만 있는 글에는 힌트가 없다 — 없는 힌트로 지도 검색을 흔들지 않는다.
    assert extractor._place_hints("#성심당 #대전여행", ["성심당", "대전여행"], "성심당", "대전") == []
    assert extractor._place_hints("그냥 맛있는 집", [], "맛있는집", "대전 서구") == []
    assert extractor._place_hints("성심당 본점 웨이팅 #대전", ["대전"], "성심당 본점", "대전") == []


# --------------------------------------------------------------------------- #
# 2. 지도 검색 — 힌트를 질의에 넣고, 힌트 없는 후보는 버린다
# --------------------------------------------------------------------------- #
def test_match_place_prefers_the_hinted_branch():
    calls: list[str] = []
    matched = ai_extractor.match_place(
        "성심당",
        "대전",
        searcher=_searcher([SIMSIMDANG_MAIN, SIMSIMDANG_LOTTE, SIMSIMDANG_STATION], calls),
        hints=["대전역"],
    )
    assert matched and matched["name"] == "성심당 대전역점"
    assert calls == ["성심당 대전역"]  # 힌트를 붙인 질의를 먼저 쓴다


def test_match_place_without_hints_keeps_old_choice():
    # 힌트가 없으면 기존 동작 그대로(같은 질의, 이름 유사도 1위).
    calls: list[str] = []
    matched = ai_extractor.match_place(
        "성심당", "대전", searcher=_searcher([SIMSIMDANG_MAIN, SIMSIMDANG_STATION], calls)
    )
    assert matched and matched["name"] == "성심당 본점"
    assert calls == ["성심당 대전"]


def test_match_place_refuses_another_branch_when_hint_has_no_candidate():
    # `땀땀 서면` 검색이 부산본점만 돌려줘도 서면 힌트를 담지 않았으니 붙이지 않는다.
    matched = ai_extractor.match_place(
        "땀땀", "부산 서면", searcher=_searcher([TTAMTTAM_SEOMYEON]), hints=["서면"]
    )
    assert matched is None


def test_match_place_keeps_branch_number_apart():
    matched = ai_extractor.match_place(
        "교촌치킨 둔산2호점", "대전 서구", searcher=_searcher([GYOCHON_1, GYOCHON_2]), hints=["2호점"]
    )
    assert matched and matched["name"] == "교촌치킨 둔산2호점"


def test_match_place_uses_station_hint_for_hashtag_name():
    matched = ai_extractor.match_place(
        "bd버거", "성수동", searcher=_searcher([BD_SUM]), hints=["성수역"]
    )
    assert matched and matched["name"] == "bd버거 성수역연무장길 점심저녁"


def test_match_place_uses_neighborhood_hint_for_two_branches():
    matched = ai_extractor.match_place(
        "런던베이글뮤지엄", "서울", searcher=_searcher([LONDON_DOSAN, LONDON_ANGUK]), hints=["안국"]
    )
    assert matched and matched["name"] == "런던베이글뮤지엄 안국"


def test_hint_stems_compare_branch_and_area_words():
    assert ai_extractor.hint_stems(["대전역점"]) == ["대전역점", "대전역"]
    assert ai_extractor.hint_stems(["성수동"]) == ["성수동", "성수"]
    # 지점 번호는 통째로만 본다(`2호`로 줄이면 `12호점`과 섞인다).
    assert ai_extractor.hint_stems(["2호점"]) == ["2호점"]
    assert ai_extractor.hint_stems(None) == []
    # 상권을 뜻하는 `지구`도 떼어 본다(`상무지구` → `상무` — 스타벅스 상무역점·광주상무DT점).
    assert ai_extractor.hint_stems(["상무지구"]) == ["상무지구", "상무"]
    assert ai_extractor.hint_stems(["수완지구"]) == ["수완지구", "수완"]


# --------------------------------------------------------------------------- #
# 3. 추출기 — 힌트가 있으면 해당 지점, 없으면 기존 그대로
# --------------------------------------------------------------------------- #
def test_extract_place_saves_the_hinted_branch():
    result = extractor.extract_place(
        text="#성심당대전역맛집 #대전여행 #빵지순례",
        allow_network=True,
        allow_ai=False,
        searcher=_searcher([SIMSIMDANG_MAIN, SIMSIMDANG_LOTTE, SIMSIMDANG_STATION]),
    )
    draft = result["draft"]
    assert draft["name"] == "성심당 대전역점"
    assert draft["lat"] == 36.3321587 and draft["lng"] == 127.4335969
    assert draft["coord_accuracy"] == "exact"
    assert draft["provider_place_id"] == "kakao:36731468"
    assert draft["address"] == SIMSIMDANG_STATION["fullAddress"]
    assert result["signals"]["auto_save_match"] is False
    assert result["signals"]["name_source"] == "map_search"


def test_extract_place_keeps_hinted_address_empty_when_two_branches_match():
    another = {
        **SIMSIMDANG_STATION,
        "id": "9000000123",
        "fullAddress": "대전광역시 동구 중앙로 217",
        "x": "127.4340000",
        "y": "36.3330000",
    }
    result = extractor.extract_place(
        text="#성심당대전역맛집 #대전여행 #빵지순례",
        allow_network=True,
        allow_ai=False,
        searcher=_searcher([SIMSIMDANG_STATION, another]),
    )
    assert result["draft"]["address"] is None
    assert result["signals"]["auto_save_match"] is False


def test_extract_place_without_hint_does_not_add_a_map_search():
    # 힌트가 없는 글은 지도 검색을 새로 부르지 않는다(기존 추출·오프라인 평가 그대로).
    calls: list[str] = []
    result = extractor.extract_place(
        text="#성심당 #대전여행",
        allow_network=True,
        allow_ai=False,
        searcher=_searcher([SIMSIMDANG_MAIN], calls),
    )
    assert calls == []
    assert result["draft"]["name"] == "성심당"


def test_extract_place_offline_does_not_search_for_hints():
    # 오프라인(10,000건 평가)에서는 검색을 부르지 않는다 — 측정값이 흔들리지 않게.
    calls: list[str] = []
    result = extractor.extract_place(
        text="#성심당대전역맛집 #대전여행 #빵지순례",
        allow_network=False,
        allow_ai=False,
        searcher=_searcher([SIMSIMDANG_STATION], calls),
    )
    assert calls == []
    assert result["draft"]["name"] == "성심당"


def test_extract_place_keeps_name_when_hint_has_no_candidate():
    # 힌트를 담은 후보가 없으면 본점으로 덮지 않고 이름을 그대로 둔다.
    result = extractor.extract_place(
        text="#성심당대전역맛집 #대전여행",
        allow_network=True,
        allow_ai=False,
        searcher=_searcher([SIMSIMDANG_MAIN]),
    )
    assert result["draft"]["name"] == "성심당"
    assert result["signals"]["name_source"] == "hashtag"


# --------------------------------------------------------------------------- #
# 4. 지도 이름 덮어쓰기 방지
# --------------------------------------------------------------------------- #
def test_map_name_does_not_overwrite_with_another_branch_when_hinted():
    assert extractor._map_name_preferred("성심당", "성심당 본점", None, {}, hints=["대전역"]) is False
    # 같은 브랜드가 아니면 기존 규칙이 이미 막는다(회귀 확인).
    assert extractor._map_name_preferred("성심당", "성심당 우동야", None, {}, hints=["대전역"]) is False


def test_map_name_accepts_the_hinted_branch():
    assert extractor._map_name_preferred("성심당", "성심당 대전역점", None, {}, hints=["대전역"]) is True
    assert (
        extractor._map_name_preferred("런던베이글뮤지엄", "런던베이글뮤지엄 안국", None, {}, hints=["안국"])
        is True
    )


def test_map_name_preferred_unchanged_without_hints():
    assert extractor._map_name_preferred("성심당", "성심당 본점", None, {}) is True
    assert extractor._map_name_preferred("금나연손칼국수", "금나연손수제비", None, {}) is True
    assert extractor._map_name_preferred("천객가", "코코호도 상동점", None, {}) is False


def test_hinted_address_not_copied_to_different_ai_coordinates(monkeypatch):
    monkeypatch.setattr(ai_extractor, "available", lambda *_: True)
    monkeypatch.setattr(ai_extractor, "needs_refinement", lambda **_: True)
    monkeypatch.setattr(ai_extractor, "extract_fields", lambda *a, **k: {"name": "성심당 대전역점"})
    monkeypatch.setattr(extractor, "match_shared_place", lambda *a, **k: {
        "name": "성심당 대전역점", "lat": 36.333, "lng": 127.434, "ambiguous": False,
    })
    result = extractor.extract_place(
        text="#성심당대전역맛집 #대전여행 #빵지순례",
        allow_network=True,
        allow_ai=True,
        searcher=_searcher([SIMSIMDANG_STATION]),
    )
    assert result["draft"]["lat"] == 36.333
    assert result["draft"]["address"] is None
    assert result["draft"]["provider_place_id"] is None
    assert result["draft"]["canonical_place_key"] is None
