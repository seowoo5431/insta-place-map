"""14차 P0: 비장소(#32·#35) 오인 차단과 다중 장소 후보 과다(#37) 완화 (2026-12-18).

38건 재측정 기준선(6cf3c07)에서 비장소 레시피 글 2건(#32 소시지야채볶음, #35 알리오 올리오)이
AI·지도 검색을 거치면서 요리 이름과 비슷한 국내 식당 주소·좌표를 얻었다(저장·자동 매칭 없음).
원인: 비장소 가드가 "지도 매칭이 있으면" 건너뛰어졌고, 지도 매칭 자체가 AI가 읽은 요리
이름으로 이뤄졌다. 캡션에 직접 적은 주소가 없으면 요리 이름 지도 매칭을 근거로 인정하지 않고,
다만 작성자가 캡션에 밝힌 상호(📍·라벨 등)가 지도 상호와 같은 가게일 때만 정상 장소로 둔다.

#37은 같은 7곳을 한국어 번호 목록과 영어 번역 번호 목록으로 두 번 적어(같은 번호 재시작)
장소 수가 16곳, 후보가 11개로 불어났고, 축제 1곳과 대표 주소의 같은 건물 상가까지 후보로
들어왔다. 번호 재시작 목록·축제를 빼고, 여러 곳 글에서는 지도 주소 검색의 다른 상가 후보를
붙이지 않으며, 여러 곳 글의 대표 좌표는 비운다(구름이 기준: 다중은 경고와 좌표 공란).
"""

from __future__ import annotations

import pytest

from app.services import extractor, geocode, multi_place, place_analysis_jobs

