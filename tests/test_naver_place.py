"""네이버 플레이스 연동: 정규화·매칭·캐시·폴백.

네트워크는 쓰지 않는다. HTML은 실제 응답 구조(2026-12-12 실측)를 줄여 만든 것이고,
요청은 `naver_place._fetch`·`httpx` 대역으로 바꿔 끼운다.
"""

from __future__ import annotations

import json
import time

import httpx
import pytest

from app import db
from app.services import naver_place


def _html(state: dict) -> str:
    return "<html><script>window.__APOLLO_STATE__ = " + json.dumps(state, ensure_ascii=False) + ";\n</script></html>"


def _list_state(*items: dict) -> dict:
    return {f"PlaceListBusinessesItem:{number}": item for number, item in enumerate(items)}


def _detail_state(**extra) -> dict:
    photo_business = {
        "__typename": "PlaceDetailTopPhotoItem",
        "id": "16054749_business_1",
        "mediaFormat": "image",
        "mediaSource": "business",
        "originalUrl": "https://ldb-phinf.pstatic.net/2026/business.jpg",
        "width": 3784,
        "height": 2498,
    }
    photo_video = {
        "__typename": "PlaceDetailTopPhotoItem",
        "id": "16054749_clip_1",
        "mediaFormat": "video",
        "mediaSource": "clip",
        "originalUrl": "https://phinf.pstatic.net/tvcast/clip.jpg",
    }
    photo_visitor = {
        "__typename": "PlaceDetailTopPhotoItem",
        "id": "16054749_visitor_1",
        "mediaFormat": "image",
        "mediaSource": "aiView",
        "originalUrl": "https://pup-review-phinf.pstatic.net/visitor.jpg.jpg",
        "width": 3000,
        "height": 3000,
    }
    menus = [
        {
            "__typename": "PlaceMenuItem",
            "name": "쌀소금빵 🥐",
            "description": "쫄깃한 쌀가루 반죽",
            "thumbnailUrl": "https://ldb-phinf.pstatic.net/2026/menu.jpg",
            "price": {"priceType": "fixed", "displayText": "2,600원"},
        },
        {
            "__typename": "PlaceMenuItem",
            "name": "시가 메뉴",
            "description": None,
            "thumbnailUrl": None,
            "price": {"priceType": "variable", "displayText": "시가"},
        },
    ]
    return {
        "ROOT_QUERY": {
            'placeDetail({"input":{"deviceType":"mobile","id":"16054749"}})': {
                "__typename": "PlaceDetail",
                "placeMenus": {
                    "items": [{"__ref": "PlaceMenuItem:one"}, {"__ref": "PlaceMenuItem:two"}],
                    "menuCount": 2,
                    "updatedAt": "26.11.22",
                },
                "topPhotos": {
                    "total": 54,
                    "items": [
                        {"__ref": "PlaceDetailTopPhotoItem:visitor"},
                        {"__ref": "PlaceDetailTopPhotoItem:business"},
                        {"__ref": "PlaceDetailTopPhotoItem:clip"},
                    ],
                },
                "newBusinessHours": [
                    {
                        "name": "",
                        "businessStatusDescription": {"description": "21:00에 영업 종료"},
                        "businessHours": [
                            {
                                "day": "월",
                                "businessHours": {"start": "00:00", "end": "24:00"},
                                "breakHours": [],
                                "lastOrderTimes": [],
                                "description": None,
                            },
                            {
                                "day": "화",
                                "businessHours": {"start": "10:30", "end": "21:30"},
                                "breakHours": [{"start": "15:00", "end": "17:00"}],
                                "lastOrderTimes": [{"type": "영업시간", "time": "14:30"}],
                                "description": None,
                            },
                            {
                                "day": "수",
                                "businessHours": None,
                                "breakHours": [],
                                "lastOrderTimes": [],
                                "description": "정기휴무 (매주 수요일)",
                            },
                        ],
                    }
                ],
                "description": "동네 빵집입니다.",
                **extra,
            }
        },
        "PlaceDetailBase:16054749": {
            "__typename": "PlaceDetailBase",
            "id": "16054749",
            "name": "레시피제과",
            "category": "베이커리",
            "roadAddress": "대전광역시 대덕구 계족로489번길 84 1층",
            "address": "대전광역시 대덕구 중리동 245-21",
            "coordinate": {"x": "127.428109", "y": "36.35558"},
            "phone": None,
            "visitorReviewsScore": 4.54,
            "visitorReviewsTotal": 494,
        },
        "PlaceDetailTopPhotoItem:business": photo_business,
        "PlaceDetailTopPhotoItem:clip": photo_video,
        "PlaceDetailTopPhotoItem:visitor": photo_visitor,
        "PlaceMenuItem:one": menus[0],
        "PlaceMenuItem:two": menus[1],
    }


