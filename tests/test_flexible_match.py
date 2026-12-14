"""네이버 매칭 2차 보완: 지점명·수식어 유연 매칭 + 해시태그 군더더기 정제.

2026-12-14 확장 E2E에서 마지막까지 사진이 비던 네 곳으로 고정한다.

- `윤차이 이문반점`(인스타) ↔ `윤차이 이문본점`(네이버): 주소는 같은데 `반점`↔`본점`
- `차백도 부산1호점` ↔ `차백도 부산서면1호점`: 지점명에 동네 이름이 더 붙고 좌표가 235m
- `bd버거` ↔ `bd버거 성수역연무장길 점심저녁`: 네이버 이름에 소개말·거리 이름이 붙고 좌표가 384m
- `남도항아리` ↔ `남도항아리보쌈`: 업종·메뉴 수식어가 붙은 이름(같은 주소일 때만)

모든 테스트는 네트워크 없이 돈다(`_fetch`를 가짜 함수로 바꾼다).
"""

from __future__ import annotations

import json

from app.services import extractor, naver_place


def _html(state: dict) -> str:
    return "<html><script>window.__APOLLO_STATE__ = " + json.dumps(state, ensure_ascii=False) + ";\n</script></html>"


def _list_state(*items: dict) -> dict:
    return {f"PlaceListBusinessesItem:{number}": item for number, item in enumerate(items)}


# 실서버 E2E(2026-12-14)에서 쓴 좌표·주소 그대로.
YOON = {
    "id": "2070368290",
    "name": "윤차이 이문본점",
    "fullAddress": "서울특별시 동대문구 이문로 120 A동 201, 202호",
    "x": "127.0638684",
    "y": "37.5999562",
}
CHA = {
    "id": "2037487970",
    "name": "차백도 부산서면1호점",
    "fullAddress": "부산광역시 부산진구 중앙대로692번길 4",
    "x": "129.0594763",
    "y": "35.1543739",
    "category": "카페,디저트",
}
CHA_SECOND = {
    "id": "2037487988",
    "name": "차백도 부산서면2호점",
    "fullAddress": "부산광역시 부산진구 중앙대로692번길 8",
    "x": "129.0595000",
    "y": "35.1549000",
    "category": "카페,디저트",
}
CHA_GWANGAN = {
    "id": "2037487999",
    "name": "차백도 부산 광안리1호점",
    "fullAddress": "부산광역시 수영구 광안해변로 269 1층 103호",
    "x": "129.1230410",
    "y": "35.1558431",
    "category": "카페,디저트",
}
BD = {
    "id": "1026594418",
    "name": "bd버거 성수역연무장길 점심저녁",
    "fullAddress": "서울특별시 성동구 성수이로14길 7 2층",
    "x": "127.0564655",
    "y": "37.5410965",
    "category": "햄버거",
}


def _stub(monkeypatch, *items: dict) -> None:
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(*items))))


# --------------------------------------------------------------------------- #
# 상호 비교 — 지점 표기·소개말 차이
# --------------------------------------------------------------------------- #
def test_branch_word_banjeom_and_bonjeom_are_the_same_shop():
    # 중식당 이름 끝 `반점`과 네이버의 `본점`은 같은 가게다(같은 주소일 때만 후보가 된다).
    assert naver_place._name_score("윤차이 이문반점", "윤차이 이문본점") == 4
    # 두 글자 상호(`홍콩반점`)는 지점 표기를 떼지 않아 다른 가게가 붙지 않는다.
    assert naver_place._name_score("홍콩반점", "홍콩본점") == 0