CAPTION_RECIPE_A = (
    "맥주 안주로 딱 좋은 두부김치입니다.\n"
    "레시피는 글 하단부에 있습니다. 자세한 레시피는 프로필 링크를 참고하세요!\n"
    "#요리스타그램 #집밥\n\n"
    "재료 : 두부, 김치, 돼지고기\n\n"
    "레시피\n1. 두부를 썰어 굽는다\n2. 김치를 볶는다\n\n"
    "#두부김치 #두부김치레시피"
)
CAPTION_RECIPE_B = (
    "10분만에 만드는 마늘 오일 파스타입니다!\n\n"
    "집에서 간단하게 해보세요. 레시피는 하단부에 첨부했습니다.\n\n"
    "🍝재료\n마늘, 파스타면, 올리브유\n\n"
    "🍝레시피\n1. 마늘을 약불로 볶는다\n2. 면을 넣고 섞는다\n\n"
    "#요리스타그램 #알리오올리오레시피"
)
CAPTION_AD_WITH_EXPLICIT_NAME = (
    "숯불구이 맛집 후기\n\n"
    "고기 질이 정말 좋아요.\n\n"
    "📍테스트숯불\n"
    "💰모둠 58,000원\n\n"
    "#광고 #서울맛집"
)
CAPTION_MULTI_LIST_WITH_TRANSLATION = (
    "예약 없는 무료 겨울 스팟 3곳\n\n"
    "① 달빛백화점 본점\n"
    "• 서울 강남구 달빛로 10\n\n"
    "② 구름백화점 본점\n"
    "• 서울 중구 구름로 20\n\n"
    "③ 한강 빛축제\n"
    "• 서울 영등포구 축제로 30\n\n"
    "3 Free Winter Spots in Seoul\n"
    "① Dalbit Department Store\n"
    "• 10, Dalbit-ro, Gangnam-gu, Seoul\n\n"
    "② Gureum Department Store\n"
    "• 20, Gureum-ro, Jung-gu, Seoul\n\n"
    "③ Han River Light Festival\n"
    "• 30, Festival-ro, Yeongdeungpo-gu, Seoul"
)
# 13차 #37 실제 캡션(38건 재측정): 한국어 ①~⑦ 목록을 영어로 한 번 더 번역해 적었다.
# 장소 6곳(축제 제외)·후보 5개·좌표 null이 유지되어야 한다.
CAPTION_CASE37_TRANSLATION_SPOTS = (
    "예약 없는 무료 크리스마스 스팟 7곳\n\n"
    "① 현대백화점 압구정본점\n"
    "• 서울 강남구 압구정로 165\n\n"
    "② 롯데백화점 본점\n"
    "• 서울 중구 남대문로 81\n\n"
    "③ 코엑스 별마당도서관\n"
    "• 서울 강남구 영동대로 513\n\n"
    "④ 용산 아이파크몰\n"
    "• 서울 용산구 한강대로23길 55 (도파민 스테이션 – 용산역 통로 / 4층 테라스, 더 가든)\n\n"
    "⑤ 신세계백화점 본점\n"
    "• 서울 중구 소공로 63\n\n"
    "⑥ 청계천 서울빛초롱축제\n"
    "• 서울 중구 다동 1 청계천 일대\n\n"
    "⑦ 영등포 타임스퀘어\n"
    "• 서울 영등포구 영중로 15 (1층 아트리움)\n\n"
    "7 Free Christmas Spots in Seoul\n"
    "① Hyundai Department Store – Apgujeong Main Store\n"
    "• 165, Apgujeong-ro, Gangnam-gu, Seoul\n"
    "② Lotte Department Store – Main Store\n"
    "• 81, Namdaemun-ro, Jung-gu, Seoul\n"
    "③ COEX Starfield Library\n"
    "• 513, Yeongdong-daero, Gangnam-gu, Seoul\n"
    "④ Yongsan I'Park Mall\n"
    "• 55, Hangang-daero 23-gil, Yongsan-gu, Seoul (Dopamine Station – Yongsan Station Passageway / 4F Terrace & The Garden)\n"
    "⑤ Shinsegae Department Store \n"
    "• 63, Sogong-ro, Jung-gu, Seoul\n"
    "⑥ Seoul Lantern Festival – Cheonggyecheon Stream\n"
    "• 1, Da-dong, Jung-gu, Seoul \n"
    "⑦ 1F, Yeongdeungpo Times Square\n"
    "• 15, Yeongjung-ro, Yeongdeungpo-gu, Seoul \n\n"
    "#seoultravel #seoultrip #크리스마스명소 #압구정현대백화점 #christmastree"
)
# 12차 #4 실제 캡션: `#광고` 글이지만 레시피 신호는 없는 정상 식당 게시물이다.
CAPTION_CASE4_AD = (
    "메로구이를 덮밥으로 만들어주는 용산 찐맛집.\n"
    "살면서 먹은 음식 중에 가장 입안 꽉차게 맛있었던거 같음\n"
    "메로구이에서 랍스타 집게발 맛이 났다니까요\n"
    "식감도 미쳤고 크기도 괴물이고 걍 미쳤슴\n"
    "장어덮밥도 특으로 시켰더니 저래 나와요 ..\n"
    "오차즈케로 마무리하니까 소화도 잘되는 느낌(?)\n"
    "돈값하는 집이니까 중요한 날 언젠가 꼭 제발 가보시기를 ,,\n\n"
    "📍#용산 #우나\n"
    "💰히츠마부시(특) 58,000원/ 명란 메로마부시(특) 68,000원\n"
    "🕒11:30~22:00(브레이크 15-17시)\n"
    "❌휴무 없음❌\n\n"
    "#광고#용산맛집#장어덮밥"
)
# 14차 P0: 서로 다른 식당 2곳과 카페 2곳을 각각 1·2번으로 적은 글(번호가 다시 시작된다).
CAPTION_NUMBER_RESTART_DISTINCT = (
    "서울 맛집 4곳\n\n"
    "1. 한옥식당\n"
    "• 서울 종로구 북촌로 12\n\n"
    "2. 골목분식\n"
    "• 서울 마포구 연남로 34\n\n"
    "1. 달빛커피\n"
    "• 서울 강남구 가로수길 56\n\n"
    "2. 구름베이커리\n"
    "• 서울 용산구 이태원로 78"
)


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