@pytest.fixture()
def naver_on(monkeypatch):
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    naver_place.reset_block()
    naver_place.clear_image_cache()
    yield
    naver_place.reset_block()
    naver_place.clear_image_cache()


def test_thumbnail_only_for_naver_image_hosts():
    thumb = naver_place.thumbnail("https://ldb-phinf.pstatic.net/2026/a.jpg")
    assert thumb and thumb.startswith("https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf")
    assert thumb.endswith("&type=f640_480")
    # 다른 호스트·http·빈 값은 사진 주소로 쓰지 않는다.
    assert naver_place.thumbnail("https://example.com/a.jpg") is None
    assert naver_place.thumbnail("http://ldb-phinf.pstatic.net/a.jpg") is None
    assert naver_place.thumbnail(None) is None


def test_detail_normalizes_photos_menus_and_hours(monkeypatch):
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_detail_state())))
    venue = naver_place.detail("16054749")

    assert venue and venue["name"] == "레시피제과" and venue["review_count"] == 494
    # 가게 사진이 먼저, 영상(clip)은 빠지고, 사진 주소는 640px 썸네일로 바뀐다.
    sources = [item["source"] for item in venue["photos"]["items"]]
    assert sources[:2] == ["business", "aiView"]
    assert "clip" not in sources and venue["photos"]["total"] == 54
    assert venue["photos"]["items"][0]["url"].startswith("https://search.pstatic.net/common/?")

    menus = venue["menus"]["items"]
    assert menus[0]["price"] == 2600 and menus[0]["price_text"] == "2,600원"
    assert menus[0]["image"].startswith("https://search.pstatic.net/")
    assert menus[1]["price"] is None  # "시가"는 가격이 아니다

    hours = venue["hours"]
    monday = next(period for period in hours["periods"] if period["open_day"] == 1)
    assert (monday["open_minute"], monday["close_day"], monday["close_minute"]) == (0, 1, 1440)
    # 수요일은 영업시간이 없고 정기휴무 설명만 남는다.
    assert all(period["open_day"] != 3 for period in hours["periods"])
    assert hours["weekday_descriptions"][2] == "정기휴무 (매주 수요일)"
    assert "브레이크 15:00–17:00" in hours["weekday_descriptions"][1]
    assert "라스트오더 14:30" in hours["weekday_descriptions"][1]
    assert hours["status_label"] == "21:00에 영업 종료"


def test_find_place_id_requires_same_road_address_and_name(monkeypatch):
    candidate = {
        "id": "16054749",
        "name": "레시피제과",
        "fullAddress": "대전광역시 대덕구 계족로489번길 84 1층",
        "x": "127.428109",
        "y": "36.35558",
    }
    other_branch = {**candidate, "id": "999", "fullAddress": "대전광역시 대덕구 계족로489번길 90"}
    monkeypatch.setattr(
        naver_place, "_fetch",
        lambda url, params=None: (200, _html(_list_state(other_branch, candidate))),
    )
    place = {"name": "레시피제과", "address": "대전 대덕구 계족로489번길 84", "lat": 36.35558, "lng": 127.428109}
    assert naver_place.find_place_id(place) == "16054749"

    # 이름이 다른 가게만 있으면 고르지 않는다(다른 지점 사진을 붙이지 않는다).
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(other_branch))))
    assert naver_place.find_place_id(place) is None
    assert naver_place.last_reason() == "no_match"