def test_naver_name_with_owner_intro_and_street_words_is_the_same_shop():
    # 네이버 이름에 매장주 소개말·거리 이름이 붙어도(`bd버거 성수역연무장길 점심저녁`) 같은 가게다.
    assert naver_place._name_score("bd버거", "bd버거 성수역연무장길 점심저녁") == 4
    assert naver_place._name_score("bd버거성수역점심저녁", "bd버거 성수역연무장길 점심저녁") == 4
    # 남는 말에 상호일 수 있는 글자가 있으면 다른 가게다(같은 건물의 다른 가게).
    assert naver_place._name_score("성심당", "성심당 우동야") == 0
    assert naver_place._name_score("맛대맛 중리점", "대전 중리동 맛집 맛대맛") == 2


def test_branch_number_and_extra_town_name():
    assert naver_place._branch_parts("차백도 부산1호점") == ("차백도부산", 1)
    assert naver_place._branch_parts("차백도 부산서면1호점") == ("차백도부산서면", 1)
    # 더 붙은 동네 이름이 저장한 지역에 있으면 같은 지점이다.
    assert naver_place._variant_name_score(
        "차백도 부산1호점", "차백도 부산서면1호점",
        same_address=False, distance=235.0, context="부산서면", category="카페,디저트",
    ) == 3
    # 다른 동네 지점(광안리)은 붙이지 않는다.
    assert naver_place._variant_name_score(
        "차백도 부산1호점", "차백도 부산 광안리1호점",
        same_address=False, distance=235.0, context="부산서면", category="카페,디저트",
    ) == 0


def test_menu_qualifier_is_accepted_only_when_the_place_is_confirmed():
    # 업종·메뉴 수식어(`남도항아리` ↔ `남도항아리보쌈`)는 같은 주소나 100m 안일 때만.
    assert naver_place._variant_name_score(
        "남도항아리", "남도항아리보쌈",
        same_address=True, distance=None, context="광주", category="족발,보쌈",
    ) == 3
    assert naver_place._variant_name_score(
        "남도항아리", "남도항아리보쌈",
        same_address=False, distance=4500.0, context="광주", category="족발,보쌈",
    ) == 0


# --------------------------------------------------------------------------- #
# 가게 고르기 — 실서버 E2E의 네 가지 경우
# --------------------------------------------------------------------------- #
def test_find_place_id_accepts_banjeom_bonjeom_same_address(monkeypatch):
    _stub(monkeypatch, YOON)
    place = {
        "name": "윤차이 이문반점", "region": "동대문", "address": "서울 동대문구 이문로 120",
        "lat": 37.598186166296394, "lng": 127.06346879756117,
    }
    assert naver_place.find_place_id(place) == "2070368290"


def test_find_place_id_accepts_same_branch_number_with_extra_town(monkeypatch):
    # 주소가 없고 좌표가 235m 어긋나도, 같은 번호의 지점이 하나뿐이면 그 지점이다.
    _stub(monkeypatch, CHA, CHA_SECOND, CHA_GWANGAN)
    place = {
        "name": "차백도 부산1호점", "region": "부산 서면", "address": "",
        "lat": 35.1557922283691, "lng": 129.057566831215,
    }
    assert naver_place.find_place_id(place) == "2037487970"  # 2호점·광안리점이 아니다


def test_find_place_id_accepts_single_candidate_with_same_name_within_400m(monkeypatch):
    # `bd버거`(해시태그 이름) → 네이버 `bd버거 성수역연무장길 점심저녁`, 좌표는 동네 중심(384m).
    _stub(monkeypatch, BD)
    place = {"name": "bd버거", "region": "성수동", "address": "", "lat": 37.5445, "lng": 127.0557}
    assert naver_place.find_place_id(place) == "1026594418"


def test_find_place_id_stays_careful_when_two_same_names_are_near(monkeypatch):
    # 이름이 같아지는 후보가 둘이면(체인 두 지점) 찍지 않는다.
    twin = dict(BD, id="1026594419", name="bd버거 강남", x="127.0570", y="37.5450")
    _stub(monkeypatch, BD, twin)
    place = {"name": "bd버거", "region": "성수동", "address": "", "lat": 37.5445, "lng": 127.0557}
    assert naver_place.find_place_id(place) is None
    assert naver_place.last_reason() == "ambiguous_match"


