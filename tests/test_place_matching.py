"""지도 핀(지도 라벨) → 공개 자료·네이버 플레이스 상호 매칭.

2026-12-13 실측(대전 25곳)에서 지도 라벨과 공개 자료 상호가 어긋나 가게를 못 찾던 원인을
고정한다. 네트워크는 쓰지 않는다(공개 자료는 임시 SQLite, 네이버는 `_fetch` 대역).
"""

from __future__ import annotations

import json
import sqlite3
import unicodedata
from contextlib import closing

import pytest

from app.services import naver_place, public_venues


def _compact(value: str) -> str:
    return "".join(unicodedata.normalize("NFKC", value).casefold().split())


@pytest.fixture()
def catalog(tmp_path, monkeypatch):
    """공개 자료(SQLite) 한 벌. `(상호, 주소, 위도, 경도, 출처)`를 그대로 넣는다."""
    path = tmp_path / "venues.sqlite"
    rows: list[tuple[str, str, float, float, str]] = []

    def add(name: str, address: str, lat: float, lng: float, source: str = "shops") -> None:
        key = public_venues.name_key(name)
        full = f"{name}" if public_venues.name_key(name) == key else name
        rows.append((full, address, lat, lng, source))

    with closing(sqlite3.connect(path)) as conn:
        conn.execute(
            "CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
            "phone TEXT, source TEXT, lat REAL, lng REAL)"
        )
        conn.commit()

    def build() -> None:
        with closing(sqlite3.connect(path)) as conn:
            conn.execute("DELETE FROM venues")
            for name, address, lat, lng, source in rows:
                conn.execute(
                    "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (public_venues.name_key(name), name, address, "", None, source, lat, lng),
                )
            conn.commit()

    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(path))
    add("오문창순대국밥식당", "대전광역시 대덕구 한밭대로 1153", 36.3592375, 127.4266141)
    build()
    return {"add": add, "build": build, "path": path}


def test_tap_finds_the_report_name_with_a_type_suffix(catalog):
    """지도 라벨 `오문창순대국밥` ↔ 영업신고 상호 `오문창순대국밥식당`."""
    found = public_venues.find("오문창순대국밥", 36.3592330, 127.4265662)
    assert found and found["name"] == "오문창순대국밥식당"


def test_tap_finds_short_report_name_for_a_longer_label(catalog):
    """지도 라벨 `레시피제과` ↔ 공개 자료 `레시피`(서우 님 가게)."""
    catalog["add"]("레시피", "대전광역시 대덕구 계족로489번길 84", 36.35565, 127.42815)
    catalog["add"]("오레시피대전 한남대점", "대전광역시 대덕구 홍도로 107", 36.35568, 127.42712)
    catalog["build"]()
    found = public_venues.find("레시피제과", 36.35558, 127.428109)
    assert found and found["name"] == "레시피"


def test_tap_finds_report_name_that_drops_a_brand_prefix(catalog):
    """지도 라벨 `카포스 제일카센타` ↔ 공개 자료 `제일카센타`."""
    catalog["add"]("제일카센타", "대전광역시 대덕구 중리서로 47", 36.36303, 127.4217)
    catalog["build"]()
    found = public_venues.find("카포스 제일카센타", 36.363, 127.42168)
    assert found and found["name"] == "제일카센타"


def test_tap_finds_report_name_with_a_different_brand_spelling(catalog):
    """지도 라벨 `GS25` ↔ 공개 자료 `지에스25`."""
    catalog["add"]("지에스25 한남대북문점", "대전광역시 대덕구 홍도로129번길 68", 36.3559, 127.4272)
    catalog["build"]()
    found = public_venues.find("GS25 한남대북문점", 36.35586, 127.42719)
    assert found and found["name"] == "지에스25 한남대북문점"


def test_tap_finds_a_report_whose_address_puts_it_far_from_the_pin(catalog):
    """`성심당 대전역점`은 공개 자료 좌표가 역사 안쪽이라 저장 좌표에서 285m 떨어져 있다."""
    catalog["add"]("성심당 대전역점", "대전광역시 동구 중앙로 215", 36.3344175, 127.4321035)
    catalog["build"]()
    found = public_venues.find("성심당 대전역점", 36.3372, 127.4322)
    assert found and found["name"] == "성심당 대전역점"


def test_tap_does_not_borrow_a_neighbouring_shop_with_a_shared_prefix(catalog):
    """`성심당 시루케익 전문점`은 공개 자료에 없으므로 옆 건물 `성심당 본점`을 대신 고르지 않는다."""
    catalog["add"]("성심당 본점", "대전광역시 중구 대종로480번길 15", 36.3277483, 127.4272443)
    catalog["build"]()
    assert public_venues.find("성심당 시루케익 전문점", 36.3278, 127.4272) is None


def test_tap_merges_the_same_shop_from_two_sources(catalog):
    """상점·병원 자료에 같은 가게가 주소 표기만 다르게 두 번 들어 있어도 한 곳으로 본다."""
    catalog["add"]("문성온누리약국", "대전광역시 서구 둔산로 232", 36.3516, 127.3838)
    catalog["add"]("문성온누리약국", "대전광역시 서구 둔산로 232, (둔산동)", 36.3516, 127.3838, "care")
    catalog["build"]()
    found = public_venues.find("문성온누리약국", 36.35159, 127.38382)
    assert found and found["name"] == "문성온누리약국"


