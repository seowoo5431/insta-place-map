"""2026-12-25 땅콩 자동저장률 극대화 — 실제 인스타 저장 게시물 19건 벤치마크에서 나온 차단 유형 회귀 테스트.

실서버(main `4710cdb`)에서 임시 게스트로 19건을 iOS 공유 작업으로 돌린 결과 단일 장소
7건만 자동 저장되고 12건이 막혔다. 막힌 원인 중 안전하게 풀 수 있는 유형만 고친다.

1. 상호 표기 변형(주소·장소 id·exact 좌표가 확정된 단일 장소일 때만):
   `토방` ↔ `토방식당`, `대원물류` ↔ `대원종합물류`.
2. 캡션 잡음 후보: 첫 줄 문장 조각(`first_line` 0.55), 장식 구분선(`— F——L——E——X ——`).
3. 지역 라벨 충돌(`region_label_hidden`)이어도 캡션이 스스로 적은 주소가 지도와 맞으면 저장.
4. `의자 4개` 같은 물건 개수는 다중 장소(`4곳`)로 세지 않는다. `리브로가구`는 지역 이름이 아니다.

진짜 다중 맛집 리스트(대전 5곳·제주 9곳), 모호한 동명 가게(화양식당), 레시피 영상은 계속 막는다.
"""

from __future__ import annotations

import pytest

from app.services import extractor

# 실서버 추출 캡션 그대로(2026-12-25 before 벤치마크).
CAP_S5 = '우연히 들린 찜질방에\n팩이 있다길래 해볼까? 했어요\n1인 입장료 15,000원\n팩도 15,000원이라\n막 저렴한것같지는 않은데\n그래도 서로 저런꼴로(?)\n계란에 식혜 먹으니까\n걍 웃기더라구요 ㅎㅎ\n아버지께 보여드리니까\n바퀴벌레냐? 하시는데😂😂\n\n하나의 추억이 생긴 것 같아 즐거웠어요🥹\n\n상호 : 새숨찜방\n위치 : 충남 공주시 왕촌길 63-1 새숨찜방\n영업시간 : 17:00-다음날 12:00(일 12-다음날 12시)\n전화번호 : 0507-1407-8826\n\n#예비신부관리 #예비신부결혼준비 #예비신부뷰티 #대전예비신부 #늦깍이신부'

CAP_S2 = (
    '천안아산사람들은 이제 당근 안하셔도 되겠는데요?!\n\n🚩. #온양리퍼브\n📍. 충남 아산시 신동길 28 1층\n'
    '🕖. 운영시간 : 10:00 - 19:00\n🗓️. 행사기간 : 한정 수량 소진 시까지 (상시 운영)\n💳. 아산사랑카드 사용 가능!\n\n'
    '—— F——L——E——X ——\n\n인터넷 최저가보다 최대 80%나 저렴한 역대급 리퍼브 매장!\n지금 "온양리퍼브"에서 역대급 행사로 난리 났다는 소식 들었음?\n'
    '\n[놓치면 후회할 역대급 득템 리스트]\n✨ 침대 매트리스 : 사이즈 무관 전부 단돈 3만 원!\n'
    '\n#아산리퍼브  #아산쇼핑 #천안쇼핑 #아산가볼만한곳'
)

CAP_S6 = (
    '침대 하나 값으로 풀세트 장만?!\n따로따로 사면 7백이 넘는 금액을\n패키지로 299만원 살수 있습니다 \n미친거 아니에요??? 대박쓰~\n\n'
    '✔️퀸사이즈 침대 프레임 + 유로탑 매트리스\n✔️소파 3~4인용(스윙소파와 슬라이드소파도 선택 가능 선택가능)\n'
    '✔️4인 식탁 + 의자 4개 포함 (선택가능)\n✔️200,000원 추가 시 ~ 4인용-> 확장형 식탁으로 변경 가능\n\n'
    '진짜 미친건\n단일제품 3~4인용 소파입니다\n49만원에 득템 가능하니 꼭 겟하세요^^\n\n'
    '✔️포토리뷰 작성 시 귀여운 강아지 스툴도 증정🎁\n\n📍리브로가구\n📍경기 남양주시 와부읍 수레로 161\n\n'
    '#리브로가구 #신혼가구 #입주가구 #가구추천 #남양주가구'
)

