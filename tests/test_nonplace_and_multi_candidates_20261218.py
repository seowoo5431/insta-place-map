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
