"""해외 오배치 안전장치(3차 A, 2026-12-18) 회귀 테스트.

배경(D-4 실측): 도쿄·오사카 캡션 4건에서 지도 검색이 **같은 이름의 국내 가게**를 찾아
서울 성수·잠실·부산 좌표를 붙였고, 1건은 `exact`(정확)로 표시됐다.
해외 지오코딩을 넣기 전까지는 해외 신호 + 국내 좌표 조합을 확정하지 않는다.

- D-4 캡션 4건은 어떤 경우에도 `exact`가 되지 않고 좌표가 비워진다.
- 국내 정상 케이스(성심당·런던베이글뮤지엄·파리바게뜨·도쿄 여행 준비 글)는 그대로 둔다.
- 좌표가 실제로 해외면(도쿄 35.6, 139.7) 지우지 않는다.
"""

from __future__ import annotations

import pytest

from app.services import capture, extractor, geocode, overseas

# D-4 실측에 쓴 캡션 그대로(2026-12-18, 도쿄·오사카 4건).
D4_CAPTIONS = (
    "모토무라 규카츠 시부야점",
    "도쿄 츠키지한 무로마치점",
    "타코야키 쥬하치반 도톤보리 1-7",
    "이치란라멘 도톤보리점",
)

DOMESTIC_VENUE = {
    "name": "모토무라 규카츠 성수점",
    "place_url": "https://place.map.kakao.com/1",
    "lat": 37.5445,
    "lng": 127.0550,
    "road_address": "서울 성동구 성수이로 1",
    "address": "서울 성동구 성수이로 1",
    "precision": "exact",
    "category": "맛집",
}


def _result(query: str, venue: dict) -> dict:
    return {"query": query, "provider": "kakao", "cached": False, "warnings": [], "items": [venue]}


def _map_returns(monkeypatch, venue: dict | None) -> None:
    """지도 검색이 항상 `venue` 하나를 돌려주게 한다(같은 이름의 국내 가게 오매칭 재현)."""

    def fake(query: str, **_kwargs):
        return _result(query, venue) if venue else {"query": query, "items": [], "warnings": [], "cached": False}

    monkeypatch.setattr(geocode, "search_places", fake)


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


def _extract_net(text: str) -> dict:
    """지도 검색을 쓰는 경로(실서버와 같게 네트워크 허용, AI는 끔)."""
    return extractor.extract_place(text=text, allow_network=True, allow_ai=False)


# --------------------------------------------------------------------------- #
# D-4 캡션 4건: 국내 좌표가 잡혀도 확정하지 않는다
# --------------------------------------------------------------------------- #
def test_d4_overseas_captions_never_get_domestic_exact_coords(monkeypatch):
    _map_returns(monkeypatch, DOMESTIC_VENUE)
    for caption in D4_CAPTIONS:
        result = _extract(caption)
        draft = result["draft"]
        assert draft["lat"] is None, caption
        assert draft["lng"] is None, caption
        assert draft["coord_accuracy"] is None, caption
        assert "coords" in result["needs_review"], caption
        assert overseas.OVERSEAS_COORD_WARNING in result["warnings"], caption
        assert result["signals"]["overseas_signal"], caption
        assert result["signals"]["auto_save_match"] is False, caption
        assert result["signals"].get("location_review_reason") == "overseas_signal", caption


def test_guarded_draft_drops_domestic_address_and_place_key(monkeypatch):
    """지도가 찾은 '다른 가게'의 주소·장소 id도 함께 비운다(화면에 남기면 오해를 만든다)."""
    _map_returns(monkeypatch, DOMESTIC_VENUE)
    draft = {
        "name": "모토무라 규카츠 시부야점",
        "region": "성수동",
        "address": "서울 성동구 성수이로 1",
        "lat": 37.5445,
        "lng": 127.0550,
        "coord_accuracy": "exact",
        "provider_place_id": "12345",
        "canonical_place_key": "12345",
    }
    signal = overseas.guard_draft(draft, "모토무라 규카츠 시부야점")
    assert signal == "시부야"
    assert draft["lat"] is None and draft["lng"] is None and draft["coord_accuracy"] is None
    assert draft["address"] is None and draft["region"] is None
    assert draft["provider_place_id"] is None and draft["canonical_place_key"] is None
    # 캡션에서 읽은 이름은 그대로 둔다.
    assert draft["name"] == "모토무라 규카츠 시부야점"


def test_verified_overseas_coordinate_is_kept():
    """좌표가 실제로 해외면(도쿄) 지우지 않는다 — 검증된 값은 확정해도 된다."""
    draft = {
        "name": "이치란라멘 도톤보리점",
        "region": None,
        "address": None,
        "lat": 34.6687,
        "lng": 135.5030,
        "coord_accuracy": "exact",
    }
    assert overseas.guard_draft(draft, "이치란라멘 도톤보리점") is None
    assert draft["lat"] == 34.6687 and draft["coord_accuracy"] == "exact"