CAP_S7 = (
    '호텔침대포함 7가지에 365만원?\n\n🧞\u200d♀️🧞\u200d♂️\n신혼부부 고민 싹 다 해결 해줄\n역대급 가구 패키지 떴음;;\n\n'
    '1년 적금 지금부터\n하루에 만원씩만 저축해도\n\n① 아리 호텔 침대프레임 Q/K\n② 슬립이노베이션 아모스 화이트 스프링매트리스 K\n'
    '③ 방수커버 & 메모리폼베개\n④ 모데나 식탁 w1800\n⑤ 알로라 의자 4개\n⑥ 하든2 실리콘레더 슬라이딩 소파 4인\n⑦ 강아지스툴 1개\n\n'
    '이 모든게 \n진짜 →365만원\n\n< 레드플래닛 >\n*위치 : 경기 하남시 검단산로 39\n*주메뉴 : 가구\n*영업시간 : 10:00-19:00\n\n'
    '#신혼부부가구 #연예인가구 #신혼부부필수템 #슬라이딩소파'
)

CAP_T7 = (
    '(여기는 무조건 저장🎈)\n사장님 손맛 기가 막힌 대전 숨은 맛집\n\n🎈 토방\n대전 중구 방아미로66번길 148 토방\n\n'
    '(메뉴)\n오리수육(오리수육+찰밥+오리탕) 3-4인 - 60,000원\n(2시간 전에 미리 예약해야 식사 가능)\n\n'
    '#대전맛집추천 #대전맛집 #대전가볼만한곳 #대전여행 #중구맛집'
)

CAP_S1 = (
    '(저장•공유) 대전 사람들 지금까지 손해보고 있었음 ㄷㄷ;;\n식재료 장난감 생필품 등등 진짜 없는게 없는데 최저가 할인 중\n'
    '📍대원물류\n 대전광역시 서구 배재로220번길 16\n\n@daejeonhanip 팔로우하고 꿀정보 가져가세요🍯\n\n'
    '#대전가성비 #대전데이트 #대전쇼핑 #대전할인매장 #도마동맛집".'
)


CAP_N02 = (
    '악어마끼\n\n😭악어마끼 망원역에서 걸어서 2분거리입니다 !!! 오타죄송합니다 \n\n📍영업시간\n일-금 12:00~21:00\n토 12:00~22:00\n\n'
    '📍서울 마포구 망원동 377-16\n\n#망원동맛집 #데이트추천 #데이트맛집 #서울맛집 #서울맛집추천'
)


def _row(url: str = "https://www.instagram.com/reel/test/") -> dict:
    return {"owner_id": "u_test", "url": url, "text": None, "manual_save": 0, "folder_id": None}


# --------------------------------------------------------------------------- #
# 1. 상호 표기 변형 — 업종어·지점명만 다른 같은 가게
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "candidate,name,expected",
    [
        ("토방", "토방식당", True),
        ("대원물류", "대원종합물류", True),
        ("카페 어니언", "어니언", True),
        ("어니언", "어니언 성수점", True),
        ("토방", "토방국수", False),
        ("성수 카페", "성수 식당", False),
        ("대원물류", "대원물산", False),
        ("리브로가구", "리브로식탁", False),
    ],
)
def test_same_store_name_variant(candidate, name, expected):
    assert extractor._same_store_name_variant(candidate, name) is expected


def test_same_store_branch_variant_requires_same_main_branch_or_prefix():
    assert extractor._same_store_name_variant("맛고 연산시청본점", "맛고 본점") is True
    assert extractor._same_store_name_variant("성심당 본점", "성심당 대전역점") is False


