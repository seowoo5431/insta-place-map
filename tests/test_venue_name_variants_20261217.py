"""사진이 비던 두 표기 차이(2026-12-17 실기기 제보).

서우 님이 저장한 가게 중 아래 두 곳이 사진이 없어 기본 아이콘만 보였다.

- `BBQ 패밀리타운점` — 네이버 상호는 `BBQ치킨 패밀리타운점`(브랜드 뒤에 업종 말이 붙음)
- `삼국정 본점` — 네이버 상호는 `삼국정 연남본점`(일반 지점 표기에 동네 이름이 붙음)

두 경우 모두 **도로명 주소가 같아** 같은 가게임이 확실하다. 주소가 같은 후보에만 이 완화를
쓰고, 지점 이름이 다른 경우(`…패밀리타운점` ↔ `…강남점`)와 다른 가게(`성심당` ↔ `성심당
우동야`)는 그대로 다른 가게로 남는지 함께 고정한다.
"""

from __future__ import annotations

import json

from app.services import naver_place


def _html(state: dict) -> str:
    return "<html><script>window.__APOLLO_STATE__ = " + json.dumps(state, ensure_ascii=False) + ";\n</script></html>"


def _list_state(*items: dict) -> dict:
    return {f"PlaceListBusinessesItem:{number}": item for number, item in enumerate(items)}


def test_brand_word_added_by_naver_is_the_same_shop():
    assert naver_place._name_matches("BBQ 패밀리타운점", "BBQ치킨 패밀리타운점") is True
    assert naver_place._name_score("BBQ 패밀리타운점", "BBQ치킨 패밀리타운점") >= 3


def test_brand_extension_with_another_branch_stays_different():
    # 지점 이름이 다르면 브랜드가 같아도 다른 지점일 수 있다.
    assert naver_place._name_matches("BBQ 패밀리타운점", "BBQ치킨 강남점") is False


def test_generic_branch_with_neighbourhood_name_is_the_same_shop():
    assert naver_place._name_matches("삼국정 본점", "삼국정 연남본점") is True
    assert naver_place._name_matches("삼국정 본점", "삼국정") is True
    # 핵심 상호가 다르면 붙이지 않는다.
    assert naver_place._name_matches("삼국정 본점", "합정국밥 본점") is False


def test_other_shop_in_the_same_building_stays_different():
    assert naver_place._name_matches("성심당", "성심당 우동야") is False
    assert naver_place._name_matches("교촌치킨 둔산1호점", "교촌치킨 둔산2호점") is False


def test_find_place_id_picks_the_naver_spelling_at_the_same_address(monkeypatch):
    """주소가 같으면 위 표기 차이를 넘어 사진 있는 네이버 장소를 고른다."""
    bbq = {
        "id": "11799815",
        "name": "BBQ치킨 패밀리타운점",
        "fullAddress": "서울특별시 송파구 중대로 64 2층",
        "x": "127.1160549",
        "y": "37.4915448",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(bbq))))
    place = {
        "name": "BBQ 패밀리타운점",
        "address": "서울 송파구 중대로 64",
        "lat": 37.4915448,
        "lng": 127.1160549,
    }
    assert naver_place.find_place_id(place) == "11799815"

    samguk = {
        "id": "2076190036",
        "name": "삼국정 연남본점",
        "fullAddress": "서울특별시 마포구 동교로 268 2층",
        "x": "126.9257513",
        "y": "37.5633179",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(samguk))))
    assert naver_place.find_place_id({
        "name": "삼국정 본점",
        "address": "서울 마포구 동교로 268",
        "lat": 37.5633179,
        "lng": 126.9257513,
    }) == "2076190036"
