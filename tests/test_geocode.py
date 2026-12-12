"""지오코딩 프로바이더·캐시 테스트.

외부 API 응답은 픽스처로 고정하고 `_http_get_json`만 바꿔치기해 네트워크 없이 돌린다.
"""

from __future__ import annotations

import json

import pytest

from app.services import geocode

KAKAO_KEYWORD_FIXTURE = {
    "meta": {"total_count": 2, "pageable_count": 2, "is_end": True},
    "documents": [
        {
            "id": "1",
            "place_name": "어니언 성수",
            "category_name": "음식점 > 카페 > 커피전문점",
            "category_group_name": "카페",
            "phone": "02-1234-5678",
            "address_name": "서울 성동구 성수동2가 272-1",
            "road_address_name": "서울 성동구 아차산로9길 8",
            "x": "127.0569966676",
            "y": "37.5444712312",
            "place_url": "http://place.map.kakao.com/1234567",
            "distance": "120",
        },
        {
            "id": "2",
            "place_name": "어니언 을지로",
            "category_name": "음식점 > 카페",
            "phone": "",
            "address_name": "서울 중구 을지로 5",
            "road_address_name": "서울 중구 을지로 5",
            "x": "126.9910",
            "y": "37.5660",
            "place_url": "http://place.map.kakao.com/7654321",
            "distance": "5200",
        },
    ],
}

NAVER_LOCAL_FIXTURE = {
    "lastBuildDate": "Tue, 01 Dec 2026 12:00:00 +0900",
    "total": 1,
    "start": 1,
    "display": 1,
    "items": [
        {
            "title": "<b>어니언</b> 성수",
            "link": "https://map.naver.com/v5/entry/place/12345",
            "category": "카페,디저트>카페",
            "description": "성수동 카페",
            "telephone": "02-1234-5678",
            "address": "서울 성동구 성수동2가 272-1",
            "roadAddress": "서울 성동구 아차산로9길 8",
            "mapx": "1270569967",
            "mapy": "375444712",
        }
    ],
}

NOMINATIM_FIXTURE = [
    {
        "place_id": 1,
        "lat": "37.5444712",
        "lon": "127.0569967",
        "name": "어니언 성수",
        "display_name": "어니언 성수, 성동구, 서울특별시",
        "osm_type": "node",
        "osm_id": 123,
        "type": "cafe",
    }
]