def test_decorative_divider_is_not_a_store_name():
    assert extractor._valid_name("— F——L——E——X ——") is None
    assert extractor._valid_name("—— F——L——E——X ——") is None
    assert extractor._valid_name("카페 - 어니언") == "카페 - 어니언"


def test_furniture_store_name_is_not_a_region():
    assert extractor._name_noise("리브로가구") is None
    assert extractor._valid_name("리브로가구") == "리브로가구"


@pytest.mark.parametrize(
    "text,expected",
    [
        ("✔️4인 식탁 + 의자 4개 포함 (선택가능)", 0),
        ("⑤ 알로라 의자 4개", 0),
        ("⑦ 강아지스툴 1개", 0),
        ("대전 맛집 5개 소개합니다", 5),
        ("서울 스팟 4곳", 4),
        ("제주 맛집 9곳", 9),
        ("✔️소파 3~4인용", 0),
    ],
)
def test_multi_place_count_phrase_ignores_object_counter(text, expected):
    assert extractor._multi_place_count_phrase(text) == expected


# --------------------------------------------------------------------------- #
# 2. 캡션 잡음 후보·표기 변형 후보가 엄격 게이트를 막지 않는다
# --------------------------------------------------------------------------- #
def _confirmed_draft(name: str, address: str, provider: str, source_text: str = "") -> dict:
    return {
        "name": name,
        "region": "중구",
        "address": address,
        "lat": 36.27,
        "lng": 127.38,
        "coord_accuracy": "exact",
        "provider_place_id": provider,
        "source_text": source_text,
    }


def test_first_line_sentence_noise_does_not_block():
    from app.services import place_analysis_jobs as jobs

    draft = _confirmed_draft("새숨찜방", "충남 공주시 왕촌길 63-1", "kakao:27059772", CAP_S5)
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "우연히 들린 찜질방에", "source": "first_line", "confidence": 0.55}, draft
    ) is False
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "가전", "source": "first_line", "confidence": 0.55}, draft
    ) is False
    # 첫 줄이라도 신뢰도가 높은 이름(다른 가게)은 계속 막는다.
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "다른 식당", "source": "first_line", "confidence": 0.9}, draft
    ) is True


def test_decorative_candidate_does_not_block():
    from app.services import place_analysis_jobs as jobs

    draft = _confirmed_draft("온양리퍼브", "충남 아산시 신동길 28", "kakao:1")
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "— F——L——E——X ——", "source": "marker", "confidence": 0.95}, draft
    ) is False


def test_store_variant_candidate_only_ignored_when_map_confirmed():
    from app.services import place_analysis_jobs as jobs

    confirmed = _confirmed_draft("토방식당", "대전 중구 방아미로66번길 148", "kakao:11228332")
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "토방", "source": "marker", "confidence": 0.95}, confirmed
    ) is False
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "대원물류", "source": "marker", "confidence": 0.95},
        _confirmed_draft("대원종합물류", "대전 서구 배재로220번길 16", "kakao:9708269"),
    ) is False
    # 주소·장소 id·exact 좌표가 확정되지 않았으면 표기 변형이라도 경쟁 후보로 막는다.
    unconfirmed = {**confirmed, "provider_place_id": None}
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "토방", "source": "marker", "confidence": 0.95}, unconfirmed
    ) is True
    # 진짜 다른 가게 이름은 계속 막는다.
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "만원족발", "source": "marker", "confidence": 0.95}, confirmed
    ) is True