def test_tap_rejects_two_records_with_the_same_name_at_different_addresses(catalog):
    """같은 이름이 같은 거리에 두 주소로 있으면(층 표기까지 다름) 고르지 않는다."""
    catalog["add"]("혜화 순대국밥점", "서울 종로구 창경궁로35길 3", 37.587, 127.001)
    catalog["add"]("혜화 순대국밥점", "서울 종로구 창경궁로35길 3 2층", 37.587, 127.001)
    catalog["build"]()
    assert public_venues.find("혜화 순대국밥점", 37.587, 127.001) is None


# --------------------------------------------------------------------------- #
# 네이버 플레이스 상호 매칭
# --------------------------------------------------------------------------- #
def test_name_score_reads_naver_names_that_carry_the_owners_intro_words():
    """매장주가 소개말을 넣은 네이버 이름(`대전 중리동 맛집 맛대맛`)도 같은 가게로 본다."""
    assert naver_place._name_score("맛대맛 중리점", "대전 중리동 맛집 맛대맛") == 2
    assert naver_place._name_score("오토오아시스 대전중리점", "오토오아시스 중리점") == 2


def test_name_score_keeps_a_different_shop_in_the_same_building_apart():
    assert naver_place._name_score("성심당", "성심당 우동야") == 0


def test_find_place_id_does_not_borrow_the_neighbouring_bakery(monkeypatch):
    """같은 골목의 다른 가게(`성심당 시루케익 전문점`)를 성심당 본점 사진으로 붙이지 않는다."""
    main = {
        "id": "11871325", "name": "성심당 본점", "fullAddress": "대전광역시 중구 대종로480번길 15",
        "x": "127.4273419", "y": "36.3276671",
    }
    other = {**main, "id": "2052808968", "name": "성심당 시루케익 전문점", "fullAddress": "대전광역시 중구 대종로 484"}
    monkeypatch.setattr(
        naver_place, "_fetch",
        lambda url, params=None: (200, "<html><script>window.__APOLLO_STATE__ = " + json.dumps(
            {"PlaceListBusinessesItem:0": other, "PlaceListBusinessesItem:1": main}, ensure_ascii=False,
        ) + ";\n</script></html>"),
    )
    place = {"name": "성심당", "address": "대전 중구 대종로480번길 15", "lat": 36.3276671, "lng": 127.4273419}
    assert naver_place.find_place_id(place) == "11871325"


def test_find_place_id_breaks_the_tie_towards_the_exact_name(monkeypatch):
    """큰 병원 자리에서는 `건양대학교병원`이 `…푸드코트점`보다 먼저다."""


def test_find_place_id_picks_the_hospital_not_the_food_court(monkeypatch):
    """같은 주소에 건물 안 시설이 같이 검색돼도 정확히 같은 이름을 고른다(예전엔 포기했다)."""
    hospital = {
        "id": "12131104", "name": "건양대학교병원", "fullAddress": "대전광역시 서구 관저동로 158",
        "x": "127.342630", "y": "36.306711",
    }
    food_court = {**hospital, "id": "1642522182", "name": "건양대학교병원 푸드코트점"}
    annex = {**hospital, "id": "1569358771", "name": "건양대학교병원신관"}
    monkeypatch.setattr(
        naver_place, "_fetch",
        lambda url, params=None: (200, "<html><script>window.__APOLLO_STATE__ = " + json.dumps(
            {f"PlaceListBusinessesItem:{index}": item for index, item in enumerate(
                [food_court, annex, hospital],
            )}, ensure_ascii=False,
        ) + ";\n</script></html>"),
    )
    place = {"name": "건양대학교병원", "address": "대전 서구 관저동로 158", "lat": 36.306711, "lng": 127.342630}
    assert naver_place.find_place_id(place) == "12131104"


def test_find_place_id_matches_a_naver_name_with_intro_words(monkeypatch):
    """저장 이름이 `맛대맛 중리점`이어도 네이버 이름 `대전 중리동 맛집 맛대맛`을 찾는다."""
    candidate = {
        "id": "1300355949", "name": "대전 중리동 맛집 맛대맛",
        "fullAddress": "대전광역시 대덕구 중리남로 50-1 맛대맛 대전 중리동점",
        "x": "127.4261671", "y": "36.3610325",
    }
    monkeypatch.setattr(
        naver_place, "_fetch",
        lambda url, params=None: (200, "<html><script>window.__APOLLO_STATE__ = " + json.dumps(
            {"PlaceListBusinessesItem:0": candidate}, ensure_ascii=False,
        ) + ";\n</script></html>"),
    )
    place = {"name": "맛대맛 중리점", "address": "대전 대덕구 중리남로 50-1", "lat": 36.3610325, "lng": 127.4261671}
    assert naver_place.find_place_id(place) == "1300355949"
    assert _compact("맛대맛 중리점") != _compact(candidate["name"])