# --------------------------------------------------------------------------- #
# 국내 정상 케이스는 그대로
# --------------------------------------------------------------------------- #
def test_domestic_captions_keep_exact_domestic_coords(monkeypatch):
    """해외 신호가 없는 국내 캡션은 지도가 준 정확 좌표를 그대로 쓴다(오탐 0)."""
    venues = {
        "성심당": {
            "name": "성심당 본점", "place_url": "https://place.map.kakao.com/2",
            "lat": 36.3270, "lng": 127.4270,
            "road_address": "대전광역시 중구 대종로480번길 15",
            "address": "대전광역시 중구 대종로480번길 15",
            "precision": "exact", "category": "베이커리",
        },
        "런던베이글뮤지엄": {
            "name": "런던베이글뮤지엄 안국점", "place_url": "https://place.map.kakao.com/3",
            "lat": 37.5765, "lng": 126.9850,
            "road_address": "서울 종로구 계동길 57", "address": "서울 종로구 계동길 57",
            "precision": "exact", "category": "카페",
        },
        "파리바게뜨": {
            "name": "파리바게뜨 대전둔산점", "place_url": "https://place.map.kakao.com/4",
            "lat": 36.3510, "lng": 127.3780,
            "road_address": "대전광역시 서구 둔산로 100", "address": "대전광역시 서구 둔산로 100",
            "precision": "exact", "category": "베이커리",
        },
        "어니언": {
            "name": "어니언 성수", "place_url": "https://place.map.kakao.com/5",
            "lat": 37.5445, "lng": 127.0557,
            "road_address": "서울 성동구 아차산로9길 8", "address": "서울 성동구 아차산로9길 8",
            "precision": "exact", "category": "카페",
        },
    }

    def fake(query: str, **_kwargs):
        for key, venue in venues.items():
            if key in query:
                return _result(query, venue)
        return {"query": query, "items": [], "warnings": [], "cached": False}

    monkeypatch.setattr(geocode, "search_places", fake)
    cases = (
        "성심당 본점 대전 중구 대종로480번길 15",
        # 국내 브랜드 이름에 해외 도시 이름이 들어간 경우(약한 신호는 위치 표현일 때만).
        "런던베이글뮤지엄 안국점",
        "파리바게뜨 대전둔산점",
        # 여행 준비 글에서 해외 도시를 언급만 한 국내 카페.
        "도쿄 여행 준비하며 저장한 성수 카페 어니언",
        "중국집 짬뽕 맛집 대전",
    )
    for caption in cases:
        result = _extract(caption)
        draft = result["draft"]
        assert draft["lat"] is not None, caption
        assert draft["lng"] is not None, caption
        assert draft["coord_accuracy"] in ("exact", "approx"), caption
        # 정확 좌표면 검토 목록에 coords가 없어야 한다(안전장치가 붙이지 않음).
        if draft["coord_accuracy"] == "exact":
            assert "coords" not in result["needs_review"], caption
        assert result["signals"].get("overseas_signal") is None, caption


def test_domestic_result_keeps_exact_coords_untouched():
    """국내 캡션이면 `guard_result`가 아무것도 바꾸지 않는다(정확 좌표 유지)."""
    result = {
        "draft": {
            "name": "성심당 본점", "region": "은행동", "address": "대전 중구 대종로480번길 15",
            "lat": 36.3270, "lng": 127.4270, "coord_accuracy": "exact",
            "provider_place_id": "2",
        },
        "needs_review": ["menus"],
        "warnings": [],
        "signals": {"auto_save_match": True},
    }
    assert overseas.guard_result(result, "성심당 본점 대전 중구 대종로480번길 15") is None
    assert result["draft"]["coord_accuracy"] == "exact"
    assert result["draft"]["lat"] == 36.3270
    assert result["signals"]["auto_save_match"] is True
    assert "coords" not in result["needs_review"]


def test_city_names_are_city_grade_not_strong():
    """5차 A: 뉴욕·파리 같은 도시 이름은 '도시 등급'(감점)이라 좌표를 비우지 않는다."""
    assert overseas.classify("런던베이글뮤지엄 안국점") == ("런던", "city")
    assert overseas.classify("파리바게뜨 대전둔산점") == ("파리", "city")
    assert overseas.classify("뉴욕베이글마켓") == ("뉴욕", "city")
    assert overseas.classify("도쿄 여행 준비") == ("도쿄", "city")
    assert overseas.classify("모토무라 규카츠 시부야점") == ("시부야", "strong")
    # 다른 뜻으로도 쓰는 낱말(세부=details)은 위치 표현이 붙을 때만 도시로 본다.
    assert overseas.classify("예약 세부 정보는 프로필에") is None
    assert overseas.classify("발리볼 동호인 모임") is None
    assert overseas.classify("세부에서 먹은 삼겹살") == ("세부", "city")