# --------------------------------------------------------------------------- #
# 3. 지역 라벨 충돌(region_label_hidden) — 캡션 주소가 지도와 맞으면 저장
# --------------------------------------------------------------------------- #
def test_region_label_hidden_allowed_only_with_cited_address():
    from app.services import place_analysis_jobs as jobs

    base = {
        "draft": {
            "name": "새숨찜방",
            "region": None,
            "address": "충남 공주시 왕촌길 63-1",
            "category": "기타",
            "lat": 36.44491883705986,
            "lng": 127.16439767845573,
            "coord_accuracy": "exact",
            "provider_place_id": "kakao:27059772",
            "source_text": CAP_S5,
        },
        "needs_review": [],
        "signals": {"auto_save_match": True, "region_label_hidden": True, "multiple_place_count": 0},
        "candidates": [
            {"name": "우연히 들린 찜질방에", "source": "first_line", "confidence": 0.55},
            {"name": "예비신부관리", "source": "hashtag", "confidence": 0.45},
        ],
        "seek_text": False,
    }
    assert jobs._strict_auto_save_place(base, _row()) is not None
    # 캡션에 주소가 없으면(해시태그만 지역이 겹친 경우 등) 예전처럼 막는다.
    no_source = {**base, "draft": {**base["draft"], "source_text": None}}
    assert jobs._strict_auto_save_place(no_source, _row()) is None
    # 다른 해시태그 지역과 주소가 달라도, 캡션이 적은 주소가 아니면 막는다.
    other_address = {**base, "draft": {**base["draft"], "address": "서울 성동구 성수이로 78"}}
    assert jobs._strict_auto_save_place(other_address, _row()) is None


# --------------------------------------------------------------------------- #
# 4. 실서버 before 결과 모양 재현 — 지도 교차 확인 뒤 자동 저장된다
# --------------------------------------------------------------------------- #
def _matched(name: str, address: str, pid: str, lat: float, lng: float) -> dict:
    return {
        "name": name,
        "road_address": address,
        "address": address,
        "lat": lat,
        "lng": lng,
        "place_url": f"https://place.map.kakao.com/{pid}",
        "ambiguous": False,
        "verified_for_auto_save": True,
    }


def _blocked_result(**overrides) -> dict:
    result = {
        "draft": {
            "name": "새숨찜방",
            "region": "공주시",
            "address": "충남 공주시 왕촌길 63-1",
            "category": "기타",
            "category_detail": None,
            "menus": [],
            "summary": "찜질방.",
            "ai_summary": {"headline": "공주시 기타 · 찜질방", "bullets": [], "signals": {}},
            "tags": [],
            "lat": 36.44491883705986,
            "lng": 127.16439767845573,
            "coord_accuracy": "exact",
            "station": None,
            "price_range": None,
            "source_url": "https://www.instagram.com/reel/test/",
            "source_photo_url": "https://scontent.cdninstagram.com/a.jpg",
            "source_text": CAP_S5,
            "source_platform": "instagram",
            "source_label": "인스타그램",
            "provider_place_id": "kakao:27059772",
            "canonical_place_key": "kakao:27059772",
        },
        "confidence": 0.7,
        "candidates": [{"name": "우연히 들린 찜질방에", "region": None, "source": "first_line", "confidence": 0.55}],
        "warnings": [],
        "source_platform": "instagram",
        "source_label": "인스타그램",
        "signals": {
            "multiple_places": False,
            "multiple_place_count": 0,
            "multiple_addresses": False,
            "auto_save_match": True,
            "ai_matched_place": True,
            "name_source": "ai",
        },
        "needs_review": [],
        "seek_text": False,
        "saved": None,
    }
    result.update(overrides)
    return result


def test_s5_region_hidden_single_place_auto_saves():
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"]["region"] = None
    result["signals"]["region_label_hidden"] = True
    place = jobs._strict_auto_save_place(result, _row())
    assert place is not None
    assert place["name"] == "새숨찜방"
    assert place["auto_save_mode"] == "strict"


def test_t7_store_variant_passes_after_map_verification(monkeypatch):
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"].update(
        name="토방식당",
        region="중구",
        address="대전 중구 방아미로66번길 148",
        lat=36.2707922721366,
        lng=127.389086176239,
        provider_place_id="kakao:11228332",
        canonical_place_key="kakao:11228332",
        source_text=CAP_T7,
        menus=[{"name": "4인", "price": 60000}],
    )
    result["candidates"] = [{"name": "토방", "region": None, "source": "marker", "confidence": 0.95}]
    result["signals"].update(auto_save_match=False, ai_matched_place=False, name_source="address_search", coord_source="resolved")
    monkeypatch.setattr(
        jobs.extractor,
        "match_shared_place",
        lambda name, region, address, **_: _matched(
            "토방식당", "대전 중구 방아미로66번길 148", "11228332", 36.2707922721366, 127.389086176239
        ),
    )
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    assert result["signals"].get("location_review_reason") is None
    place = jobs._strict_auto_save_place(result, _row())
    assert place is not None and place["name"] == "토방식당"


