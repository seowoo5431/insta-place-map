"""네이버 매칭 보완: 행정 통합 주소(전남광주통합특별시)·상호+도로명 폴백·매칭 실패 쿨다운.

2026-12-14 실서버 확장 E2E에서 인스타로 저장한 가게 21곳 중 10곳이 사진 0장이었다. 그중
`육값어치`·`싸인`·`올드스쿨하우스`·`퀴비`는 이름·좌표·도로명+건물번호가 모두 같은 가게인데도
저장 주소(`광주 서구 …`)와 네이버 주소(`전남광주통합특별시 서구 …`)의 시·도 표기가 달라
매칭에서 빠졌다. 여기서는 네트워크 없이 그 경로를 고정한다.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta

from app import db
from app.services import naver_place


def _html(state: dict) -> str:
    return "<html><script>window.__APOLLO_STATE__ = " + json.dumps(state, ensure_ascii=False) + ";\n</script></html>"


def _list_state(*items: dict) -> dict:
    return {f"PlaceListBusinessesItem:{number}": item for number, item in enumerate(items)}


# --------------------------------------------------------------------------- #
# 주소 비교 — 시·도 표기가 달라도 같은 건물이면 같은 곳
# --------------------------------------------------------------------------- #
def test_address_matches_when_province_name_differs():
    # 저장은 `광주`, 네이버는 행정 통합 이름(`전남광주통합특별시`)으로 적은 같은 가게.
    assert naver_place._address_matches(
        "광주 서구 상무대로916번길 8", "전남광주통합특별시 서구 상무대로916번길 8 싸인",
    )
    # 시·도가 아예 빠진 캡션 주소도 같은 건물이면 맞는다(`동계천로 143-5 1층`).
    assert naver_place._address_matches(
        "동계천로 143-5 1층", "전남광주통합특별시 동구 동계천로 143-5 1층 103호 육값어치",
    )
    assert naver_place._address_matches(
        "광주 남구 봉선중길 17-1", "전남광주통합특별시 남구 봉선중길 17-1 1층",
    )


def test_address_does_not_match_other_building_or_other_region():
    # 건물번호가 다르면 여전히 다른 곳이다(오탐 방지).
    assert not naver_place._address_matches(
        "광주 서구 상무대로916번길 8", "전남광주통합특별시 서구 상무대로916번길 10",
    )
    assert not naver_place._address_matches(
        "광주 서구 상무대로916번길 8", "전남광주통합특별시 동구 상무대로916번길 8",
    )


def test_building_key_and_road_name_ignore_province():
    assert naver_place._building_key("광주 서구 상무대로916번길 8") == naver_place._building_key(
        "전남광주통합특별시 서구 상무대로916번길 8 싸인"
    )
    assert naver_place._building_key("동계천로 143-5 1층") == naver_place._building_key(
        "전남광주통합특별시 동구 동계천로 143-5 1층 103호"
    )
    assert naver_place._building_key("대전 서구 계족로489번길 84") != naver_place._building_key(
        "대전광역시 서구 계족로489번길 90"
    )
    assert naver_place._road_name("전남광주통합특별시 서구 상무대로916번길 8 싸인") == "상무대로916번길"
    assert naver_place._road_name("함덕리 947") == ""


# --------------------------------------------------------------------------- #
# 가게 고르기 — 통합 주소 후보를 고르고, 다른 지점은 고르지 않는다
# --------------------------------------------------------------------------- #
def test_find_place_id_accepts_merged_province_address(monkeypatch):
    candidate = {
        "id": "1287054218",
        "name": "싸인",
        "fullAddress": "전남광주통합특별시 서구 상무대로916번길 8 싸인",
        "x": "126.862266793083",
        "y": "35.1502492299805",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(candidate))))
    place = {
        "name": "싸인", "address": "광주 서구 상무대로916번길 8",
        "lat": 35.1502492299805, "lng": 126.862266793083,
    }
    assert naver_place.find_place_id(place) == "1287054218"


def test_find_place_id_does_not_attach_the_neighbouring_building(monkeypatch):
    other = {
        "id": "999",
        "name": "싸인",
        "fullAddress": "전남광주통합특별시 서구 상무대로916번길 10",
        "x": "126.862266793083",
        "y": "35.1502492299805",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(other))))
    place = {
        "name": "싸인", "address": "광주 서구 상무대로916번길 8",
        "lat": 35.1502492299805, "lng": 126.862266793083,
    }
    assert naver_place.find_place_id(place) is None
    assert naver_place.last_reason() == "no_match"


# --------------------------------------------------------------------------- #
# 질의 폴백 — 이름만으로 못 찾으면 상호+도로명으로 한 번 더
# --------------------------------------------------------------------------- #
def test_find_place_id_retries_with_name_and_road(monkeypatch):
    calls: list[str] = []
    wrong = {
        "id": "111", "name": "간판사인상무기획",
        "fullAddress": "전남광주통합특별시 서구 화정로 43", "x": "126.86", "y": "35.15",
    }
    right = {
        "id": "1287054218", "name": "싸인",
        "fullAddress": "전남광주통합특별시 서구 상무대로916번길 8 싸인",
        "x": "126.862266793083", "y": "35.1502492299805",
    }

    def fake_fetch(url, params=None):
        query = (params or {}).get("query", "")
        calls.append(query)
        return 200, _html(_list_state(*([right] if "상무대로" in query else [wrong])))

    monkeypatch.setattr(naver_place, "_fetch", fake_fetch)
    place = {
        "name": "싸인", "address": "광주 서구 상무대로916번길 8",
        "lat": 35.1502492299805, "lng": 126.862266793083,
    }
    assert naver_place.find_place_id(place) == "1287054218"
    assert calls == ["싸인", "싸인 상무대로916번길"]


def test_find_place_id_asks_once_when_the_first_query_matches(monkeypatch):
    calls: list[str] = []

    def fake_fetch(url, params=None):
        calls.append((params or {}).get("query", ""))
        candidate = {
            "id": "1287054218", "name": "싸인",
            "fullAddress": "전남광주통합특별시 서구 상무대로916번길 8 싸인",
            "x": "126.862266793083", "y": "35.1502492299805",
        }
        return 200, _html(_list_state(candidate))

    monkeypatch.setattr(naver_place, "_fetch", fake_fetch)
    place = {
        "name": "싸인", "address": "광주 서구 상무대로916번길 8",
        "lat": 35.1502492299805, "lng": 126.862266793083,
    }
    assert naver_place.find_place_id(place) == "1287054218"
    assert calls == ["싸인"]  # 성공하면 더 묻지 않는다(429 위험을 키우지 않는다).


def test_search_queries_add_road_and_drop_region():
    assert naver_place._search_queries("싸인", "광주 서구 상무대로916번길 8") == ["싸인", "싸인 상무대로916번길"]
    queries = naver_place._search_queries("댄싱컵 광주화정점")
    assert "댄싱컵 화정점" in queries


def test_search_queries_without_address_are_unchanged():
    assert naver_place._search_queries("원조태평소국밥 본점") == ["원조태평소국밥 본점", "원조태평소국밥"]
    assert naver_place._search_queries("서울양복점") == ["서울양복점"]


# --------------------------------------------------------------------------- #
# 매칭 실패는 10분만 묶는다(429·차단은 6시간)
# --------------------------------------------------------------------------- #
def test_match_failure_cools_down_for_ten_minutes(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "venue-cache.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("PINMAP_VENUE_MEMO_SECONDS", "0")
    assert db.VENUE_CACHE_MATCH_FAIL_COOLDOWN_SECONDS == 10 * 60

    def age(key: str, minutes: int) -> None:
        stamp = (datetime.now(db.KST) - timedelta(minutes=minutes)).isoformat(timespec="seconds")
        with db.get_conn() as conn:
            conn.execute("UPDATE venue_cache SET failed_at = ? WHERE key = ?", (stamp, key))
            conn.commit()

    db.venue_cache_fail("naver:1:photos", "naver", "no_match")
    assert db.venue_cache_cooling_down("naver:1:photos")
    age("naver:1:photos", 11)
    assert not db.venue_cache_cooling_down("naver:1:photos")  # 표기 차이는 금방 다시 시도한다.

    db.venue_cache_fail("naver:2:photos", "naver", "throttled")
    age("naver:2:photos", 11)
    assert db.venue_cache_cooling_down("naver:2:photos")  # 429는 같은 IP를 더 두드리지 않는다.