def test_find_place_id_accepts_branch_suffix_at_the_same_address(monkeypatch):
    """저장 이름이 "성심당"이어도 같은 건물의 "성심당 본점"만 고른다(같은 주소의 다른 가게는 제외)."""
    main_branch = {
        "id": "11871325", "name": "성심당 본점",
        "fullAddress": "대전광역시 중구 대종로480번길 15", "x": "127.4273419", "y": "36.3276671",
    }
    other_shop = {**main_branch, "id": "20601419", "name": "성심당 우동야"}
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(other_shop, main_branch))))
    place = {"name": "성심당", "address": "대전 중구 대종로480번길 15", "lat": 36.3276671, "lng": 127.4273419}
    assert naver_place.find_place_id(place) == "11871325"
    assert naver_place._name_matches("성심당", "성심당 본점") is True
    assert naver_place._name_matches("성심당", "성심당 우동야") is False


def test_throttled_response_stops_further_requests(monkeypatch):
    calls: list[str] = []

    def throttled(url, **_kwargs):
        calls.append(url)
        return httpx.Response(429, text="")

    monkeypatch.setattr(naver_place, "get_with_retry", throttled)
    naver_place.reset_block()
    assert naver_place._fetch(naver_place.SEARCH_URL) is None
    assert naver_place.last_reason() == "throttled" and naver_place.blocked()
    # 429를 받은 뒤에는 요청을 더 내지 않는다.
    assert naver_place._fetch(naver_place.SEARCH_URL) is None
    assert len(calls) == 1


def test_menu_as_of_reads_naver_date(monkeypatch):
    assert naver_place.menu_as_of("26.11.22") == "2026-11-22"
    assert len(naver_place.menu_as_of(None)) == 10


# --------------------------------------------------------------------------- #
# API 연결: 네이버 우선 → Google/헤이유미 폴백, DB 캐시
# --------------------------------------------------------------------------- #
PLACE = {
    "name": "레시피제과",
    "address": "대전 대덕구 계족로489번길 84",
    "lat": 36.35558,
    "lng": 127.428109,
    "coord_accuracy": "exact",
    "category": "카페",
}


def _venue(monkeypatch) -> dict:
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_detail_state())))
    venue = naver_place.detail("16054749")
    assert venue
    return venue