def _fake_map_place(name: str, address: str) -> dict:
    return {
        "name": name,
        "road_address": address,
        "address": address,
        "lat": 37.55,
        "lng": 126.92,
        "place_url": "https://place.map.kakao.com/1234567",
        "verified_for_auto_save": False,
        "ambiguous": False,
    }


def _patch_ai_map(monkeypatch, *, ai_fields: dict, matched: dict):
    monkeypatch.setattr(extractor.ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **_kwargs: True)
    monkeypatch.setattr(extractor.ai_extractor, "extract_fields", lambda *_a, **_k: ai_fields)
    monkeypatch.setattr(extractor, "match_shared_place", lambda *_a, **_k: matched)
    monkeypatch.setattr(geocode, "geocode", lambda *_a, **_k: (37.55, 126.92, "exact"))


# --------------------------------------------------------------------------- #
# A. #32·#35형: 레시피 글 + 요리 이름 지도 매칭 → 장소로 확정하지 않는다
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "caption, dish, matched_name, address",
    [
        (CAPTION_RECIPE_A, "두부김치", "두부김치", "서울 마포구 와우산로 100"),
        (CAPTION_RECIPE_B, "마늘 오일 파스타", "마늘오일파스타", "서울 종로구 대학로 50"),
    ],
)
def test_recipe_post_dish_name_map_match_does_not_create_place_draft(
    monkeypatch, caption, dish, matched_name, address
):
    matched = _fake_map_place(matched_name, address)
    _patch_ai_map(
        monkeypatch,
        ai_fields={
            "name": dish, "region": "서울", "address": None, "category": "음식점",
            "menus": [], "summary": "레시피 소개.", "tags": ["요리"],
        },
        matched=matched,
    )

    result = extractor.extract_place(text=caption, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert signals.get("non_place_guard") is True
    assert signals.get("non_place_signal") == "recipe"
    assert draft["address"] is None
    assert draft["name"] == "이름 미확인"
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert draft["canonical_place_key"] is None
    assert signals.get("coord_source") == "non_place_blocked"
    assert signals["auto_save_match"] is False
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))
    assert extractor.NON_PLACE_WARNING in result["warnings"]