def test_s1_store_variant_passes_after_map_verification(monkeypatch):
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"].update(
        name="대원종합물류",
        region="서구",
        address="대전 서구 배재로220번길 16",
        lat=36.32756908877426,
        lng=127.37135733594725,
        provider_place_id="kakao:9708269",
        canonical_place_key="kakao:9708269",
        source_text=CAP_S1,
        category="쇼핑",
    )
    result["candidates"] = [
        {"name": "대원물류", "region": None, "source": "marker", "confidence": 0.95},
        {"name": "할인매장", "region": "대전", "source": "hashtag", "confidence": 0.45},
    ]
    result["needs_review"] = ["menus"]
    result["signals"].update(auto_save_match=False, ai_matched_place=False, name_source="address_search", coord_source="resolved")
    monkeypatch.setattr(
        jobs.extractor,
        "match_shared_place",
        lambda name, region, address, **_: _matched(
            "대원종합물류", "대전 서구 배재로220번길 16", "9708269", 36.32756908877426, 127.37135733594725
        ),
    )
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    place = jobs._strict_auto_save_place(result, _row())
    assert place is not None and place["name"] == "대원종합물류"


def test_s2_decorative_candidate_no_longer_blocks_map_verification(monkeypatch):
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"].update(
        name="온양리퍼브",
        region="아산시",
        address="충남 아산시 신동길 28 1층",
        lat=36.7768545891514,
        lng=127.034328127133,
        provider_place_id=None,
        canonical_place_key=None,
        source_text=CAP_S2,
        category="쇼핑",
    )
    result["candidates"] = [
        {"name": "— F——L——E——X ——", "region": None, "source": "marker", "confidence": 0.95},
        {"name": "—— F——L——E——X ——", "region": None, "source": "first_line", "confidence": 0.55},
        {"name": "아산리퍼브", "region": "천안", "source": "hashtag", "confidence": 0.45},
    ]
    result["signals"].update(auto_save_match=False, ai_matched_place=False, name_source="marker", coord_source="geocode")
    monkeypatch.setattr(
        jobs.extractor,
        "match_shared_place",
        lambda name, region, address, **_: _matched("온양리퍼브", "충남 아산시 신동길 28", "555", 36.7768, 127.0343),
    )
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    assert result["draft"]["provider_place_id"] == "kakao:555"
    place = jobs._strict_auto_save_place(result, _row())
    assert place is not None and place["name"] == "온양리퍼브"


def test_ai_matched_but_unverified_place_verified_when_caption_address_matches(monkeypatch):
    """AI가 지도에서 찾았어도 상호 표기가 달라 미검증이면, 캡션 주소가 맞을 때만 다시 확인한다."""
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"].update(
        name="악어마끼 망원점",
        region="망원동",
        address="서울 마포구 동교로9길 44",
        lat=37.5558245573592,
        lng=126.909552537114,
        provider_place_id="kakao:471278473",
        canonical_place_key="kakao:471278473",
        source_text=CAP_N02,
    )
    result["candidates"] = [
        {"name": "구구족 망원점", "region": "망원동", "source": "address", "confidence": 0.6},
        {"name": "맛양값 망원본점", "region": "망원동", "source": "address", "confidence": 0.6},
    ]
    result["signals"].update(auto_save_match=False, ai_matched_place=True, name_source="map_search")
    matched = {
        "name": "악어마끼 망원점",
        "road_address": "서울 마포구 동교로9길 44",
        "address": "서울 마포구 망원동 377-16",
        "lat": 37.5558245573592,
        "lng": 126.909552537114,
        "place_url": "https://place.map.kakao.com/471278473",
        "ambiguous": False,
        "verified_for_auto_save": True,
    }
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda name, region, address, **_: matched)
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    place = jobs._strict_auto_save_place(result, _row())
    assert place is not None and place["name"] == "악어마끼 망원점"