def test_venue_photos_endpoint_returns_naver_gallery(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    saved = client.post("/api/places", json=PLACE).json()

    body = client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]
    assert body["source"] == "naver_place"
    assert len(body["photos"]) == 2
    assert body["photos"][0]["url"].startswith("https://search.pstatic.net/common/?")
    assert body["attribution"] == {
        "provider": "naver",
        "display_name": "네이버 플레이스",
        "photo_uri": "https://m.place.naver.com/restaurant/16054749/home",
    }

    # 두 번째 요청은 DB 캐시로 답한다(제공처를 다시 부르지 않는다).
    def boom(place):
        raise AssertionError("캐시가 있는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    again = client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]
    assert again["photos"] == body["photos"]


def test_venue_photo_single_path_prefers_naver(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    saved = client.post("/api/places", json=PLACE).json()

    path = client.get(f"/api/places/{saved['id']}/venue-photo").json()["photo_path"]
    assert path and path.startswith("/venue-photos/naver-16054749_")


def test_map_symbol_include_photo_returns_naver_gallery(client, login, bearer, naver_on, monkeypatch):
    """2026-12-20: 접힌 이름표 카드도 사진을 여러 장 보여 준다 — map-symbol 이 사진 목록을 함께 준다."""
    from app.services import public_venues

    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    monkeypatch.setattr(public_venues, "find", lambda q, lat, lng: {
        "name": PLACE["name"], "address": PLACE["address"], "category": "카페 > 베이커리",
        "phone": "", "lat": PLACE["lat"], "lng": PLACE["lng"], "source": "shops",
    })
    headers = bearer(login()["access_token"])
    tap = {"q": PLACE["name"], "lat": PLACE["lat"], "lng": PLACE["lng"]}

    # 사진을 요청하지 않으면 사진 목록도 없다.
    plain = client.get("/api/places/map-symbol", params=tap, headers=headers).json()
    assert "venue_photos" not in plain and plain["photo_path"] is None

    result = client.get("/api/places/map-symbol", params={**tap, "include_photo": True}, headers=headers).json()
    photos = result["venue_photos"]
    assert photos["source"] == "naver_place"
    assert len(photos["photos"]) == 2
    assert photos["photos"][0]["url"].startswith("https://search.pstatic.net/common/?")
    # 예전 앱이 쓰는 한 장 경로도 그대로 남는다.
    assert result["photo_path"] and result["photo_path"].startswith("/venue-photos/naver-16054749_")


def test_map_symbol_include_photo_caps_gallery_at_six(client, login, bearer, naver_on, monkeypatch):
    """2026-12-20: 제공처·캐시가 6장을 넘게 줘도 접힌 카드 사진 목록은 6장까지만 내려 준다."""
    from app.services import public_venues

    venue = _venue(monkeypatch)
    first = venue["photos"]["items"][0]
    venue["photos"]["items"] = [{**first, "url": f"{first['url']}&n={n}"} for n in range(8)]
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    monkeypatch.setattr(public_venues, "find", lambda q, lat, lng: {
        "name": PLACE["name"], "address": PLACE["address"], "category": "카페 > 베이커리",
        "phone": "", "lat": PLACE["lat"], "lng": PLACE["lng"], "source": "shops",
    })
    headers = bearer(login()["access_token"])
    tap = {"q": PLACE["name"], "lat": PLACE["lat"], "lng": PLACE["lng"], "include_photo": True}
    result = client.get("/api/places/map-symbol", params=tap, headers=headers).json()

    photos = result["venue_photos"]["photos"]
    assert len(photos) == 6
    assert [photo["url"][-4:] for photo in photos] == [f"&n={n}" for n in range(6)]
    assert result["venue_photos"]["total"] == 54
    assert result["photo_path"] and result["photo_path"].startswith("/venue-photos/naver-16054749_")


def test_venue_photos_caps_gallery_at_six(client, naver_on, monkeypatch):
    """저장한 가게 상세 갤러리도 6장을 넘기지 않는다."""
    venue = _venue(monkeypatch)
    first = venue["photos"]["items"][0]
    venue["photos"]["items"] = [{**first, "url": f"{first['url']}&n={n}"} for n in range(9)]
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    saved = client.post("/api/places", json=PLACE).json()

    body = client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]
    assert len(body["photos"]) == 6
    assert [photo["url"][-4:] for photo in body["photos"]] == [f"&n={n}" for n in range(6)]


def test_map_symbol_include_photo_skips_naver_when_address_empty(client, login, bearer, naver_on, monkeypatch):
    """2026-12-20: 주소가 빈 공개 장소에는 네이버 사진을 붙이지 않는다(예전 주소 검사 복원)."""
    from app.services import public_venues

    def resolve(place):
        raise AssertionError("주소가 비었는데 네이버를 불렀다")

    monkeypatch.setattr(naver_place, "resolve", resolve)
    monkeypatch.setattr(public_venues, "find", lambda q, lat, lng: {
        "name": PLACE["name"], "address": "", "category": "카페 > 베이커리",
        "phone": "", "lat": PLACE["lat"], "lng": PLACE["lng"], "source": "shops",
    })
    headers = bearer(login()["access_token"])
    tap = {"q": PLACE["name"], "lat": PLACE["lat"], "lng": PLACE["lng"], "include_photo": True}
    result = client.get("/api/places/map-symbol", params=tap, headers=headers).json()

    assert result["place"]["address"] == ""
    assert result["venue_photos"] is None
    assert result["photo_path"] is None


def test_venue_photo_falls_back_to_google_when_naver_has_nothing(client, naver_on, monkeypatch):
    from app.services import venue_photos

    monkeypatch.setattr(naver_place, "resolve", lambda place: None)
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-photo-key")
    monkeypatch.setattr(venue_photos, "photo_place_id", lambda *args, **kwargs: "ChIJ_google")
    saved = client.post("/api/places", json=PLACE).json()

    path = client.get(f"/api/places/{saved['id']}/venue-photo").json()["photo_path"]
    assert path and path.startswith("/venue-photos/ChIJ_google_")
    # 네이버 실패는 6시간 기억해 다시 부르지 않는다.
    key = db.venue_cache_key(db.get_place(saved["id"]), "photos")
    assert db.venue_cache_cooling_down(key)


def test_venue_menu_uses_naver_and_labels_source(client, naver_on, monkeypatch):
    from app.services import venue_menus

    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    monkeypatch.setattr(venue_menus, "heyyumi_key", lambda: "test-key")
    saved = client.post("/api/places", json=PLACE).json()

    menu = client.get(f"/api/places/{saved['id']}/venue-menu").json()["venue_menu"]
    assert menu["menu_source"]["label"] == "네이버 플레이스"
    assert menu["menu_source"]["as_of"] == "2026-11-22"
    assert menu["menu_source"]["url"].endswith("/restaurant/16054749/home")
    # 가격이 있는 메뉴만 앱에 보낸다("시가" 제외).
    assert [item["name"] for item in menu["menus"]] == ["쌀소금빵 🥐"]
    assert menu["menus"][0]["price"] == 2600
    assert menu["menus"][0]["description"] == "쫄깃한 쌀가루 반죽"


def test_opening_hours_uses_naver_first(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    saved = client.post("/api/places", json=PLACE).json()

    hours = client.get(f"/api/places/{saved['id']}/opening-hours").json()["opening_hours"]
    assert hours["source"] == "naver_place"
    assert hours["utc_offset_minutes"] == 540
    assert hours["weekday_descriptions"][2] == "정기휴무 (매주 수요일)"
    assert any(period["open_day"] == 1 for period in hours["periods"])


def test_cache_ttl_expiry_refetches_once(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    calls: list[str] = []

    def resolve(place):
        calls.append("resolve")
        return venue

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = client.post("/api/places", json=PLACE).json()
    client.get(f"/api/places/{saved['id']}/venue-photos")
    assert calls == ["resolve"]

    # 영업시간(1일)만 지나면 그 구역은 다시 받는다.
    key = db.venue_cache_key(db.get_place(saved["id"]), "hours")
    old = time.strftime("%Y-%m-%dT%H:%M:%S+09:00", time.localtime(time.time() - 2 * 24 * 60 * 60))
    with db.get_conn() as conn:
        conn.execute("UPDATE venue_cache SET fetched_at = ? WHERE key = ?", (old, key))
        conn.commit()
    client.get(f"/api/places/{saved['id']}/opening-hours")
    assert calls == ["resolve", "resolve"]


def test_naver_image_proxy_serves_thumbnail(client, naver_on, monkeypatch):
    from app.services import venue_photos

    url = "https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2Fa.jpg&type=f640_480"
    db.venue_cache_put(
        "naver:16054749:photos", "naver", "16054749",
        json.dumps({"items": [{"url": url}], "total": 54}),
    )
    requested: list[str] = []

    def fake_get(target, **_kwargs):
        requested.append(target)
        return httpx.Response(200, content=b"\xff\xd8thumb", headers={"content-type": "image/jpeg"})

    monkeypatch.setattr(naver_place, "get_with_retry", fake_get)
    expires = str(int(time.time()) + 600)
    token = f"naver-16054749_{expires}_{venue_photos._link_signature('naver-16054749', expires)}"

    response = client.get(f"/venue-photos/{token}/image", params={"w": "640"})
    assert response.status_code == 200
    assert response.content == b"\xff\xd8thumb"
    assert requested == [url]