def test_ad_post_with_caption_explicit_name_keeps_same_map_place(monkeypatch):
    """12차 #4형: `#광고`가 있어도 작성자가 📍로 밝힌 상호가 지도 상호와 같으면 정상 장소다."""
    matched = _fake_map_place("테스트숯불 역삼점", "서울 강남구 테헤란로 10")
    matched["verified_for_auto_save"] = True
    _patch_ai_map(
        monkeypatch,
        ai_fields={
            "name": "테스트숯불 역삼점", "region": "강남구", "address": None, "category": "음식점",
            "menus": [], "summary": "숯불구이.", "tags": [],
        },
        matched=matched,
    )

    result = extractor.extract_place(text=CAPTION_AD_WITH_EXPLICIT_NAME, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert not signals.get("non_place_guard")
    assert draft["address"] == "서울 강남구 테헤란로 10"
    assert draft["lat"] == pytest.approx(37.55) and draft["lng"] == pytest.approx(126.92)
    assert draft["provider_place_id"] == "kakao:1234567"


def test_recipe_post_with_caption_address_is_not_guarded():
    caption = (
        "집에서 만드는 레시피 공유\n\n"
        "📍달빛키친\n"
        "서울 종로구 달빛로1길 40-37\n\n"
        "#레시피 #요리"
    )
    result = _extract(caption)
    assert not result["signals"].get("non_place_guard")
    assert result["draft"]["address"] == "서울 종로구 달빛로1길 40-37"


# --------------------------------------------------------------------------- #
# B. #37형: 번역 반복 목록·축제·주소 상가 후보와 다중 좌표
# --------------------------------------------------------------------------- #
def test_multi_place_translation_list_and_festival_are_not_double_counted():
    result = _extract(CAPTION_MULTI_LIST_WITH_TRANSLATION)
    draft, signals = result["draft"], result["signals"]
    names = [row["name"] for row in result["candidates"]]

    assert signals["multiple_places"] is True
    assert signals["multiple_place_count"] == 2
    assert len(result["candidates"]) <= 2
    assert any("여러 곳(2곳)" in warning for warning in result["warnings"])
    # 축제는 장소 후보로 내리지 않는다.
    assert all("축제" not in name and "Festival" not in name for name in names)
    # 번역 목록의 영문 이름이 같은 장소 후보로 또 나오지 않는다.
    assert all("Department Store" not in name for name in names)
    # 대표도 축제가 아니라 같은 목록의 첫 장소다.
    assert draft["name"] == "달빛백화점 본점"
    assert draft["address"] == "서울 강남구 달빛로 10"


def test_multi_place_draft_never_keeps_a_pin_even_when_geocode_succeeds(monkeypatch):
    monkeypatch.setattr(geocode, "geocode", lambda *_a, **_k: (37.5665, 126.9780, "exact"))
    for caption in (
        "서울 카페 3곳\n① 달빛카페\n• 서울 종로구 달빛로1길 40-37\n"
        "② 구름카페\n• 서울 마포구 구름로 71-12\n③ 별빛다방\n• 서울 관악구 별빛로14길 71 3층",
        CAPTION_MULTI_LIST_WITH_TRANSLATION,
    ):
        result = _extract(caption)
        draft, signals = result["draft"], result["signals"]
        assert signals["multiple_places"] is True
        assert draft["lat"] is None and draft["lng"] is None
        assert draft["coord_accuracy"] is None
        assert signals["auto_save_match"] is False
        assert "여러 곳" in " ".join(result["warnings"])


def test_multi_place_candidates_do_not_append_address_search_neighbors(monkeypatch):
    """여러 곳 글에서는 대표 주소의 같은 건물 상가(캡션 밖 장소)를 후보로 붙이지 않는다."""
    neighbors = [
        {"name": "건물상가A", "region": None},
        {"name": "건물상가B", "region": None},
        {"name": "건물상가C", "region": None},
    ]
    called = {"n": 0}

    def fake_place_from_address(*_args, **_kwargs):
        called["n"] += 1
        return None, neighbors

    monkeypatch.setattr(extractor, "place_from_address", fake_place_from_address)
    monkeypatch.setattr(extractor, "_name_strength", lambda *_a, **_k: (0.55, False))

    result = _extract(CAPTION_MULTI_LIST_WITH_TRANSLATION)
    names = [row["name"] for row in result["candidates"]]

    assert result["signals"]["multiple_places"] is True
    assert all(not name.startswith("건물상가") for name in names)
    assert all("address" != row["source"] for row in result["candidates"])


def test_verify_link_location_skips_guarded_and_multi_results(monkeypatch):
    called: list[str] = []
    monkeypatch.setattr(
        extractor, "match_shared_place",
        lambda *_a, **_k: called.append("called") or None,
    )
    for signal in ({"non_place_guard": True}, {"multiple_places": True}):
        result = {
            "draft": {"name": "테스트", "region": "강남구", "address": None, "lat": None, "lng": None},
            "signals": {**signal, "auto_save_match": False},
            "needs_review": [],
            "candidates": [],
        }
        place_analysis_jobs._verify_link_location(result)
        assert result["draft"]["lat"] is None
    assert called == []


def test_extract_api_does_not_refill_or_geocode_for_multiple_places(client, login, bearer, monkeypatch):
    calls: list[str] = []

    def fake_extract(**_kwargs):
        return {
            "draft": {"name": "별마당도서관", "region": "강남구", "address": "서울 강남구 영동대로 513",
                      "category": "기타", "lat": None, "lng": None, "coord_accuracy": None,
                      "source_platform": "instagram"},
            "confidence": 0.4, "candidates": [{"name": "롯데백화점 본점"}],
            "warnings": ["여러 곳(6곳)이 담긴 글이에요."],
            "source_platform": "instagram", "source_label": "인스타그램",
            "signals": {"multiple_places": True, "multiple_place_count": 6,
                        "coord_source": "multiple_places_blocked", "auto_save_match": False},
            "needs_review": ["name", "address", "coords"], "seek_text": True,
        }

    def fake_geocode(*args, **kwargs):
        calls.append(str(args))
        return 37.4979, 127.0276, "exact"

    monkeypatch.setattr(extractor, "extract_place", fake_extract)
    monkeypatch.setattr("app.main.geocode.geocode", fake_geocode)
    headers = bearer(login()["access_token"])
    response = client.post(
        "/api/places/extract", headers=headers,
        json={"url": "https://www.instagram.com/reel/Dg7kzTfybMz/", "save": False},
    )
    assert response.status_code == 200, response.text
    draft = response.json()["draft"]
    assert draft["lat"] is None and draft["lng"] is None
    assert calls == []


def test_extract_many_excludes_festival_from_place_list():
    result = multi_place.extract_many(None, CAPTION_MULTI_LIST_WITH_TRANSLATION, 30)
    names = [item["draft"]["name"] for item in result["items"]]

    assert result["count"] == 2
    assert "달빛백화점 본점" in names and "구름백화점 본점" in names
    assert all("축제" not in name and "Festival" not in name for name in names)


# --------------------------------------------------------------------------- #
# C. 14차 P0: 📍+요리명 한 줄이 붙어도 레시피 가드는 유지된다
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "caption, dish, matched_name, address",
    [
        (CAPTION_RECIPE_A, "두부김치", "두부김치", "서울 마포구 와우산로 100"),
        (CAPTION_RECIPE_B, "마늘 오일 파스타", "마늘오일파스타", "서울 종로구 대학로 50"),
    ],
)
def test_recipe_post_with_pin_dish_name_stays_guarded(monkeypatch, caption, dish, matched_name, address):
    """`📍두부김치`처럼 요리명을 핀으로 적어도 이름 일치만으로 가드를 풀지 않는다."""
    matched = _fake_map_place(matched_name, address)
    _patch_ai_map(
        monkeypatch,
        ai_fields={
            "name": dish, "region": "서울", "address": None, "category": "음식점",
            "menus": [], "summary": "레시피 소개.", "tags": ["요리"],
        },
        matched=matched,
    )

    result = extractor.extract_place(text=f"📍{dish}\n{caption}", allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert signals.get("non_place_guard") is True
    assert signals.get("non_place_signal") == "recipe"
    assert draft["name"] == "이름 미확인"
    assert draft["address"] is None
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert draft["provider_place_id"] is None
    assert draft["canonical_place_key"] is None
    assert signals.get("coord_source") == "non_place_blocked"
    assert signals["auto_save_match"] is False
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))
    assert extractor.NON_PLACE_WARNING in result["warnings"]