class Recorder:
    """`_http_get_json` 대역. 호출 기록과 URL별 응답(또는 예외)을 관리한다."""

    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []
        self.routes: dict[str, object] = {}

    def __call__(self, url: str, *, params, headers, timeout: float = 3.0):
        self.calls.append({"url": url, "params": dict(params), "headers": dict(headers)})
        route = self.routes.get(url)
        if route is None:
            raise geocode.ProviderError("bad_request")
        if isinstance(route, Exception):
            raise route
        return route

    def urls(self) -> list[str]:
        return [str(call["url"]) for call in self.calls]


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "geocode.db"))
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("GEOCODE_CACHE_TTL", "3600")
    monkeypatch.setenv("NOMINATIM_MIN_INTERVAL", "0")
    monkeypatch.delenv("KAKAO_REST_API_KEY", raising=False)
    monkeypatch.delenv("NAVER_CLIENT_ID", raising=False)
    monkeypatch.delenv("NAVER_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("GEOCODE_NOMINATIM", raising=False)
    geocode.clear_cache()
    yield
    geocode.clear_cache()


@pytest.fixture()
def http(monkeypatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(geocode, "_http_get_json", recorder)
    return recorder


def test_kakao_search_returns_exact_candidate(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    result = geocode.search_places("성수동 어니언 성수", limit=5)

    assert result["provider"] == "kakao"
    assert result["cached"] is False
    assert result["warnings"] == []
    top = result["items"][0]
    assert top["name"] == "어니언 성수"
    assert top["road_address"] == "서울 성동구 아차산로9길 8"
    assert top["address"] == "서울 성동구 성수동2가 272-1"
    assert top["phone"] == "02-1234-5678"
    assert top["place_url"].startswith("http://place.map.kakao.com/")
    assert top["category"].startswith("음식점")
    assert top["precision"] == "exact"
    assert top["lat"] == pytest.approx(37.5444712312)
    assert top["lng"] == pytest.approx(127.0569966676)

    assert http.urls()[0] == geocode.KAKAO_KEYWORD_URL
    assert http.calls[0]["params"]["query"] == "성수동 어니언 성수"  # type: ignore[index]
    assert http.calls[0]["headers"]["Authorization"] == "KakaoAK test-kakao-key"  # type: ignore[index]


def test_kakao_missing_key_falls_back_to_offline(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    http.routes[geocode.NOMINATIM_URL] = []

    result = geocode.search_places("성수동")

    assert result["provider"] == "offline"
    assert result["items"][0]["precision"] == "approx"
    assert any("카카오" in warning and "API 키" in warning for warning in result["warnings"])
    # 키가 없으니 카카오 호출은 나가지 않는다.
    assert geocode.KAKAO_KEYWORD_URL not in http.urls()


def test_auto_without_keys_skips_kakao_and_naver(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "auto")
    http.routes[geocode.NOMINATIM_URL] = NOMINATIM_FIXTURE

    result = geocode.search_places("어니언 성수")

    assert result["provider"] == "nominatim"
    assert result["items"][0]["name"] == "어니언 성수"
    assert result["items"][0]["lat"] == pytest.approx(37.5444712)
    assert geocode.KAKAO_KEYWORD_URL not in http.urls()
    assert geocode.NAVER_LOCAL_URL not in http.urls()


def test_naver_provider_parses_scaled_coordinates(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "naver")
    monkeypatch.setenv("NAVER_CLIENT_ID", "test-id")
    monkeypatch.setenv("NAVER_CLIENT_SECRET", "test-secret")
    http.routes[geocode.NAVER_LOCAL_URL] = NAVER_LOCAL_FIXTURE

    result = geocode.search_places("어니언 성수")

    assert result["provider"] == "naver"
    top = result["items"][0]
    assert top["name"] == "어니언 성수"  # <b> 태그 제거
    assert top["road_address"] == "서울 성동구 아차산로9길 8"
    assert top["address"] == "서울 성동구 성수동2가 272-1"
    assert top["phone"] == "02-1234-5678"
    assert top["lat"] == pytest.approx(37.5444712)
    assert top["lng"] == pytest.approx(127.0569967)
    assert http.calls[0]["headers"]["X-Naver-Client-Id"] == "test-id"  # type: ignore[index]


def test_kakao_failure_falls_back_to_naver(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "auto")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    monkeypatch.setenv("NAVER_CLIENT_ID", "test-id")
    monkeypatch.setenv("NAVER_CLIENT_SECRET", "test-secret")
    http.routes[geocode.KAKAO_KEYWORD_URL] = geocode.ProviderError("server")
    http.routes[geocode.NAVER_LOCAL_URL] = NAVER_LOCAL_FIXTURE

    result = geocode.search_places("어니언 성수")

    assert result["provider"] == "naver"
    assert any("카카오" in warning and "서버 오류" in warning for warning in result["warnings"])


def test_all_providers_failing_falls_back_to_district_dict(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "auto")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = geocode.ProviderError("quota")
    http.routes[geocode.NOMINATIM_URL] = geocode.ProviderError("network")

    result = geocode.search_places("성수동 어니언 성수")

    assert result["provider"] == "offline"
    assert result["items"][0]["name"] == "성수동"
    assert any("한도" in warning for warning in result["warnings"])


def test_cache_hit_avoids_second_http_call(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    first = geocode.search_places("성수동 어니언 성수")
    second = geocode.search_places("  성수동   어니언 성수 ")  # 공백만 다르면 같은 질의

    assert first["cached"] is False
    assert second["cached"] is True
    assert len(http.calls) == 1
    assert [item["name"] for item in second["items"]] == [item["name"] for item in first["items"]]

    geocode._MEMORY.clear()  # 메모리 캐시를 비워도 SQLite 캐시가 남아 있어야 한다
    third = geocode.search_places("성수동 어니언 성수")
    assert third["cached"] is True
    assert len(http.calls) == 1


def test_expired_cache_refetches(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    monkeypatch.setenv("GEOCODE_CACHE_TTL", "0")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    geocode.search_places("성수동 어니언 성수")
    geocode.search_places("성수동 어니언 성수")

    assert len(http.calls) == 2


def test_api_key_is_not_leaked_in_response(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "super-secret-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = geocode.ProviderError("auth")
    http.routes[geocode.NOMINATIM_URL] = []

    result = geocode.search_places("어니언 성수")

    assert "super-secret-kakao-key" not in json.dumps(result, ensure_ascii=False)
    assert any("인증" in warning for warning in result["warnings"])


def test_geocode_uses_provider_exact_coordinates(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    lat, lng, accuracy = geocode.geocode("어니언 성수", "성수동", None)

    assert accuracy == "exact"
    assert lat == pytest.approx(37.5444712312)
    assert lng == pytest.approx(127.0569966676)


def test_offline_geocode_makes_no_http_calls(http):
    lat, lng, accuracy = geocode.geocode("어니언 성수", "성수동", None)

    assert accuracy == "approx"
    assert (round(lat, 4), round(lng, 4)) == (37.5445, 127.0557)
    assert http.calls == []


def test_unknown_provider_setting_falls_back_to_auto(monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "bogus")
    assert geocode.provider_setting() == "auto"
    monkeypatch.setenv("GEOCODE_PROVIDER", "online")
    assert geocode.provider_setting() == "auto"


def test_provider_status_hides_keys(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    status = geocode.provider_status()

    assert status["configured"]["kakao"] is True
    assert "test-kakao-key" not in json.dumps(status, ensure_ascii=False)


# --------------------------------------------------------------------------- #
# 직접 검색: 카테고리 6종 접기 · 주소 검색 보완 (땅콩 상호명·주소 직접 검색)
# --------------------------------------------------------------------------- #
KAKAO_ADDRESS_FIXTURE = {
    "meta": {"total_count": 1, "pageable_count": 1, "is_end": True},
    "documents": [
        {
            "address_name": "대전 중구 대종로480번길 15",
            "address_type": "ROAD_ADDR",
            "x": "127.4211523",
            "y": "36.3270541",
            "address": {"address_name": "대전 중구 은행동 145-1"},
            "road_address": {"address_name": "대전 중구 대종로480번길 15"},
        }
    ],
}


def test_kakao_search_returns_category_group_and_place_url(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    result = geocode.search_places("성심당", limit=5)

    top = result["items"][0]
    assert top["category_group"] == "카페"
    assert top["kakao_place_url"] == top["place_url"]
    assert top["region"] == "성수동"


def test_kakao_address_query_merges_address_results(http, monkeypatch):
    """주소처럼 보이는 검색어는 키워드 결과 뒤에 주소 검색(도로명)을 합친다."""
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = {"documents": []}
    http.routes[geocode.KAKAO_ADDRESS_URL] = KAKAO_ADDRESS_FIXTURE

    result = geocode.search_places("대전 중구 대종로480번길 15", limit=5)

    assert geocode.KAKAO_ADDRESS_URL in http.urls()
    top = result["items"][0]
    assert top["name"] == "대전 중구 대종로480번길 15"
    assert top["road_address"] == "대전 중구 대종로480번길 15"
    assert top["category_group"] == "기타"
    assert top["precision"] == "exact"
    assert top["lat"] == pytest.approx(36.3270541)


def test_kakao_name_query_skips_address_search(http, monkeypatch):
    """상호명 검색은 키워드 결과가 넉넉하면 주소 API를 부르지 않는다(쿼터 절약)."""
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    geocode.search_places("어니언", limit=5)

    assert geocode.KAKAO_ADDRESS_URL not in http.urls()


def test_kakao_address_failure_keeps_keyword_results(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE
    http.routes[geocode.KAKAO_ADDRESS_URL] = geocode.ProviderError("server")

    result = geocode.search_places("성수동 272-1 어니언", limit=5)

    assert result["provider"] == "kakao"
    assert result["items"][0]["name"] == "어니언 성수"


def test_category_group_folds_kakao_categories():
    from app.services import categories

    assert categories.group_from_category("음식점 > 카페 > 커피전문점") == "카페"
    assert categories.group_from_category("음식점 > 한식 > 국밥") == "맛집"
    assert categories.group_from_category("술집 > 이자카야") == "술집"
    # 한 글자 '바'는 '바베큐'에 걸리지 않는다.
    assert categories.group_from_category("음식점 > 양식 > 바베큐") == "맛집"
    assert categories.group_from_category("여행 > 숙박 > 호텔") == "숙소"
    assert categories.group_from_category("가정,생활 > 생활용품 > 편의점") == "쇼핑"
    assert categories.group_from_category("문화,예술 > 공연 > 콘서트홀") == "기타"
    assert categories.group_from_category(None) == "기타"
    # 업종 문자열이 없으면 카카오 대분류로 한 번 더 접는다.
    assert categories.group_from_kakao(None, "숙박") == "숙소"


def test_offline_search_items_have_category_group_and_region():
    result = geocode.search_places("성수동")

    top = result["items"][0]
    assert result["provider"] == "offline"
    assert top["category_group"] == "기타"
    assert top["region"] == "성수동"
    assert top["kakao_place_url"] is None


# --------------------------------------------------------------------------- #
# 검색 정렬: 사용자가 제일 찾는 가게가 1번
# --------------------------------------------------------------------------- #
def _item(name: str, lat: float = 37.5, lng: float = 127.0, **extra) -> dict:
    return {"name": name, "lat": lat, "lng": lng, "precision": "exact", **extra}


def test_name_match_tiers_exact_prefix_region_edge_and_similar():
    # 정확히 일치(공백 무시) > 입력한 이름으로 시작 > 질의 앞뒤에 통째로 > 부분 포함 > 비슷한 글자
    assert geocode._name_match("성심당", "성심당")[0] == geocode.EXACT_MATCH
    assert geocode._name_match("성심당 본점", "성심당")[0] == geocode.PREFIX_MATCH
    assert geocode._name_match("성심당 본점", " 성심당 ")[0] == geocode.PREFIX_MATCH
    # 지역명이 앞에 붙은 질의는 이름이 질의 뒤쪽에 그대로 들어 있다.
    assert geocode._name_match("어니언 성수", "성수동 어니언 성수")[0] == geocode.EDGE_MATCH
    assert geocode._name_match("카페 온더", "카페")[0] == geocode.PREFIX_MATCH
    # 질의로 시작하지 않고 가운데에 들어 있으면 이름이 질의로 끝나는 것(25)보다 아래다.
    assert geocode._name_match("성수 어니언", "어니언")[0] == geocode.SUFFIX_MATCH
    assert geocode._name_match("스타 어니언 성수", "어니언")[0] == geocode.CONTAINS_MATCH
    assert geocode._name_match("성심당", "사심당")[0] == geocode.SIMILAR_MATCH
    assert geocode._name_match("성심당", "zzz")[0] == 0
    # 공백만 다르면 같은 이름이다.
    assert geocode._name_match("성 심 당", "성심당")[0] == geocode.EXACT_MATCH


def test_rank_puts_the_exact_shop_name_first_even_if_another_is_closer():
    items = [
        _item("성심당 롯데백화점점", 37.5001, 127.0001),
        _item("대전 성심당", 37.5002, 127.0002),
        _item("성심당", 37.5600, 127.0600),
    ]

    ranked = geocode._rank(items, "성심당", origin=(37.5601, 127.0601))

    assert [item["name"] for item in ranked] == ["성심당", "성심당 롯데백화점점", "대전 성심당"]


def test_rank_prefers_the_shop_over_the_bare_district_in_a_region_query():
    items = [_item("성수동", 37.5445, 127.0557), _item("어니언 성수", 37.5444, 127.0569)]

    ranked = geocode._rank(items, "성수동 어니언 성수")

    assert ranked[0]["name"] == "어니언 성수"


def test_rank_uses_distance_from_the_map_center_for_same_names():
    items = [_item("어니언 성수", 37.5444, 127.0569), _item("어니언 성수", 35.1000, 129.0000)]

    ranked = geocode._rank(items, "어니언 성수", origin=(37.5444, 127.0569))

    assert ranked[0]["lat"] == pytest.approx(37.5444)
    assert ranked[0]["distance"] == 0
    assert ranked[1]["distance"] > 100_000  # 다른 지방 지점은 멀다


def test_rank_keeps_input_order_without_origin_and_does_not_mutate_items():
    # 이름이 똑같이 맞는 후보끼리는 기준점이 없을 때 들어온 순서를 지킨다.
    items = [_item("어니언 A"), _item("어니언 B")]
    snapshot = json.dumps(items, ensure_ascii=False)

    ranked = geocode._rank(items, "어니언")

    assert json.dumps(items, ensure_ascii=False) == snapshot  # 캐시 값을 건드리지 않는다
    assert [row["name"] for row in ranked] == ["어니언 A", "어니언 B"]
    assert all("distance" not in row for row in ranked)


def test_kakao_search_sends_map_center_and_returns_distance(http, monkeypatch):
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    result = geocode.search_places("어니언 성수", origin=(37.5444, 127.0569))

    params = http.calls[0]["params"]
    assert params["x"] == "127.0569"  # 카카오는 x=경도, y=위도
    assert params["y"] == "37.5444"
    assert result["items"][0]["name"] == "어니언 성수"
    # 기준점에서 다시 잰 거리를 쓴다(카카오가 준 값이 아니라).
    assert isinstance(result["items"][0]["distance"], int)
    assert result["items"][0]["distance"] < 30


def test_cached_search_is_reranked_for_a_new_map_center(http, monkeypatch):
    """같은 이름의 지점이 여럿이면 지금 보고 있는 지도에 가까운 쪽이 위로 온다."""
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    duplicated = {
        "documents": [
            {**KAKAO_KEYWORD_FIXTURE["documents"][0]},
            {
                **KAKAO_KEYWORD_FIXTURE["documents"][0],
                "id": "2",
                "address_name": "서울 중구 을지로 5",
                "road_address_name": "서울 중구 을지로 5",
                "x": "126.9910",
                "y": "37.5660",
                "place_url": "http://place.map.kakao.com/7654321",
            },
        ]
    }
    http.routes[geocode.KAKAO_KEYWORD_URL] = duplicated

    near_seongsu = geocode.search_places("어니언 성수", origin=(37.5444, 127.0569))
    near_euljiro = geocode.search_places("어니언 성수", origin=(37.5660, 126.9910))

    assert len(http.calls) == 1  # 같은 질의는 캐시를 쓴다
    assert near_seongsu["items"][0]["road_address"] == "서울 성동구 아차산로9길 8"
    assert near_euljiro["items"][0]["road_address"] == "서울 중구 을지로 5"
    assert near_seongsu["items"][0]["distance"] < near_seongsu["items"][1]["distance"]


def test_decomposed_hangul_query_is_normalized_before_search(http, monkeypatch):
    """자모 분리(NFD)로 들어온 검색어도 NFC로 맞춰 보낸다.

    실서버 재현(2026-12-12): `레시피제과`를 NFC로 보내면 카카오가 6건을 주지만,
    같은 글자를 NFD로 보내면 카카오가 0건을 주고 폴백(네이버·Nominatim)도 키 인증에
    실패해 사용자에게는 "아무것도 안 뜸"이 된다.
    """
    import unicodedata

    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    decomposed = unicodedata.normalize("NFD", "어니언 성수")
    assert decomposed != "어니언 성수"

    result = geocode.search_places(decomposed, limit=5)

    assert result["provider"] == "kakao"
    assert result["query"] == "어니언 성수"  # 응답도 완성형으로 돌려준다
    assert [item["name"] for item in result["items"]][0] == "어니언 성수"
    assert http.calls[0]["params"]["query"] == "어니언 성수"  # type: ignore[index]


def test_cache_key_unifies_nfc_and_nfd_queries(http, monkeypatch):
    """같은 글자면 자모 분리 여부와 상관없이 같은 캐시를 쓴다(외부 호출 1회)."""
    import unicodedata

    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    first = geocode.search_places("어니언 성수", limit=5)
    second = geocode.search_places(unicodedata.normalize("NFD", "어니언 성수"), limit=5)

    assert first["cached"] is False
    assert second["cached"] is True
    assert len(http.calls) == 1


def test_cached_search_respects_the_requested_limit(http, monkeypatch):
    """캐시에 5건이 있어도 앱이 1건을 요청하면 1건만 준다(예전에는 캐시 전체를 줬다)."""
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    http.routes[geocode.KAKAO_KEYWORD_URL] = KAKAO_KEYWORD_FIXTURE

    first = geocode.search_places("어니언 성수", limit=5)
    assert len(first["items"]) == 2

    cached = geocode.cached_search("어니언 성수", limit=1)
    assert cached is not None and cached["cached"] is True
    assert len(cached["items"]) == 1


def test_zero_result_warnings_lead_with_the_next_step(http, monkeypatch):
    """결과 0건이면 첫 경고가 사용자가 할 일(동네를 함께 넣기)이어야 한다.

    앱은 `warnings[0]`을 그대로 보여 주므로, 프로바이더 사정("네이버 지역 검색을 쓰지
    못했어요(키 인증 실패)")이 먼저 나오면 사용자는 무엇을 해야 할지 알 수 없다.
    """
    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")
    monkeypatch.setenv("NAVER_CLIENT_ID", "test-naver-id")
    monkeypatch.setenv("NAVER_CLIENT_SECRET", "test-naver-secret")
    http.routes[geocode.KAKAO_KEYWORD_URL] = {"documents": []}
    http.routes[geocode.NAVER_LOCAL_URL] = geocode.ProviderError("auth")
    http.routes[geocode.NOMINATIM_URL] = []

    result = geocode.search_places("레시피제", limit=5)

    assert result["items"] == []
    assert result["warnings"][0] == "장소 후보를 찾지 못했어요. 가게명에 동네를 함께 넣어 다시 찾아보세요."
    assert any("네이버" in warning for warning in result["warnings"])