def test_find_place_id_keeps_far_other_branch_unattached(monkeypatch):
    # 같은 이름이 400m 밖에만 있으면 붙이지 않는다(다른 동네 가게 사진 방지).
    _stub(monkeypatch, CHA_GWANGAN)
    place = {
        "name": "차백도 부산1호점", "region": "부산 서면", "address": "",
        "lat": 35.1557922283691, "lng": 129.057566831215,
    }
    assert naver_place.find_place_id(place) is None


# --------------------------------------------------------------------------- #
# 해시태그 군더더기 정제
# --------------------------------------------------------------------------- #
def test_search_queries_add_pure_shop_name_from_hashtag():
    assert naver_place._strip_place_tail("bd버거성수역점심저녁") == "bd버거"
    assert naver_place._strip_place_tail("성심당대전역맛집") == "성심당"
    queries = naver_place._search_queries("bd버거성수역점심저녁")
    assert queries[0] == "bd버거성수역점심저녁"
    assert "bd버거" in queries
    # 군더더기가 없는 이름·질의는 그대로다.
    assert naver_place._search_queries("원조태평소국밥 본점") == ["원조태평소국밥 본점", "원조태평소국밥"]
    assert naver_place._search_queries("서울양복점") == ["서울양복점"]
    assert naver_place._search_queries("싸인", "광주 서구 상무대로916번길 8") == ["싸인", "싸인 상무대로916번길"]


def test_extractor_strips_region_and_noise_from_hashtag_name():
    assert extractor._strip_hashtag_tail("bd버거성수역점심저녁") == "bd버거"
    assert extractor._strip_hashtag_tail("bd버거맛집") == "bd버거"
    assert extractor._strip_hashtag_tail("성심당대전역맛집") == "성심당"
    # 실제 상호는 건드리지 않는다.
    assert extractor._strip_hashtag_tail("연남동필쑤") == "연남동필쑤"
    # 이름 후보로 쓸 때는 동네 이름과 불용어가 둘 다 있어야 한다(`#가성비맛집`의 `가성비`는 상호가 아니다).
    assert extractor._strip_hashtag_tail("가성비맛집", need_noise=True, need_area=True) == "가성비맛집"
    assert extractor._strip_hashtag_tail("대연동신통영", need_noise=True, need_area=True) == "대연동신통영"
    # 태그 통째로는 상호가 아니고, 꼬리를 뗀 순수 상호가 이름 후보가 된다.
    assert extractor._tag_candidate("bd버거성수역점심저녁") is None
    hints = extractor._hashtag_hints(["bd버거성수역점심저녁", "성수역맛집"])
    assert hints["names"] == ["bd버거"]


def test_extractor_draft_name_comes_from_pure_hashtag_name():
    result = extractor.extract_place(
        text="오늘 성수에서 버거 먹었다\n#bd버거성수역점심저녁 #성수맛집",
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )
    assert result["draft"]["name"] == "bd버거"
    assert result["signals"]["name_source"] == "hashtag"


# --------------------------------------------------------------------------- #
# 대규모 추가 검증(2026-12-14) — 이름 끝 표기·건물 이름·`&`·지점 번호
# --------------------------------------------------------------------------- #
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


def test_hashtag_noise_tail_and_branch_point_are_the_same_shop():
    # 해시태그 하나가 이름이 된 글(`#성심당대전역맛집`)과 네이버 정식 상호(`성심당 대전역점`).
    assert naver_place._name_score("성심당대전역맛집", "성심당 대전역점") == 4
    # 좌표가 본점이면 대전역점으로 붙이지 않는다(900m 떨어진 다른 지점).
    assert naver_place._name_score("성심당대전역맛집", "성심당 본점") == 0
    # 다른 가게 이름이 남으면 여전히 다르다(같은 건물의 다른 가게).
    assert naver_place._name_score("성심당", "성심당 우동야") == 0
    assert naver_place._name_score("성심당", "성심당 케익부띠끄") == 0