def test_ingredient_and_cooking_steps_alone_trigger_recipe_guard(monkeypatch):
    """`레시피`라는 낱말이 없어도 재료·조리 순서가 있으면 비장소 레시피 신호다."""
    caption = (
        "📍두부김치\n"
        "재료 : 두부, 김치, 돼지고기\n"
        "1. 두부를 썰어 굽는다\n"
        "2. 김치를 볶는다"
    )
    matched = _fake_map_place("두부김치", "서울 마포구 와우산로 100")
    _patch_ai_map(
        monkeypatch,
        ai_fields={
            "name": "두부김치", "region": "서울", "address": None, "category": "음식점",
            "menus": [], "summary": "조리법.", "tags": [],
        },
        matched=matched,
    )
    result = extractor.extract_place(text=caption, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert signals.get("non_place_guard") is True
    assert signals.get("non_place_signal") == "recipe"
    assert draft["name"] == "이름 미확인"
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["address"] is None


def test_real_case4_ad_post_with_explicit_store_name_is_not_recalled(monkeypatch):
    """회귀: 12차 #4 `우나 용산본점` 같은 정상 `#광고` 상호(레시피 신호 없음)는 그대로 장소다."""
    assert extractor._non_place_signal(CAPTION_CASE4_AD) == "promo"
    matched = _fake_map_place("우나 용산본점", "서울 용산구 한강대로 37")
    matched["verified_for_auto_save"] = True
    _patch_ai_map(
        monkeypatch,
        ai_fields={
            "name": "우나 용산본점", "region": "용산구", "address": None, "category": "음식점",
            "menus": [], "summary": "메로구이.", "tags": [],
        },
        matched=matched,
    )

    result = extractor.extract_place(text=CAPTION_CASE4_AD, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert not signals.get("non_place_guard")
    assert signals.get("coord_source") != "non_place_blocked"
    assert draft["name"] == "우나 용산본점"
    assert draft["address"] == "서울 용산구 한강대로 37"
    assert draft["lat"] == pytest.approx(37.55) and draft["lng"] == pytest.approx(126.92)
    assert draft["provider_place_id"] == "kakao:1234567"
    assert extractor.NON_PLACE_WARNING not in result["warnings"]


# --------------------------------------------------------------------------- #
# D. 14차 P0: 번호가 다시 시작해도 서로 다른 장소 목록은 누락하지 않는다
# --------------------------------------------------------------------------- #
def test_restarted_numbered_list_with_different_places_keeps_all():
    """1·2번 식당 목록과 1·2번 카페 목록이 번호만 같다고 앞 두 곳만 남지 않는다."""
    assert extractor._numbered_place_lines(CAPTION_NUMBER_RESTART_DISTINCT) == [
        "한옥식당", "골목분식", "달빛커피", "구름베이커리",
    ]
    # 주소가 없는 번호 재시작 목록도 같은 규칙으로 모두 남긴다.
    plain = "서울 맛집 4곳\n1. 한옥식당\n2. 골목분식\n1. 달빛커피\n2. 구름베이커리\n#서울맛집"
    assert extractor._numbered_place_lines(plain) == [
        "한옥식당", "골목분식", "달빛커피", "구름베이커리",
    ]

    result = _extract(CAPTION_NUMBER_RESTART_DISTINCT)
    names = [result["draft"]["name"], *[row["name"] for row in result["candidates"]]]

    assert result["signals"]["multiple_places"] is True
    assert result["signals"]["multiple_place_count"] == 4
    assert result["draft"]["lat"] is None and result["draft"]["lng"] is None
    assert any("여러 곳(4곳)" in warning for warning in result["warnings"])
    for expected in ("한옥식당", "골목분식", "달빛커피", "구름베이커리"):
        assert expected in names


def test_case37_translation_list_result_is_preserved():
    """유지: #37은 16곳→6곳, 후보 8→5, 좌표 null 결과를 그대로 유지한다."""
    result = _extract(CAPTION_CASE37_TRANSLATION_SPOTS)
    draft, signals = result["draft"], result["signals"]
    names = [row["name"] for row in result["candidates"]]

    assert signals["multiple_places"] is True
    assert signals["multiple_place_count"] == 6
    assert len(result["candidates"]) == 5
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert signals.get("coord_source") == "multiple_places_blocked"
    assert signals["auto_save_match"] is False
    assert any("여러 곳(6곳)" in warning for warning in result["warnings"])
    assert all("축제" not in name and "Festival" not in name for name in names)
    assert all("Department Store" not in name and "Park Mall" not in name for name in names)
    assert "청계천 서울빛초롱축제" not in names
