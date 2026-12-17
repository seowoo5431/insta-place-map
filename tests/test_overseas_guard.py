"""해외 오배치 안전장치(3차 A, 2026-12-18) 회귀 테스트.

배경(D-4 실측): 도쿄·오사카 캡션 4건에서 지도 검색이 **같은 이름의 국내 가게**를 찾아
서울 성수·잠실·부산 좌표를 붙였고, 1건은 `exact`(정확)로 표시됐다.
해외 지오코딩을 넣기 전까지는 해외 신호 + 국내 좌표 조합을 확정하지 않는다.

- D-4 캡션 4건은 어떤 경우에도 `exact`가 되지 않고 좌표가 비워진다.
- 국내 정상 케이스(성심당·런던베이글뮤지엄·파리바게뜨·도쿄 여행 준비 글)는 그대로 둔다.
- 좌표가 실제로 해외면(도쿄 35.6, 139.7) 지우지 않는다.
"""

from __future__ import annotations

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


def test_korean_brand_names_do_not_trigger_weak_city_signals():
    for text in ("런던베이글뮤지엄 안국점", "파리바게뜨 대전둔산점", "파리크라상", "도쿄 여행 준비"):
        assert overseas.detect(text) is None, text


def test_strong_and_language_signals_are_detected():
    assert overseas.detect("모토무라 규카츠 시부야점") == "시부야"
    assert overseas.detect("타코야키 쥬하치반 도톤보리 1-7") == "도톤보리"
    assert overseas.detect("도쿄 渋谷のラーメン") in ("일본어",)
    assert overseas.detect("도쿄도 시부야구 1-2-3") in ("일본 주소", "시부야")
    assert overseas.detect("Tokyo, Japan") == "Tokyo"
    assert overseas.detect("도쿄에서 먹은 규카츠") == "도쿄"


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