def test_building_name_extra_is_accepted_only_nearby():
    # 인스타가 동네 이름만 적은 지점 이름(`파리바게뜨 둔산점`) ↔ 네이버 `파리바게뜨 둔산타임월드점`.
    assert naver_place._variant_name_score(
        "파리바게뜨 둔산점", "파리바게뜨 둔산타임월드점",
        same_address=False, distance=0.0, context="대전서구", category="베이커리",
    ) == 3
    # 100m 밖이면 붙이지 않는다.
    assert naver_place._variant_name_score(
        "파리바게뜨 둔산점", "파리바게뜨 둔산타임월드점",
        same_address=False, distance=380.0, context="대전서구", category="베이커리",
    ) == 0
    # 건물 이름이 아닌 꼬리(`대전둔산3동점`)는 붙이지 않는다.
    assert naver_place._variant_name_score(
        "파리바게뜨 둔산점", "파리바게뜨 대전둔산3동점",
        same_address=False, distance=80.0, context="대전서구", category="베이커리",
    ) == 0


def test_ampersand_menu_segment_is_ignored():
    # 네이버는 같은 가게를 브랜드 뒤에 메뉴를 붙여 적는다(`본 죽&비빔밥 …`).
    assert naver_place._name_score("본죽 대전둔산점", "본 죽&비빔밥 대전둔산점") == 4
    # 다른 지점(을지점)은 `&`를 떼어도 다르다.
    assert naver_place._name_score("본죽 대전둔산점", "본 죽&비빔밥 대전둔산을지점") == 0


def test_different_branch_numbers_never_match():
    # 1호점과 2호점은 번호를 지운 상호가 같아도 다른 가게다.
    assert naver_place._name_score("교촌치킨 둔산1호점", "교촌치킨 둔산2호점") == 0
    assert naver_place._variant_name_score(
        "교촌치킨 둔산1호점", "교촌치킨 둔산2호점",
        same_address=False, distance=10.0, context="대전서구둔산로", category="치킨,닭강정",
    ) == 0


def test_find_place_id_accepts_hashtag_name_at_right_station(monkeypatch):
    # 직전에 0장이던 케이스 — 실제 대전역 좌표를 주면 대전역점 사진이 붙는다.
    _stub(monkeypatch, SIMSIMDANG_STATION)
    place = {
        "name": "성심당대전역맛집", "region": "대전 동구", "address": "",
        "lat": 36.3321587, "lng": 127.4335969,
    }
    assert naver_place.find_place_id(place) == "36731468"


def test_find_place_id_keeps_main_store_unattached_for_station_name(monkeypatch):
    # 이름은 대전역점인데 좌표가 본점이면 한 곳으로 좁혀지지 않아 붙이지 않는다.
    _stub(monkeypatch, SIMSIMDANG_MAIN)
    place = {
        "name": "성심당대전역맛집", "region": "대전", "address": "",
        "lat": 36.3275, "lng": 127.4270,
    }
    assert naver_place.find_place_id(place) is None


def test_extractor_ignores_pilgrimage_and_shortform_tags():
    # `#빵지순례`·`#숏츠` 같은 취미·영상 태그가 상호가 되지 않는다(같은 글의 `#성심당대전역맛집`이 이름).
    assert extractor._hashtag_hints(["성심당대전역맛집", "대전여행", "빵지순례"])["names"] == ["성심당"]
    assert extractor._hashtag_hints(["릴스", "숏츠", "reels"])["names"] == []
    # 실제 상호(`#성심당우동야`)는 그대로 남는다.
    assert extractor._hashtag_hints(["성심당우동야", "대전맛집"])["names"] == ["성심당우동야"]
    result = extractor.extract_place(
        text="대전역 근처 빵집\n#성심당대전역맛집 #빵지순례",
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )
    assert result["draft"]["name"] == "성심당"
    assert result["signals"]["name_source"] == "hashtag"