def test_city_name_in_domestic_venue_keeps_coords(monkeypatch):
    """5차 A: `뉴욕베이글마켓`(서울 마포구) — 상호 속 도시 이름만으로 핀을 잃지 않는다."""
    caption = (
        "망원동에 위치한 [ 뉴욕베이글 마켓 ] 입니다\n"
        "📍망원동 #뉴욕베이글마켓\n📍서울 마포구 월드컵로13길 69 1층\n"
    )
    _map_returns(monkeypatch, {
        "name": "뉴욕베이글마켓", "place_url": "https://place.map.kakao.com/9",
        "lat": 37.5561, "lng": 126.9045,
        "road_address": "서울 마포구 월드컵로13길 69", "address": "서울 마포구 월드컵로13길 69",
        "precision": "exact", "category": "카페",
    })
    result = _extract_net(caption)
    draft = result["draft"]
    assert draft["lat"] is not None and draft["lng"] is not None
    assert draft["coord_accuracy"] == "exact"
    assert "coords" not in result["needs_review"]
    assert result["signals"].get("overseas_signal") is None
    assert result["signals"].get("overseas_city_hint") == "뉴욕"


def test_city_mentioned_in_caption_keeps_coords(monkeypatch):
    """5차 A: `성수온실` — 본문의 `도쿄에서만 먹던`은 음식 유래 표현이라 핀을 잃으면 안 된다."""
    caption = (
        "성수에서 약속이 있다면 저장하세요!\n"
        "도쿄에서만 먹던 스테이크 파스타를 한식 베이스로 풀어낸 집이에요.\n"
        "📍성수온실 성수본점\n📍서울 성동구 왕십리로4길 26-14(뚝섬역)\n"
    )
    _map_returns(monkeypatch, {
        "name": "성수온실 성수본점", "place_url": "https://place.map.kakao.com/8",
        "lat": 37.5445, "lng": 127.0550,
        "road_address": "서울 성동구 왕십리로4길 26-14", "address": "서울 성동구 왕십리로4길 26-14",
        "precision": "exact", "category": "양식",
    })
    result = _extract_net(caption)
    draft = result["draft"]
    assert draft["lat"] is not None
    assert draft["coord_accuracy"] in ("exact", "approx")
    assert result["signals"].get("overseas_signal") is None
    assert result["signals"].get("overseas_city_hint") == "도쿄"


CITY_BRAND_CASES = (
    ("뉴욕제과 대전점", "서울 마포구 월드컵로13길 69"),
    ("도쿄치킨 강남점", "서울 강남구 테헤란로1길 10"),
    ("파리바게뜨 대전둔산점", "대전 서구 둔산로 100"),
    ("런던베이글뮤지엄 안국점", "서울 종로구 계동길 57"),
    ("홍콩반점0410 성수점", "서울 성동구 아차산로 100"),
    ("방콕야시장 홍대점", "서울 마포구 양화로 150"),
)


@pytest.mark.parametrize("venue_name,address", CITY_BRAND_CASES)
def test_city_named_domestic_brands_keep_their_pin(monkeypatch, venue_name, address):
    """도시 이름이 들어간 국내 상호(뉴욕·도쿄·파리·런던·홍콩·방콕)는 핀을 지킨다."""
    caption = f"오늘 다녀온 곳\n📍{venue_name}\n📍{address}\n#맛집"
    _map_returns(monkeypatch, {
        "name": venue_name, "place_url": "https://place.map.kakao.com/10",
        "lat": 37.55, "lng": 126.92, "road_address": address, "address": address,
        "precision": "exact", "category": "맛집",
    })
    result = _extract_net(caption)
    draft = result["draft"]
    assert draft["lat"] is not None, venue_name
    assert draft["coord_accuracy"] in ("exact", "approx"), venue_name
    assert result["signals"].get("overseas_signal") is None, venue_name
    assert result["signals"].get("overseas_city_hint"), venue_name


def test_city_name_without_domestic_address_is_downgraded_not_blanked():
    """국내 주소로 확인되지 않으면 비우지 않고 '대략'으로 낮춘다(감점)."""
    draft = {
        "name": "도쿄 라멘", "region": None, "address": None,
        "lat": 37.55, "lng": 126.92, "coord_accuracy": "exact",
    }
    result = {
        "draft": draft, "needs_review": [], "warnings": [],
        "signals": {"auto_save_match": True}, "confidence": 0.8,
    }
    assert overseas.guard_result(result, "도쿄 라멘 오마카세 후기") is None
    assert draft["lat"] == 37.55
    assert draft["coord_accuracy"] == "approx"
    assert "coords" in result["needs_review"]
    assert result["signals"]["overseas_city_hint"] == "도쿄"
    assert result["confidence"] == 0.74


