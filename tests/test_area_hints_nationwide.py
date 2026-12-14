"""전국 상권·동네 힌트와 `#상호+동네` 해시태그 분리 (2026-12-14 전국 확장).

직전 검증(§6-1)에서 남긴 두 가지를 고친다.
1. 지점 힌트가 서울 일부·대전·서면 등 손으로 적은 목록에 머물렀다 → 전국 법정동 사전과
   권역별 상권 사전으로 넓힌다.
2. `#땀땀서면`·`#카페온화연남`처럼 상호+동네만 붙은 해시태그가 통째로 지역 표기로 보여
   `이름 미확인`이 됐다 → 꼬리 동네를 떼어 상호를 살린다.

네트워크 없이 돈다(가짜 검색 함수).
"""

from __future__ import annotations

from app.services import ai_extractor, area_lexicon, extractor

# --------------------------------------------------------------------------- #
# 1. 전국 권역별 동네·상권 힌트
# --------------------------------------------------------------------------- #
NATIONWIDE_HINTS = [
    # (권역, 캡션, 해시태그, 상호, 지역, 기대 힌트)
    ("서울", "#어니언성수 #성수카페", ["어니언성수", "성수카페"], "어니언", "성수동", ["성수동"]),
    ("서울", "연남에서 만난 카페 #카페온화", ["카페온화"], "카페 온화", "연남동", ["연남동"]),
    ("서울", "#런던베이글뮤지엄 #안국맛집", ["런던베이글뮤지엄", "안국맛집"], "런던베이글뮤지엄", "서울", ["안국"]),
    ("서울", "익선동 한옥 카페 다녀왔어요 #익선동카페", ["익선동카페"], "카페온", "서울", ["익선동"]),
    ("서울", "#노티드한남 #한남동카페", ["노티드한남", "한남동카페"], "노티드", "서울", ["한남동"]),
    ("수도권", "#블루보틀판교 #판교카페", ["블루보틀판교", "판교카페"], "블루보틀", "경기 성남시", ["판교"]),
    ("수도권", "수원 행궁동 산책 #행궁동카페", ["행궁동카페"], "행궁카페", "수원", ["행궁", "수원"]),
    ("수도권", "송도 커피 한 잔 #송도카페", ["송도카페"], "커피온", "인천", ["송도"]),
    ("부산", "#땀땀서면 #부산맛집", ["땀땀서면", "부산맛집"], "땀땀", "부산 서면", ["서면"]),
    ("부산", "전포 카페 골목 #전포카페", ["전포카페"], "카페온", "부산", ["전포"]),
    ("부산", "광안리에서 회 #광안리맛집", ["광안리맛집"], "수변횟집", "부산", ["광안리"]),
    ("부산", "해운대 3층 카페 #해운대카페", ["해운대카페"], "카페온", "부산", ["해운대"]),
    ("부산", "남천동 곱창 #남천동맛집", ["남천동맛집"], "곱창집", "부산", ["남천동"]),
    ("대구", "동성로 맛집 #동성로맛집", ["동성로맛집"], "막창집", "대구", ["동성로"]),
    ("대구", "삼덕동 커피 #삼덕동카페", ["삼덕동카페"], "커피온", "대구", ["삼덕동"]),
    ("대구", "수성못 산책 #수성못", ["수성못"], "수성못카페", "대구", ["수성못"]),
    ("광주", "#상무지구맛집 #광주맛집", ["상무지구맛집", "광주맛집"], "고기집", "광주", ["상무지구"]),
    ("광주", "충장로 3가 #충장로맛집", ["충장로맛집"], "분식집", "광주", ["충장로"]),
    ("광주", "양림동 골목 #양림동카페", ["양림동카페"], "카페온", "광주", ["양림동"]),
    ("광주", "봉선동 국밥 #봉선동", ["봉선동"], "국밥집", "광주", ["봉선동"]),
    ("전주", "전주 한옥마을 #한옥마을맛집", ["한옥마을맛집"], "비빔밥집", "전주", ["한옥마을"]),
    ("전주", "객리단길 술집 #객리단길", ["객리단길"], "술집온", "전주", ["객리단길"]),
    ("강릉", "경포 바다 카페 #경포카페", ["경포카페"], "카페온", "강원 강릉시", ["경포"]),
    ("강릉", "안목해변 커피 #안목해변", ["안목해변"], "커피온", "강원 강릉시", ["안목"]),
    ("강릉", "주문진 회센터 #주문진맛집", ["주문진맛집"], "회센터", "강원 강릉시", ["주문진"]),
    ("경주", "황리단길 한옥 #황리단길맛집", ["황리단길맛집"], "한옥카페", "경북 경주시", ["황리단길"]),
    ("제주", "애월 바다 카페 #애월카페", ["애월카페"], "카페온", "제주", ["애월"]),
    ("제주", "협재 해변 #협재", ["협재"], "협재카페", "제주", ["협재"]),
    ("제주", "성산일출봉 근처 #성산맛집", ["성산맛집"], "맛집온", "제주", ["성산"]),
    ("제주", "서귀포 올레시장 #서귀포맛집", ["서귀포맛집"], "맛집온", "제주", ["서귀포"]),
    ("대전", "#성심당대전역맛집 #대전여행", ["성심당대전역맛집", "대전여행"], "성심당", "대전", ["대전역"]),
    ("대전", "교촌치킨 둔산2호점 #대전맛집", ["대전맛집"], "교촌치킨 둔산2호점", "대전", ["2호점"]),
    ("대전", "유성 봉명동 카페 #봉명동카페", ["봉명동카페"], "카페온", "대전", ["봉명동"]),
    ("울산", "삼산동 술집 #삼산맛집", ["삼산맛집"], "술집온", "울산", ["삼산"]),
    ("청주", "성안길 산책 #성안길카페", ["성안길카페"], "카페온", "청주", ["성안길"]),
    ("천안", "불당동 카페 #불당동", ["불당동"], "카페온", "천안", ["불당동"]),
    ("창원", "상남동 맛집 #상남동맛집", ["상남동맛집"], "맛집온", "창원", ["상남동"]),
]


