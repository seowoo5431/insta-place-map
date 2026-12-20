"""네이버 플레이스 연동: 정규화·매칭·캐시·폴백.

네트워크는 쓰지 않는다. HTML은 실제 응답 구조(2026-12-12 실측)를 줄여 만든 것이고,
요청은 `naver_place._fetch`·`httpx` 대역으로 바꿔 끼운다.
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timedelta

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
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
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
    monkeypatch.setattr(naver_place, "lookup_label", lambda *args, **kwargs: None)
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
    assert result["attribution"] == {
        "provider": "naver", "display_name": "네이버 플레이스",
        "photo_uri": "https://m.place.naver.com/restaurant/16054749/home",
    }


def test_map_symbol_include_photo_caps_gallery_at_six(client, login, bearer, naver_on, monkeypatch):
    """2026-12-20: 제공처·캐시가 6장을 넘게 줘도 접힌 카드 사진 목록은 6장까지만 내려 준다."""
    from app.services import public_venues

    venue = _venue(monkeypatch)
    first = venue["photos"]["items"][0]
    venue["photos"]["items"] = [{**first, "url": f"{first['url']}&n={n}"} for n in range(8)]
    monkeypatch.setattr(naver_place, "lookup_label", lambda *args, **kwargs: None)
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
    """2026-12-20: 주소가 빈 공개 장소에는 네이버 사진을 붙이지 않고 묻지도 않는다."""
    from app.services import public_venues

    def resolve(place):
        raise AssertionError("주소가 비었는데 네이버를 불렀다")

    monkeypatch.setattr(naver_place, "lookup_label", lambda *args, **kwargs: None)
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
    assert result["attribution"] is None


def test_venue_photo_returns_null_when_naver_has_nothing(client, naver_on, monkeypatch):
    """네이버에 사진이 없으면 구글 폴백 없이 `null`을 준다(2026-12-13 서우 님 결정)."""
    from app.services import venue_photos

    # 구글 키를 다 켜 두고 대역까지 걸어 둔다 — 폴백이 되살아나면 바로 실패한다.
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", "1")
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-photo-key")
    monkeypatch.setattr(naver_place, "resolve", lambda place: None)

    def forbidden(*_args, **_kwargs):
        raise AssertionError("구글 Places를 불렀어요 — 이제 네이버 플레이스만 씁니다.")

    monkeypatch.setattr(venue_photos, "photo_place_id", forbidden)
    saved = client.post("/api/places", json=PLACE).json()

    assert client.get(f"/api/places/{saved['id']}/venue-photo").json() == {
        "photo_path": None, "attribution": None,
    }
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json() == {"venue_photos": None}
    # 네이버 실패는 기억해 다시 부르지 않는다.
    key = db.venue_cache_key(db.get_place(saved["id"]), "photos")
    assert db.venue_cache_cooling_down(key)


def test_venue_menu_uses_naver_and_labels_source(client, naver_on, monkeypatch):

    venue = _venue(monkeypatch)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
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


def test_find_place_id_tolerates_spacing_in_the_road_address(monkeypatch):
    """`계족로 489번길 84`처럼 띄어 쓴 저장 주소도 같은 가게로 본다(2026-12-12 실서버 재현)."""
    candidate = {
        "id": "16054749",
        "name": "레시피제과",
        "fullAddress": "대전 대덕구 계족로489번길 84",
        "x": "127.428109",
        "y": "36.35558",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(candidate))))
    place = {"name": "레시피제과", "address": "대전 대덕구 계족로 489번길 84", "lat": 36.35558, "lng": 127.428109}

    assert naver_place.find_place_id(place) == "16054749"


def test_find_place_id_uses_name_and_coordinates_for_a_jibeon_address(monkeypatch):
    """지번 주소로 저장한 가게도 같은 이름이 100m 안에 한 곳뿐이면 찾는다.

    예전에는 도로명 주소가 없으면 곧바로 포기해(`no_road_address`) 사진·메뉴가 조용히 비었다.
    """
    candidate = {
        "id": "16054749",
        "name": "레시피제과",
        "fullAddress": "대전 대덕구 계족로489번길 84",
        "x": "127.428109",
        "y": "36.35558",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(candidate))))
    place = {"name": "레시피제과", "address": "대전 대덕구 중리동 245-21", "lat": 36.35558, "lng": 127.428109}

    assert naver_place.find_place_id(place) == "16054749"


def test_find_place_id_uses_coordinates_when_the_address_is_empty(monkeypatch):
    """주소 없이 링크로 담은 장소도 이름 + 좌표로 찾는다."""
    candidate = {
        "id": "16054749",
        "name": "레시피제과",
        "fullAddress": "대전 대덕구 계족로489번길 84",
        "x": "127.428109",
        "y": "36.35558",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(candidate))))
    place = {"name": "레시피제과", "address": "", "lat": 36.35558, "lng": 127.428109}

    assert naver_place.find_place_id(place) == "16054749"


def test_find_place_id_does_not_guess_from_far_away_same_name(monkeypatch):
    """이름이 같아도 100m 밖이면(주소를 모를 때도) 고르지 않는다."""
    far = {
        "id": "999",
        "name": "레시피제과",
        "fullAddress": "대전 대덕구 계족로489번길 500",
        "x": "127.433100",
        "y": "36.359900",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(far))))
    place = {"name": "레시피제과", "address": "", "lat": 36.35558, "lng": 127.428109}

    assert naver_place.find_place_id(place) is None
    assert naver_place.last_reason() == "no_match"


def test_can_lookup_allows_places_without_an_address(monkeypatch):
    # conftest 는 테스트를 오프라인(GEOCODE_PROVIDER=offline)으로 돌린다. 이 검사는
    # 운영 설정(auto)에서의 판단이라 명시적으로 켠다.
    monkeypatch.setenv("GEOCODE_PROVIDER", "auto")
    monkeypatch.delenv("NAVER_PLACE_ENABLED", raising=False)
    """주소가 없어도 이름 + 좌표가 있으면 네이버에 물어본다."""
    assert naver_place.can_lookup({"name": "레시피제과", "lat": 36.35558, "lng": 127.428109}) is True
    assert naver_place.can_lookup({"name": "레시피제과", "address": "대전 대덕구 계족로489번길 84"}) is True
    assert naver_place.can_lookup({"name": "", "lat": 36.35558, "lng": 127.428109}) is False
    assert naver_place.can_lookup({"name": "레시피제과"}) is False


# --------------------------------------------------------------------------- #
# 2026-12-12 실서버 재현 → 수정: 건물명·층 주소, 지점명 검색어, 영업시간 없음, 실패 쿨다운
# --------------------------------------------------------------------------- #
def test_find_place_id_accepts_building_name_and_floor_suffix(monkeypatch):
    """네이버 주소 뒤에 `광신빌딩 1층`이 붙어도 같은 건물(도로명+건물번호)로 고른다.

    2026-12-12 실서버에서 투썸플레이스 대전둔산대로점이 이 차이 때문에 `no_match`였다.
    """
    same_building = {
        "id": "19876543",
        "name": "투썸플레이스 대전둔산대로점",
        "fullAddress": "대전광역시 서구 대덕대로 243 광신빌딩 1층",
        "x": "127.3831", "y": "36.3512",
    }
    next_building = {**same_building, "id": "999", "fullAddress": "대전광역시 서구 대덕대로 245"}
    monkeypatch.setattr(
        naver_place, "_fetch",
        lambda url, params=None: (200, _html(_list_state(next_building, same_building))),
    )
    place = {
        "name": "투썸플레이스 대전둔산대로점", "address": "대전 서구 대덕대로 243",
        "lat": 36.3512, "lng": 127.3831,
    }
    assert naver_place.find_place_id(place) == "19876543"


def test_address_matches_ignores_building_and_floor_but_not_the_number():
    # 네이버가 뒤에 붙이는 건물명·층 표기(실서버 9곳 중 6곳의 원인).
    assert naver_place._address_matches("대전 서구 대덕대로 243", "대전광역시 서구 대덕대로 243 광신빌딩 1층")
    assert naver_place._address_matches("대전 서구 계룡로 548", "대전광역시 서구 계룡로 548 1,2층")
    assert naver_place._address_matches("대전 서구 대덕대로185번길 27", "대전광역시 서구 대덕대로185번길 27 수정빌딩 4층")
    assert naver_place._address_matches("대전 유성구 농대로 6-1", "대전광역시 유성구 농대로 6-1 지상 1층")
    assert naver_place._address_matches("대전 동구 중앙로 215", "대전광역시 동구 중앙로 215 대전역사 2F")
    # 건물번호가 다르면 다른 곳이다(다른 지점 사진을 붙이지 않는다).
    assert not naver_place._address_matches("대전 대덕구 계족로489번길 84", "대전광역시 대덕구 계족로489번길 90")
    assert not naver_place._address_matches("대전 서구 대덕대로 243", "대전광역시 서구 대덕대로 2430")
    assert not naver_place._address_matches("대전 서구 대덕대로 243", "대전광역시 서구 대덕대로 243-1")


def test_find_place_id_retries_without_the_branch_name(monkeypatch):
    """`원조태평소국밥 본점`은 네이버 검색이 0건 → `원조태평소국밥`으로 한 번 더 묻는다."""
    queries: list[str] = []
    branch = {
        "id": "13579246",
        "name": "원조태평소국밥별관",
        "fullAddress": "대전광역시 중구 태평로 116-1",
        "x": "127.4011", "y": "36.3232",
    }

    def fake_fetch(url, params=None):
        if url == naver_place.SEARCH_URL:
            queries.append(params["query"])
            # 저장 이름 그대로의 질의는 0건(실측), 짧은 질의는 결과가 있다.
            return 200, _html(_list_state(branch) if params["query"] == "원조태평소국밥" else {})
        return 200, _html(_detail_state())

    monkeypatch.setattr(naver_place, "_fetch", fake_fetch)
    place = {"name": "원조태평소국밥 본점", "address": "대전 중구 태평로 116-1", "lat": 36.3232, "lng": 127.4011}

    assert naver_place.find_place_id(place) == "13579246"
    assert queries == ["원조태평소국밥 본점", "원조태평소국밥"]
    assert naver_place._name_matches("원조태평소국밥 본점", "원조태평소국밥별관") is True


def test_search_queries_shorten_branch_and_symbols():
    assert naver_place._search_queries("원조태평소국밥 본점") == ["원조태평소국밥 본점", "원조태평소국밥"]
    assert naver_place._search_queries("모즈토리 둔산점")[1] == "모즈토리"
    # `&`가 든 이름은 그대로는 0건이라 특수문자를 띄어 쓴 질의도 함께 본다.
    assert "비스트로 에노테카 퍼블릭" in naver_place._search_queries("비스트로&에노테카 퍼블릭")
    # 한 단어 이름은 지점 표기로 오해해 자르지 않는다(`서울양복점`).
    assert naver_place._search_queries("서울양복점") == ["서울양복점"]


def test_find_place_id_refuses_a_sibling_branch_at_another_building(monkeypatch):
    """같은 이름의 다른 지점(건물번호가 다름)은 고르지 않는다(회귀)."""
    sibling = {
        "id": "777",
        "name": "레시피제과 중리점",
        "fullAddress": "대전광역시 대덕구 계족로489번길 90",
        "x": "127.428500", "y": "36.355700",
    }
    monkeypatch.setattr(naver_place, "_fetch", lambda url, params=None: (200, _html(_list_state(sibling))))
    place = {"name": "레시피제과", "address": "대전 대덕구 계족로489번길 84", "lat": 36.35558, "lng": 127.428109}

    assert naver_place.find_place_id(place) is None
    assert naver_place.last_reason() == "no_match"


def test_venue_hours_absent_is_cached_complete(client, naver_on, monkeypatch):
    """영업시간이 없는 가게(스타벅스·편의점)도 캐시가 '완결'이 되고 다시 긁지 않는다."""
    venue = _venue(monkeypatch)
    venue["hours"] = None  # 네이버가 영업시간을 주지 않는 가게
    calls: list[str] = []

    def resolve(place):
        calls.append("resolve")
        return venue

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = client.post("/api/places", json=PLACE).json()

    assert client.get(f"/api/places/{saved['id']}/opening-hours").json()["opening_hours"] is None
    key = db.venue_cache_key(db.get_place(saved["id"]), "hours")
    row = db.venue_cache_get(key, db.VENUE_CACHE_TTL_SECONDS["hours"])
    assert row and json.loads(row["payload"]) == {"absent": True}

    after_first = len(calls)
    assert client.get(f"/api/places/{saved['id']}/opening-hours").json()["opening_hours"] is None
    # 사진·메뉴는 그대로 나오고, 세 구역이 다 찼으므로 두 번째는 제공처를 부르지 않는다.
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]["source"] == "naver_place"
    assert len(calls) == after_first


def test_saving_a_place_prefetches_naver_venue(client, naver_on, monkeypatch):
    """저장하면 응답 뒤 백그라운드로 사진·메뉴·영업시간을 미리 받아 둔다(첫 진입 3.3초 → 0.9초)."""
    venue = _venue(monkeypatch)
    calls: list[str] = []

    def resolve(place):
        calls.append(str(place.get("name")))
        return venue

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = client.post("/api/places", json=PLACE).json()
    assert calls == ["레시피제과"]  # 저장 응답 뒤 선반입 한 번

    def boom(place):  # 상세를 열 때는 이미 캐시에 있어 제공처를 부르지 않는다.
        raise AssertionError("선반입이 끝났는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    body = client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]
    assert body["source"] == "naver_place" and len(body["photos"]) == 2
    menu = client.get(f"/api/places/{saved['id']}/venue-menu").json()["venue_menu"]
    assert menu["menus"][0]["price"] == 2600


def test_naver_locks_are_per_place():
    from app.main import _naver_resolve_lock

    assert _naver_resolve_lock("kakao:1:photos") is _naver_resolve_lock("kakao:1:photos")
    assert _naver_resolve_lock("kakao:1:photos") is not _naver_resolve_lock("kakao:2:photos")


def test_match_failure_cooldown_is_short_and_throttle_stays_long():
    """매칭 실패는 30분만 잠그고, 429·차단은 6시간 그대로 둔다(코드를 고치면 바로 회복)."""
    db.venue_cache_fail("kakao:501:photos", "naver", "no_match")
    db.venue_cache_fail("kakao:502:photos", "naver", "throttled")
    assert db.venue_cache_cooling_down("kakao:501:photos")
    assert db.venue_cache_cooling_down("kakao:502:photos")

    old = (datetime.now(db.KST) - timedelta(minutes=31)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        conn.execute("UPDATE venue_cache SET failed_at = ? WHERE key IN (?, ?)", (old, "kakao:501:photos", "kakao:502:photos"))
        conn.commit()
    assert not db.venue_cache_cooling_down("kakao:501:photos")  # 31분 지나면 다시 시도
    assert db.venue_cache_cooling_down("kakao:502:photos")  # 429는 아직 잠금


def test_failure_cleanup_at_startup_keeps_cached_payload():
    """배포 직후 실패 기록은 지우고, 이미 받아 둔 사진·메뉴는 그대로 둔다."""
    db.venue_cache_put("kakao:601:photos", "naver", "601", '{"items": [{"url": "https://search.pstatic.net/x"}]}')
    db.venue_cache_fail("kakao:601:photos", "naver", "no_match")
    db.venue_cache_fail("kakao:602:photos", "naver", "no_match")

    db.venue_cache_clear_failures()

    kept = db.venue_cache_get("kakao:601:photos")
    assert kept and kept["failed_at"] is None and json.loads(kept["payload"])["items"]
    assert db.venue_cache_get("kakao:602:photos") is None
    assert not db.venue_cache_cooling_down("kakao:601:photos")


# --------------------------------------------------------------------------- #
# 속도: 저장 선반입이 세 구역을 한 번에, 동시 요청은 네이버 한 번만, 히트는 DB도 안 읽는다
# --------------------------------------------------------------------------- #
def test_prefetch_fills_photos_menus_and_hours_in_one_naver_call(client, naver_on, monkeypatch):
    """저장 선반입 한 번이 사진·메뉴·영업시간을 **함께** `venue_cache`에 채운다(2026-12-13)."""
    venue = _venue(monkeypatch)
    calls: list[str] = []
    monkeypatch.setattr(naver_place, "resolve", lambda place: calls.append("resolve") or venue)

    saved = client.post("/api/places", json=PLACE).json()
    assert calls == ["resolve"]

    place = db.get_place(saved["id"])
    rows = db.venue_cache_get_many({
        db.venue_cache_key(place, section): db.VENUE_CACHE_TTL_SECONDS[section]
        for section in db.VENUE_CACHE_SECTIONS
    })
    assert set(rows) == {db.venue_cache_key(place, section) for section in db.VENUE_CACHE_SECTIONS}
    assert all(row["source"] == "naver" for row in rows.values())

    def boom(place):  # 상세를 열 때는 세 구역 모두 이미 캐시에 있다.
        raise AssertionError("선반입이 끝났는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]["source"] == "naver_place"
    assert client.get(f"/api/places/{saved['id']}/venue-menu").json()["venue_menu"]["menu_source"]["label"] == "네이버 플레이스"
    assert client.get(f"/api/places/{saved['id']}/opening-hours").json()["opening_hours"]["source"] == "naver_place"


def test_three_venue_endpoints_share_one_naver_fetch(client, naver_on, monkeypatch):
    """사진·메뉴·영업시간을 동시에 불러도 네이버는 **한 번만** 긁고 나머지는 기다려 캐시를 쓴다."""
    import threading
    from concurrent.futures import ThreadPoolExecutor

    venue = _venue(monkeypatch)
    calls: list[str] = []
    started = threading.Event()

    def resolve(place):
        calls.append("resolve")
        started.set()
        # 첫 요청이 네이버를 읽는 동안 나머지 둘이 잠금 앞에서 기다리게 한다.
        time.sleep(0.2)
        return venue

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = client.post("/api/places", json=PLACE).json()
    # 선반입이 담아 둔 줄을 비워 세 요청이 캐시 미스에서 경쟁하게 만든다.
    db.venue_cache_clear()
    calls.clear()

    paths = ("venue-photos", "venue-menu", "opening-hours")
    with ThreadPoolExecutor(max_workers=len(paths)) as pool:
        responses = list(pool.map(lambda path: client.get(f"/api/places/{saved['id']}/{path}"), paths))

    assert started.is_set()
    assert [response.status_code for response in responses] == [200, 200, 200]
    assert calls == ["resolve"]
    assert responses[0].json()["venue_photos"]["source"] == "naver_place"
    assert responses[1].json()["venue_menu"]["menu_source"]["label"] == "네이버 플레이스"
    assert responses[2].json()["opening_hours"]["source"] == "naver_place"


def test_venue_cache_get_many_reads_three_sections_in_one_query(monkeypatch):
    """캐시 히트는 구역 3개를 한 번의 DB 질의로 읽는다(왕복 3번 → 1번)."""
    monkeypatch.setenv("PINMAP_VENUE_MEMO_SECONDS", "0")
    keys = {"kakao:701:photos": 100, "kakao:701:menus": 100, "kakao:701:hours": 100}
    for key in keys:
        db.venue_cache_put(key, "naver", "701", '{"items": []}')
    db.reset_venue_cache_memo()

    statements: list[str] = []
    real_get_conn = db.get_conn

    class Counting:
        def __init__(self, inner):
            self._inner = inner

        def __enter__(self):
            self._inner.__enter__()
            return self

        def __exit__(self, *exc):
            return self._inner.__exit__(*exc)

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def execute(self, sql, params=()):
            statements.append(sql)
            return self._inner.execute(sql, params)

    monkeypatch.setattr(db, "get_conn", lambda: Counting(real_get_conn()))
    rows = db.venue_cache_get_many(keys)

    assert set(rows) == set(keys)
    assert len(statements) == 1, statements
    assert statements[0].count("?") == 3


def test_venue_cache_memo_answers_without_db_for_a_minute(monkeypatch):
    """방금 읽은 줄은 서버 메모리에 60초 담아 DB도 다시 읽지 않는다(히트 0.9초 → 0.2초대)."""
    monkeypatch.setenv("PINMAP_VENUE_MEMO_SECONDS", "60")
    key = "kakao:702:photos"
    db.venue_cache_put(key, "naver", "702", '{"items": [{"url": "https://search.pstatic.net/x"}]}')

    first = db.venue_cache_get_many({key: 100})
    assert first[key]["payload"]

    # DB에서 줄을 지워도(메모리 캐시는 그대로) 같은 줄로 답한다.
    with db.get_conn() as conn:
        conn.execute("DELETE FROM venue_cache WHERE key = ?", (key,))
        conn.commit()
    again = db.venue_cache_get_many({key: 100})
    assert again[key]["payload"] == first[key]["payload"]

    # 캐시를 비우는 경로는 메모리도 같이 지운다.
    db.venue_cache_clear()
    assert db.venue_cache_get_many({key: 100}) == {}