def test_city_name_confirmed_by_domestic_address_only_deducts():
    """국내 주소로 확인되면 좌표·정확도는 그대로, 신뢰도만 감점한다."""
    draft = {
        "name": "뉴욕베이글마켓", "region": "망원", "address": "서울 마포구 월드컵로13길 69",
        "lat": 37.5561, "lng": 126.9045, "coord_accuracy": "exact",
    }
    result = {
        "draft": draft, "needs_review": [], "warnings": [],
        "signals": {"auto_save_match": True}, "confidence": 0.8,
    }
    assert overseas.guard_result(result, "📍서울 마포구 월드컵로13길 69") is None
    assert draft["coord_accuracy"] == "exact"
    assert "coords" not in result["needs_review"]
    assert result["signals"]["overseas_city_hint"] == "뉴욕"
    assert result["signals"]["auto_save_match"] is True
    assert result["confidence"] == 0.74



def test_strong_and_language_signals_are_detected():
    assert overseas.detect("모토무라 규카츠 시부야점") == "시부야"
    assert overseas.detect("타코야키 쥬하치반 도톤보리 1-7") == "도톤보리"
    assert overseas.detect("도쿄 渋谷のラーメン") in ("일본어",)
    assert overseas.detect("도쿄도 시부야구 1-2-3") in ("일본 주소", "시부야")
    assert overseas.detect("Tokyo, Japan") == "Tokyo"
    assert overseas.detect("도쿄에서 먹은 규카츠") == "도쿄"


# --------------------------------------------------------------------------- #
# B. 이름 덮어쓰기 방지(5차 B)
# --------------------------------------------------------------------------- #
def test_unrelated_names_are_detected():
    """`꼬꼬랜드`와 `CAFE AZ`는 전혀 다른 이름이다."""
    assert extractor._name_unrelated("꼬꼬랜드", "CAFE AZ", "여기가 꼬꼬랜드라고") is True
    # 같은 가게의 표기 차이·지점 추가·영문→한글 공식명은 다른 이름이 아니다.
    assert extractor._name_unrelated("고로고로 용산", "고로고로 용산점") is False
    assert extractor._name_unrelated("꼬꼬랜드", "꼬꼬랜드 홍대점") is False
    assert extractor._name_unrelated("No Words", "노워즈 경주점") is False
    # 본문에 적힌 이름은 작성자가 쓴 표기라 덮어써도 된다.
    assert extractor._name_unrelated("CAP", "캡", "#캡 #CAP 성수 카페") is False


def test_ai_name_survives_map_offering_another_store(monkeypatch):
    """5차 B: 같은 주소의 다른 업소 이름(CAFE AZ)이 AI가 찾은 `꼬꼬랜드`를 덮지 않는다."""
    monkeypatch.setattr(extractor.ai_extractor, "available", lambda *a, **k: True)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **k: True)
    monkeypatch.setattr(extractor.ai_extractor, "extract_fields", lambda *a, **k: {"name": "꼬꼬랜드"})
    monkeypatch.setattr(extractor.ai_extractor, "model_name", lambda: "test-model")
    monkeypatch.setattr(
        extractor,
        "match_shared_place",
        lambda *a, **k: {
            "name": "CAFE AZ", "place_url": "https://place.map.kakao.com/7",
            "lat": 37.5547, "lng": 126.9236,
            "road_address": "서울 마포구 와우산로19길 18", "address": "서울 마포구 와우산로19길 18",
            "precision": "exact", "category": "카페",
        },
    )
    caption = (
        "홍대 200평 놀이동산?\n여기가 꼬꼬랜드라고 닭요리 전문점인데\n"
        "< 꼬꼬랜드 >\n*위치 : 서울 마포구 와우산로19길 18 1,2층\n"
    )
    result = extractor.extract_place(text=caption, allow_network=False, allow_ai=True)
    draft = result["draft"]
    assert draft["name"] == "꼬꼬랜드", draft["name"]
    assert "name" in result["needs_review"]



# --------------------------------------------------------------------------- #
# 캡처 경로
# --------------------------------------------------------------------------- #
def test_capture_text_hint_is_guarded(monkeypatch):
    """캡처 카드도 같은 안전장치를 지난다(텍스트 단서가 해외 신호일 때)."""
    _map_returns(monkeypatch, DOMESTIC_VENUE)
    item = capture.extract_capture(
        0,
        b"",
        text_hint="모토무라 규카츠 시부야점",
        engine=None,
        allow_network=False,
        allow_ai=False,
    )
    draft = item["draft"]
    assert draft["coord_accuracy"] is None
    assert "coords" in item["needs_review"]
    assert overseas.OVERSEAS_COORD_WARNING in item["warnings"]