def test_place_hints_cover_nationwide_areas():
    misses = []
    for area, caption, tags, name, region, expected in NATIONWIDE_HINTS:
        hints = extractor._place_hints(caption, tags, name, region)
        stems = ai_extractor.hint_stems(hints)
        missing = [item for item in expected if item not in hints and item not in stems]
        if missing:
            misses.append((area, caption, missing, hints))
    assert misses == []


def test_no_hint_from_plain_words():
    # 일반 명사·문장은 동네가 아니다 — 힌트로 쓰면 지도 검색이 흔들린다.
    for caption, tags, name, region in [
        ("오늘 먹은 맛집 #맛집추천 #여행", ["맛집추천", "여행"], "가게", None),
        ("데이트하기 좋은 카페였어요", [], "가게", None),
        ("분위기 좋고 사진도 잘 나와요", [], "가게", None),
        ("#카이센동 #올데이우동", ["카이센동", "올데이우동"], "가게", None),
    ]:
        assert extractor._place_hints(caption, tags, name, region) == []


def test_broad_region_is_not_a_hint():
    # 시·도는 지점을 가르지 못한다(`대전`·`부산`). 시·군 이름은 쓴다(`천안`·`수원`).
    assert extractor._neighborhood_hint("대전") is None
    assert extractor._neighborhood_hint("부산") is None
    assert extractor._neighborhood_hint("경기") is None
    assert extractor._neighborhood_hint("수원시") is None
    assert extractor._neighborhood_hint("천안") == "천안"
    assert extractor._neighborhood_hint("수원") == "수원"


# --------------------------------------------------------------------------- #
# 2. 전국 법정동 사전
# --------------------------------------------------------------------------- #
def test_legal_dong_names_are_recognized():
    for name in ["봉명동", "동명동", "신창동", "남천동", "삼덕동", "불당동", "금산읍", "산동면", "대정읍"]:
        assert extractor._neighborhood_hint(name) == name


def test_store_and_menu_words_ending_in_dong_are_not_areas():
    # `카이센동`(카이센동 덮밥)·`이우동`·`밍그래동명동`은 동네가 아니다. 이걸 동네로 보면
    # `#올데이우동`·`#빈티지양동` 같은 상호를 잘라먹는다.
    for word in ["카이센동", "이우동", "빈티지양동", "올데이우동", "저스트텐동"]:
        assert extractor._neighborhood_hint(word) is None


def test_common_words_ending_in_dong_are_not_areas():
    # `이동`·`활동`·`공동`처럼 `동`으로 끝나는 일상 낱말은 동네가 아니다.
    for word in ["이동", "활동", "공동", "자동", "행동", "합동", "변동", "유동"]:
        assert extractor._neighborhood_hint(word) is None
    # `먹으면`·`가면`처럼 동사로 끝나는 말도 동네가 아니다.
    for word in ["먹으면", "가면", "보면", "사면"]:
        assert extractor._neighborhood_hint(word) is None


def test_lexicon_does_not_contain_plain_or_broad_words():
    assert len(area_lexicon.AREA_HINT_WORDS) >= 250
    assert area_lexicon.AREA_HINT_WORDS & area_lexicon.NOT_AREA_WORDS == frozenset()
    assert area_lexicon.AREA_HINT_WORDS & area_lexicon.DONG_FALSE_FRIENDS == frozenset()
    broad = {"서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종", "경기", "강원",
             "충북", "충남", "전북", "전남", "경북", "경남", "제주"}
    assert area_lexicon.AREA_HINT_WORDS & broad == frozenset()
    # 법정동 사전은 두 글자 이름을 담지 않는다(`중동`·`이동`).
    assert all(len(name) >= 3 for name in area_lexicon.LEGAL_DONGS)
    assert "동명동" in area_lexicon.LEGAL_DONGS
    assert "카이센동" not in area_lexicon.LEGAL_DONGS


