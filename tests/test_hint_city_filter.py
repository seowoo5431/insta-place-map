"""지점 힌트가 다른 시·도의 같은 이름 지점을 집어오지 않게 한다.

전국 E2E(2026-12-14)에서 `#스타벅스삼산 #울산삼산맛집`이 후보 중 `스타벅스 인천삼산점`을
먼저 고르고 울산 삼산(319km) 대신 인천을 저장했다. 같은 동네 이름이 여러 도시에 있기
때문이다. 글의 시·도를 읽을 수 있으면 다른 시·도 후보는 버린다.
"""

from __future__ import annotations

from app.services import ai_extractor


def _item(place_id: str, name: str, address: str) -> dict:
    return {
        "name": name,
        "place_url": f"https://place.map.kakao.com/{place_id}",
        "lat": 37.5 if "인천" in address else 35.5,
        "lng": 126.7 if "인천" in address else 129.3,
        "road_address": address,
        "address": address,
        "precision": "exact",
    }


INCHEON = _item("1001", "스타벅스 인천삼산점", "인천 부평구 삼산로 1")
ULSAN = _item("1002", "스타벅스 울산삼산로점", "울산 남구 삼산로278번길 8")


def _searcher(*_args, **_kwargs) -> dict:
    return {"items": [INCHEON, ULSAN], "provider": "kakao"}


def test_hint_prefers_branch_in_the_posts_city():
    matched = ai_extractor.match_place(
        "스타벅스", "울산 삼산", searcher=_searcher, hints=["삼산"], min_similarity=0.4
    )
    assert matched and matched["name"] == "스타벅스 울산삼산로점"


def test_without_city_the_old_choice_is_kept():
    # 글이 시·도를 말하지 않으면 막지 않는다(기존 동작).
    matched = ai_extractor.match_place(
        "스타벅스", "삼산", searcher=_searcher, hints=["삼산"], min_similarity=0.4
    )
    assert matched and matched["name"] == "스타벅스 인천삼산점"


def test_sido_reading():
    assert ai_extractor._sido_of("울산 남구 삼산중로74번길 30-1") == "울산"
    assert ai_extractor._sido_of("인천 연수구 송도과학로16번길 33-1") == "인천"
    # 통합 표기 주소는 광주로 본다.
    assert ai_extractor._sido_of("전남광주통합특별시 서구 상무중앙로 7") == "광주"
    assert ai_extractor._sido_of("성수동") is None