def test_ai_matched_without_caption_corroboration_stays_blocked(monkeypatch):
    """AI가 상호를 지어낸 장소(캡션에 상호·주소가 없다)는 재검증해도 자동 저장하지 않는다."""
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["draft"].update(
        name="더홀릭보드게임카페 대전둔산점",
        region="서구",
        address="대전 서구 둔지로 15",
        lat=36.35,
        lng=127.38,
        provider_place_id="kakao:199652325",
        canonical_place_key="kakao:199652325",
        source_text="대전, 1인 모듬돈까스+수제에이드 13,500원 미친가성비\n#대전맛집 #돈까스",
    )
    result["signals"].update(auto_save_match=False, ai_matched_place=True, name_source="map_search")
    monkeypatch.setattr(
        jobs.extractor,
        "match_shared_place",
        lambda name, region, address, **_: _matched("더홀릭보드게임카페 대전둔산점", "대전 서구 둔지로 15", "199652325", 36.35, 127.38),
    )
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is False
    assert jobs._strict_auto_save_place(result, _row()) is None


def test_ai_matched_with_ambiguous_reason_is_not_rechecked(monkeypatch):
    from app.services import place_analysis_jobs as jobs

    result = _blocked_result()
    result["signals"].update(auto_save_match=False, ai_matched_place=True, location_review_reason="multiple_matches")
    called = []
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: called.append(1))
    jobs._verify_link_location(result)
    assert called == []


# --------------------------------------------------------------------------- #
# 5. 오프라인 캡션 추출 — 잡음 제거·다중 오탐 수정, 진짜 다중 리스트는 유지
# --------------------------------------------------------------------------- #
def test_offline_s2_extraction_drops_divider_candidates():
    result = extractor.extract_place(text=CAP_S2, allow_network=False, allow_ai=False)
    names = [item["name"] for item in result["candidates"]]
    assert all("F——L" not in name for name in names)
    assert result["draft"]["name"] == "온양리퍼브"
    assert result["draft"]["address"] == "충남 아산시 신동길 28 1층"
    assert result["signals"]["multiple_places"] is False


def test_offline_s6_furniture_package_is_single_store():
    result = extractor.extract_place(text=CAP_S6, allow_network=False, allow_ai=False)
    assert result["signals"]["multiple_places"] is False
    assert result["draft"]["name"] == "리브로가구"
    assert result["draft"]["address"] == "경기 남양주시 와부읍 수레로 161"


def test_offline_s7_furniture_package_not_multi():
    result = extractor.extract_place(text=CAP_S7, allow_network=False, allow_ai=False)
    assert result["signals"]["multiple_places"] is False
    assert result["draft"]["address"] == "경기 하남시 검단산로 39"


CAP_T5 = (
    "대전 맛집 5개 소개합니다. 순서랑 순위는 무관하고 기준은 그냥 제가 좋아하고 자주 가는 곳들입니다.\n\n"
    "1.토미야 (월평동) - 토리텐 붓카케 9,500원\n"
    "2. 피제리아다알리 (지족동) - 마르게리따 23,000원\n"
    "3. 돈태일 - 제주 난축맛돈 등심 18,000원\n"
    "4. 숯골원냉면 (신성동) - 물냉면 11,000원\n"
    "5. 버거베이트 (도안동) - 더블치즈버거 11,900원\n\n"
    "#대전현지인맛집 #대전맛집추천"
)


def test_genuine_multi_list_still_multi_after_count_fix():
    result = extractor.extract_place(text=CAP_T5, allow_network=False, allow_ai=False)
    assert result["signals"]["multiple_places"] is True
    assert result["signals"]["multiple_place_count"] >= 2
    assert result["signals"]["auto_save_match"] is False