def test_branch_token_uses_nationwide_area():
    # `봉명점`·`동명점`처럼 지점 이름에 동네가 붙은 표기도 힌트로 받는다.
    assert extractor._place_hints("#올데이우동 동명점 방문", ["올데이우동"], "올데이우동", "광주") == ["동명점"]


# --------------------------------------------------------------------------- #
# 3. `#상호+동네` 해시태그 분리
# --------------------------------------------------------------------------- #
def _extract(text: str) -> dict:
    return extractor.extract_place(
        text=text,
        allow_network=False,
        allow_ai=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )


def test_hashtag_name_plus_area_keeps_shop_name():
    # 꼬리에 동네만 붙은 태그도 상호를 살린다(직전 검증 §6-1).
    assert extractor._split_tag_name_area("땀땀서면") == ("땀땀", "서면")
    assert extractor._split_tag_name_area("카페온화연남") == ("카페온화", "연남")
    assert extractor._split_tag_name_area("어니언성수동") == ("어니언", "성수동")
    # 태그 자체가 이미 상호로 읽히면(`#봉퓌르바게트신창동`·`#투썸플레이스홍대`) 가르지 않는다.
    assert extractor._split_tag_name_area("봉퓌르바게트신창동") is None


def test_hashtag_split_keeps_names_that_contain_an_area():
    # 원래 상호에 지역이 들어간 이름은 건드리지 않는다.
    for tag in ["성수족발", "부산집", "서울만두", "제주은희네해장국", "노티드한남", "투썸플레이스홍대"]:
        assert extractor._split_tag_name_area(tag) is None
    # 동네만 남는 태그·일반어만 남는 태그도 가르지 않는다.
    for tag in ["서면", "성수동", "연남맛집", "성수동카페", "카페연남", "맛집서면", "카이센동", "올데이우동"]:
        assert extractor._split_tag_name_area(tag) is None


def test_extract_hashtag_only_post_recovers_shop_name():
    draft = _extract("#땀땀서면 #부산맛집 #서면맛집")["draft"]
    assert draft["name"] == "땀땀"
    assert draft["region"] == "부산 서면"

    result = _extract("#카페온화연남 #연남카페")
    assert result["draft"]["name"] == "카페온화"
    assert result["draft"]["region"] == "연남동"
    # 상호+동네 태그에서 동네는 지점 힌트로도 남는다(`연남동` 표기는 `연남`으로도 견준다).
    hints = extractor._place_hints("#카페온화연남", ["카페온화연남"], "카페온화", "연남동")
    assert "연남" in ai_extractor.hint_stems(hints) or "연남" in hints


def test_extract_keeps_shop_name_when_area_is_part_of_it():
    # 지역이 상호 안에 든 이름은 그대로 둔다(회귀).
    assert _extract("#부산집 #부산맛집")["draft"]["name"] == "부산집"
    assert _extract("#제주은희네해장국 #제주맛집")["draft"]["name"] == "은희네해장국"
    assert _extract("#성수족발 #성수맛집")["draft"]["name"] == "족발"  # 기존 동작 그대로


# --------------------------------------------------------------------------- #
# 4. 전국 지점 선택 — 힌트로 맞는 지점을 고른다
# --------------------------------------------------------------------------- #
def _item(place_id: str, name: str, lat: float, lng: float, address: str) -> dict:
    return {
        "name": name,
        "place_url": f"https://place.map.kakao.com/{place_id}",
        "lat": lat,
        "lng": lng,
        "road_address": address,
        "address": address,
        "precision": "exact",
    }


BRANCHES = [
    _item("9001", "빙수야 성수점", 37.5445, 127.0557, "서울 성동구 성수이로 1"),
    _item("9002", "빙수야 연남점", 37.5630, 126.9240, "서울 마포구 동교로 2"),
    _item("9003", "빙수야 해운대점", 35.1630, 129.1630, "부산 해운대구 해운대로 3"),
    _item("9004", "올데이우동 동명점", 35.1490, 126.9200, "광주 동구 동계천로 4"),
    _item("9005", "올데이우동 첨단점", 35.2220, 126.8480, "광주 광산구 첨단로 5"),
]


def _searcher(query: str, limit: int = 5, **_: object) -> dict:
    return {"items": BRANCHES[:limit], "provider": "kakao"}


def test_extract_place_picks_branch_by_nationwide_hint():
    from app.services import ai_extractor

    matched = ai_extractor.match_place(
        "빙수야", "서울", searcher=_searcher, hints=["성수동"], min_similarity=0.4
    )
    assert matched and matched["name"] == "빙수야 성수점"

    matched = ai_extractor.match_place(
        "올데이우동", "광주", searcher=_searcher, hints=["동명점"], min_similarity=0.4
    )
    assert matched and matched["name"] == "올데이우동 동명점"
