"""AI 자연어 코스 추천: 문장 해석, 저장한 곳 + 검색 조합, 코스 2~3개, 소유자 경계."""

from __future__ import annotations

from app.services import course_recommender, geocode


def _place(client, headers, name: str, region: str, category: str, lat: float, lng: float) -> dict:
    response = client.post(
        "/api/places",
        json={"name": name, "region": region, "category": category, "lat": lat, "lng": lng, "coord_accuracy": "exact"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _daejeon_places(client, headers) -> list[dict]:
    return [
        _place(client, headers, "둔산동 국밥집", "둔산동", "맛집", 36.3512, 127.3782),
        _place(client, headers, "둔산동 파스타", "둔산동", "맛집", 36.3525, 127.3801),
        _place(client, headers, "둔산동 로스터리", "둔산동", "카페", 36.3501, 127.3766),
        _place(client, headers, "둔산동 소품샵", "둔산동", "쇼핑", 36.3493, 127.3794),
    ]


def test_parses_region_theme_and_mood_from_one_sentence():
    assert course_recommender.parse_region("오늘 대전 둔산동 데이트 코스 짜줘") == ("대전 둔산동", "둔산동")
    assert course_recommender.parse_region("성수동 카페 투어 해줘") == ("성수동", "성수동")
    assert course_recommender.parse_region("조용한 데이트 코스") == (None, None)
    assert course_recommender.parse_themes("오늘 대전 둔산동 데이트 코스 짜줘") == ["date"]
    assert course_recommender.parse_themes("조용한 카페에서 혼자 산책", None) == ["cafe", "walk"]
    # 빠른 칩(theme)이 문장보다 먼저다.
    assert course_recommender.parse_themes("맛집 알려줘", "데이트")[0] == "date"
    assert course_recommender.parse_moods("조용하고 가성비 좋은 데이트") == ["조용한", "가성비", "데이트"]
    assert course_recommender.category_from_kakao("음식점 > 카페,디저트") == "카페"
    assert course_recommender.category_from_kakao("음식점 > 한식 > 국밥") == "맛집"
    assert course_recommender.category_from_kakao("술집 > 이자카야") == "술집"


def test_saved_places_alone_make_two_or_three_themed_courses(empty_client, login):
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    _daejeon_places(empty_client, headers)

    response = empty_client.post(
        "/api/courses/recommend",
        json={"prompt": "오늘 대전 둔산동 데이트 코스 짜줘"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["region"] == "대전 둔산동"
    assert 2 <= body["count"] <= 3
    assert len({course["theme"] for course in body["courses"]}) == body["count"]
    first = body["courses"][0]
    assert first["theme"] == "date"
    assert first["title"].startswith("둔산동")
    assert len(first["stops"]) >= 2
    assert [stop["order"] for stop in first["stops"]] == list(range(1, len(first["stops"]) + 1))
    assert all(stop["is_saved"] for stop in first["stops"])
    assert all(stop["links"]["kakao"]["app"].startswith("kakaomap://") for stop in first["stops"])
    assert all(stop["links"]["naver"]["app"].startswith("nmap://") for stop in first["stops"])
    assert first["total"]["distance_m"] > 0
    assert first["total"]["saved_count"] == len(first["stops"])
    assert first["total"]["new_count"] == 0
    assert len(first["polyline"]) == len(first["stops"])
    assert "직선 거리" in body["warning"]


def test_other_city_saved_places_are_not_mixed_into_a_region_course(empty_client, login):
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    _daejeon_places(empty_client, headers)
    _place(empty_client, headers, "성수동 어니언", "성수동", "카페", 37.5445, 127.0557)

    body = empty_client.post(
        "/api/courses/recommend",
        json={"prompt": "대전 둔산동에서 맛집 코스", "theme": "맛집탐방"},
        headers=headers,
    ).json()
    names = [stop["name"] for course in body["courses"] for stop in course["stops"]]
    assert names
    assert "성수동 어니언" not in names
    assert body["courses"][0]["theme"] == "food"


def test_search_results_are_added_and_duplicates_with_saved_places_collapse(empty_client, login, monkeypatch):
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    _daejeon_places(empty_client, headers)

    def fake_search(query: str, limit: int = 5, **_: object) -> dict:
        # 저장한 곳과 같은 가게(둔산동 로스터리)를 검색이 다시 돌려준다 → 저장본으로 접혀야 한다.
        category = "음식점 > 카페,디저트" if "카페" in query or "디저트" in query else "음식점 > 한식 > 국밥"
        name = "둔산동 로스터리" if "디저트" in query else "둔산동 검색 맛집"
        return {
            "query": query,
            "provider": "kakao",
            "items": [
                {
                    "name": name,
                    "lat": 36.3501 if name == "둔산동 로스터리" else 36.3538,
                    "lng": 127.3766 if name == "둔산동 로스터리" else 127.3812,
                    "address": "대전 서구 둔산동",
                    "road_address": "대전 서구 둔산대로 100",
                    "place_url": "https://place.map.kakao.com/123456",
                    "category": category,
                    "source": "kakao",
                    "precision": "exact",
                }
            ],
            "warnings": [],
            "cached": False,
        }

    monkeypatch.setattr(geocode, "search_places", fake_search)
    body = empty_client.post(
        "/api/courses/recommend",
        json={"prompt": "대전 둔산동 데이트", "theme": "카페투어"},
        headers=headers,
    ).json()
    stops = [stop for course in body["courses"] for stop in course["stops"]]
    saved_roastery = [stop for stop in stops if stop["name"] == "둔산동 로스터리"]
    assert saved_roastery and all(stop["is_saved"] for stop in saved_roastery)
    assert body["external_found"] >= 1
    external = [stop for stop in stops if not stop["is_saved"]]
    assert external, body
    assert external[0]["source_url"].startswith("https://place.map.kakao.com/")


def test_theme_chip_comes_first_and_limit_is_respected(empty_client, login):
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    _daejeon_places(empty_client, headers)
    body = empty_client.post(
        "/api/courses/recommend",
        json={"prompt": "둔산동에서 저녁", "theme": "저녁술집", "limit": 2},
        headers=headers,
    ).json()
    assert body["count"] == 2
    assert body["courses"][0]["theme"] == "drinks"
    assert body["courses"][0]["theme_label"] == "저녁술집"


def test_bad_requests(empty_client, login):
    headers = {"Authorization": f"Bearer {login()['access_token']}"}
    assert empty_client.post("/api/courses/recommend", json={"prompt": " "}, headers=headers).status_code == 422
    half = empty_client.post(
        "/api/courses/recommend", json={"prompt": "성수동 카페", "lat": 37.5}, headers=headers
    )
    assert half.status_code == 400
    assert half.json()["error"]["code"] == "no_location"
