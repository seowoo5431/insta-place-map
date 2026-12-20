"""API 통합 테스트 (네트워크 없이)."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

SAMPLE_CAPTION = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""


def test_map_symbol_previews_exact_location_and_saves_only_on_request(client, login, bearer, monkeypatch, tmp_path):
    import sqlite3
    from concurrent.futures import ThreadPoolExecutor
    from contextlib import closing

    from app.services import public_venues, venue_menus, venue_photos

    address = "서울 종로구 창경궁로35길 3"
    name = "혜화 순대국밥점"
    hospital = "혜화병원"
    filename = tmp_path / "venues.sqlite"
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(filename))

    def update(sql, parameters=()):
        with closing(sqlite3.connect(filename)) as conn, conn:
            conn.execute(sql, parameters)

    update("CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, phone TEXT, source TEXT, lat REAL, lng REAL)")
    insert = "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    update(insert, ("혜화순대국밥", name, address, "한식", "", "shops", 37.587, 127.001))
    update(insert, ("혜화순대국밥", name, address + "0", "한식", "", "shops", 37.587, 127.011))
    update(insert, ("혜화칼국수", "혜화칼국수", address, "한식", "", "shops", 37.587, 127.001))
    update(insert, (hospital, hospital, address, "병원", "02-123-4567", "care", 37.587, 127.001))
    menu = [{"name": "순대국밥", "price": 10000}]
    menu_source = {"label": "공개 메뉴", "url": venue_menus.SOURCE_URL, "as_of": "2026-09-30"}
    monkeypatch.setattr(venue_menus, "public_menu", lambda place: (menu, menu_source) if place.get("address") == address else None)
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-photo-key")
    searches = []

    def photo(name, matched_address, key, *, coordinates):
        searches.append((name, matched_address, key, coordinates))
        return "ChIJ_test"

    monkeypatch.setattr(venue_photos, "photo_place_id", photo)
    headers = bearer(login()["access_token"])
    base = "/api/places/map-symbol"
    tap = {"q": "혜화순대국밥", "lat": 37.587, "lng": 127.001}
    result = client.get(base, params=tap, headers=headers).json()
    place = result["place"]
    assert place["address"] == address
    assert place["phone"] is None
    assert place["source_url"] == public_venues.SOURCES["shops"]
    assert place["menus"] == menu
    assert result["saved"] is None and result["photo_path"] is None and not searches
    assert "venue_menu" not in result
    assert client.get("/api/places", headers=headers).json()["total"] == 0

    assert client.get(base, params={**tap, "include_photo": True}, headers=headers).json()["photo_path"].startswith("/venue-photos/")
    assert searches == [(name, address, "test-photo-key", (tap["lat"], tap["lng"]))]
    live_menu = [{"name": "맑은국밥", "price": 12000}]
    live_source = {"label": "헤이유미", "url": "https://heyyumi.ai/places/123", "as_of": "2026-12-05"}
    monkeypatch.setattr(venue_menus, "heyyumi_key", lambda: "test-key")
    monkeypatch.setattr(venue_menus, "heyyumi_menu", lambda data, key: (live_menu, live_source))
    with_menu = client.get(base, params={**tap, "include_menu": True}, headers=headers)
    assert with_menu.json()["venue_menu"] == {"menus": live_menu, "menu_source": live_source}
    assert with_menu.json()["place"]["menus"] == menu
    assert with_menu.headers["Cache-Control"] == "private, no-store"

    payload = {**tap, "name": place["name"], "address": address}
    update(insert, ("혜화순대국밥", name, address + " 2층", "한식", "", "shops", 37.587, 127.001))
    assert client.get(base, params=tap, headers=headers).json() == {"place": None, "saved": None, "photo_path": None}
    assert client.post(base, json=payload, headers=headers).status_code == 409
    update("DELETE FROM venues WHERE address=?", (address + " 2층",))
    assert client.post(base, json={**payload, "address": address + "0"}, headers=headers).status_code == 409
    assert client.post(base, json=payload).status_code == 401

    with ThreadPoolExecutor(max_workers=2) as executor:
        replies = list(executor.map(lambda _: client.post(base, json=payload, headers=headers).json(), range(2)))
    assert sorted(reply["created"] for reply in replies) == [False, True]
    assert replies[0]["place"]["id"] == replies[1]["place"]["id"]
    assert client.get("/api/places", headers=headers).json()["total"] == 1
    assert client.get(base, params=tap, headers=headers).json()["saved"]["id"] == replies[0]["place"]["id"]
    other_headers = bearer(login()["access_token"])
    assert client.get(base, params=tap, headers=other_headers).json()["saved"] is None
    assert client.get(f"/api/places/{replies[0]['place']['id']}/venue-menu", headers=other_headers).status_code == 404
    hospital_tap = {**tap, "q": hospital}
    assert client.get(base, params=hospital_tap, headers=headers).json()["place"]["phone"] == "02-123-4567"
    saved_hospital = client.post(base, json={**hospital_tap, "name": hospital, "address": address}, headers=headers).json()["place"]
    assert saved_hospital["source_url"] == public_venues.SOURCES["care"]
    assert saved_hospital["phone"] == "02-123-4567"


def test_venue_photos_without_address_never_use_naver_or_google(client, monkeypatch):
    """2026-12-20: 주소가 빈 장소는 사진 제공처를 부르지 않고 사진을 붙이지 않는다."""
    from app.services import naver_place, venue_photos

    monkeypatch.setattr(naver_place, "enabled", lambda: True)

    def boom(*args, **kwargs):
        raise AssertionError("주소가 비었는데 사진 제공처를 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-photo-key")
    monkeypatch.setattr(venue_photos, "photo_place_id", boom)
    saved = client.post("/api/places", json={"name": "주소 없는 가게", "lat": 36.35, "lng": 127.42}).json()

    assert client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"] is None
    assert client.get(f"/api/places/{saved['id']}/venue-photo").json()["photo_path"] is None


def test_confirmed_search_save_reuses_existing_place_per_account(client, login, bearer):
    from concurrent.futures import ThreadPoolExecutor

    headers = bearer(login()["access_token"])
    url = "/api/places?reuse_existing=true"
    place = {"name": "검증 식당", "address": "대전 동구 대전로 10-1", "lat": 36.34, "lng": 127.42,
             "coord_accuracy": "exact", "note": "기존 메모"}

    with ThreadPoolExecutor(max_workers=2) as executor:
        replies = list(executor.map(lambda _: client.post(url, json=place, headers=headers), range(2)))
    assert sorted(reply.status_code for reply in replies) == [200, 201]
    existing_id = replies[0].json()["id"]
    assert replies[1].json()["id"] == existing_id
    assert client.get("/api/places", headers=headers).json()["total"] == 1

    same_address = client.post(url, json={**place, "address": f" {place['address']} ", "note": "새 요청"}, headers=headers)
    assert same_address.status_code == 200
    assert (same_address.json()["id"], same_address.json()["note"]) == (existing_id, "기존 메모")

    other_branch = client.post(url, json={**place, "address": "대전 동구 대전로 101"}, headers=headers)
    other_account = client.post(url, json=place, headers=bearer(login()["access_token"]))
    manual = client.post("/api/places", params={"allow_duplicate": "true"}, json=place, headers=headers)
    assert all(reply.status_code == 201 and reply.json()["id"] != existing_id
               for reply in (other_branch, other_account, manual))
    assert client.post(url, json=place).status_code == 401


def test_place_save_skips_the_same_place_unless_explicitly_allowed(client, login, bearer):
    headers = bearer(login()["access_token"])
    place = {"name": "중복 검사 식당", "address": "대전 동구 대전로 10-1", "lat": 36.34, "lng": 127.42,
             "coord_accuracy": "exact", "source_url": "https://www.instagram.com/p/dup-test/"}

    first = client.post("/api/places", json=place, headers=headers)
    assert first.status_code == 201
    assert first.json()["duplicate"] is False

    # 같은 링크·같은 자리: 새 핀을 만들지 않고 기존 장소를 돌려준다.
    again = client.post("/api/places", json={**place, "name": "중복검사식당"}, headers=headers)
    assert again.status_code == 200
    assert (again.json()["id"], again.json()["duplicate"]) == (first.json()["id"], True)
    assert client.get("/api/places", headers=headers).json()["total"] == 1

    # 같은 이름이라도 주소와 좌표가 다른 지점은 따로 저장한다.
    other_branch = client.post(
        "/api/places",
        json={**place, "address": "대전 동구 대전로 101", "lat": 36.35, "lng": 127.43,
              "source_url": None},
        headers=headers,
    )
    assert other_branch.status_code == 201
    assert other_branch.json()["id"] != first.json()["id"]

    # 주소 표기가 조금 달라도 이름이 같고 120m 안이면 같은 자리로 본다.
    nearby = client.post("/api/places", json={**place, "name": "중복 검사 식당", "address": "대전 동구 대전로 10-1 2층",
                                               "lat": 36.3401, "lng": 127.4201, "source_url": None}, headers=headers)
    assert nearby.status_code == 200
    assert nearby.json()["id"] == first.json()["id"]

    # 사용자가 "새 장소로 따로 저장"을 고르면 그대로 만든다.
    manual = client.post("/api/places", params={"allow_duplicate": "true"}, json=place, headers=headers)
    assert manual.status_code == 201
    assert manual.json()["id"] != first.json()["id"]


def test_confirmed_search_save_prefers_provider_id_to_name_and_address(client, login, bearer):
    headers = bearer(login()["access_token"])
    url = "/api/places?reuse_existing=true"
    place = {"name": "검증 식당", "address": "대전 동구 대전로 10", "lat": 36.34, "lng": 127.42,
             "coord_accuracy": "exact", "source_url": "https://map.naver.com/p/entry/place/1001"}
    first = client.post(url, json=place, headers=headers)
    second = client.post(url, json={**place, "source_url": "https://m.place.naver.com/restaurant/1002/home"}, headers=headers)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] != second.json()["id"]

    repeat = client.post(url, json={**place, "source_url": "https://m.place.naver.com/restaurant/1002/menu",
                                    "name": "검증식당"}, headers=headers)
    assert repeat.status_code == 200
    assert repeat.json()["id"] == second.json()["id"]


def test_saved_place_receives_only_unambiguous_public_menu(client, monkeypatch, tmp_path):
    import csv
    import gzip

    from app.services import venue_menus

    path = tmp_path / "menus.csv.gz"
    with gzip.open(path, "wt", encoding="utf-8", newline="") as source:
        writer = csv.writer(source)
        writer.writerow(["구분", "업소명", "주소", *(
            f"착한가격메뉴 {field}{number}" for number in range(1, 5) for field in ("품목", "가격")
        )])
        writer.writerow(["외식업", "한길 식당", "서울특별시 종로구 창경궁로35길 3 (혜화동) 1층",
                         "순대국밥", "10,000원", "커피", "변동", "국수", "8000", "국수", "9000"])
        writer.writerow(["외식업", "다른 가게", "서울특별시 종로구 창경궁로35길 3", "커피", "5000"])
        writer.writerow(["외식업", "두 지점", "서울특별시 종로구 창경궁로35길 15 1층", "커피", "5000"])
        writer.writerow(["외식업", "두 지점", "서울특별시 종로구 창경궁로35길 15 2층", "커피", "7000"])
        writer.writerow(["외식업", "레시피제과", "대전광역시 대덕구 계족로489번길 84 1층", "쌀소금빵", "2600"])
        writer.writerow(["외식업", "햇살집 베이커리", "대전광역시 대덕구 계족로489번길 90", "쌀소금빵", "1800"])
        writer.writerow(["외식업", "햇살집제과", "대전광역시 대덕구 계족로489번길 90", "쌀소금빵", "2500"])
    monkeypatch.setattr(venue_menus, "SNAPSHOT_PATH", path)
    monkeypatch.setattr(venue_menus, "SNAPSHOT_DATE", date.today())
    assert client.get("/api/health").json()["menu_catalog"] == {
        "as_of": date.today().isoformat(), "age_days": 0, "entries": 6, "available": True,
    }

    address = "서울 종로구 창경궁로35길 3"
    saved = client.post("/api/places", json={
        "name": "한길식당", "address": address, "source_url": "https://www.instagram.com/p/menu/",
    }).json()
    path = f"/api/places/{saved['id']}"
    expected = [{"name": "순대국밥", "price": 10000}]
    assert client.get(path).json()["menus"] == expected
    listed = next(place for place in client.get("/api/places").json()["items"] if place["id"] == saved["id"])
    assert listed["menus"] == expected
    assert listed["menu_source"] == {
        "label": "행정안전부 착한가격업소", "url": venue_menus.SOURCE_URL, "as_of": date.today().isoformat(),
    }
    short_name = {"name": "레시피", "address": "대전 대덕구 계족로489번길 84"}
    assert client.post("/api/places", json=short_name).json()["menus"] == [{"name": "쌀소금빵", "price": 2600}]

    for name, other_address in (
        ("비슷한 식당", address), ("한길식당", address + "0"), ("한길식당", address + " 2층"),
        ("두 지점", "서울 종로구 창경궁로35길 15"),
        ("레시피", short_name["address"] + " 2층"), ("햇살집", "대전 대덕구 계족로489번길 90"),
    ):
        mismatch = client.post("/api/places", json={"name": name, "address": other_address}).json()
        assert mismatch["menus"] == []
        assert "menu_source" not in mismatch

    saved_post = client.post("/api/places", params={"allow_duplicate": "true"}, json={
        "name": "한길식당", "address": address, "source_url": "https://www.instagram.com/p/menu/",
        "source_text": "순대국밥 11,000원", "menus": [{"name": "순대국밥", "price": 11000}],
    }).json()
    assert saved_post["menus"] == [{"name": "순대국밥", "price": 11000}]
    assert "menu_source" not in saved_post

    monkeypatch.setattr(venue_menus, "SNAPSHOT_DATE", date.today() - timedelta(days=venue_menus.MAX_AGE_DAYS + 1))
    assert not client.get("/api/health").json()["menu_catalog"]["available"]
    assert client.get(path).json()["menus"] == []
    assert "menu_source" not in client.get(path).json()


@pytest.mark.parametrize("case", ["match", "match_floor", "disabled", "wrong_floor", "wrong_address", "ambiguous", "wrong_coordinates", "closed", "older", "no_date", "quota"])
def test_live_venue_menu_at_the_same_store(client, monkeypatch, case):
    import httpx

    from app.services import venue_menus

    address = "대전 대덕구 계족로489번길 84"
    saved = client.post("/api/places", json={
        "name": "레시피", "address": address + (" (1층)" if case == "match_floor" else ""), "category": "카페",
        "lat": 36.35558, "lng": 127.428109, "coord_accuracy": "exact",
    }).json()
    path = f"/api/places/{saved['id']}/venue-menu"
    assert client.get(path).json() == {"venue_menu": None}
    assert client.get("/api/places/missing/venue-menu").status_code == 404
    today = datetime.now(timezone(timedelta(hours=9)))
    seen_at = today - timedelta(days=91) if case == "older" else today
    candidate = {
        "id": "14918439", "name": "레시피제과",
        "address": {"road": "대전광역시 대덕구 계족로489번길 84 1층"},
        "possiblyClosed": case == "closed", "lastSeenAt": None if case == "no_date" else seen_at.isoformat(),
        "location": {"lat": 36.36058 if case == "wrong_coordinates" else 36.35558, "lng": 127.428109},
        "placeUrl": "https://heyyumi.ai/en/places/14918439",
        "menu": [
            {"name": "쌀소금빵", "price": "2,600원"},
            {"name": "초코테린느바게트", "price": 9800},
            {"name": "계절 메뉴", "price": "시가"},
            {"name": "옵션", "price": "1000~2000원"},
            {"name": "커피", "price": "5,000원"},
            {"name": "커피", "price": "6,000원"},
        ],
    }
    if case == "wrong_floor":
        candidate["address"]["road"] = address + " (2층)"
    if case == "wrong_address":
        candidate["address"]["road"] = address + "-1"
    candidates = [candidate]
    if case == "ambiguous":
        candidates.append({**candidate, "id": "578"})
    calls = []

    def search(url, *, params, headers, **_):
        calls.append(url)
        assert url == venue_menus.HEYYUMI_URL
        assert params == {"keyword": "레시피", "fields": "core,menu", "page_size": 20}
        assert headers == {"Authorization": "Bearer heyyumi-test"}
        return httpx.Response(429 if case == "quota" else 200, json={"success": True, "data": candidates})

    if case != "disabled":
        monkeypatch.setattr(venue_menus, "heyyumi_key", lambda: "heyyumi-test")
    monkeypatch.setattr(httpx, "get", search)
    response = client.get(path)
    assert response.headers["Cache-Control"] == "private, no-store"
    result = response.json()["venue_menu"]
    if case in {"match", "match_floor"}:
        assert result == {
            "menus": [{"name": "쌀소금빵", "price": 2600}, {"name": "초코테린느바게트", "price": 9800}],
            "menu_source": {"label": "헤이유미", "url": candidate["placeUrl"], "as_of": today.date().isoformat()},
        }
    else:
        assert result is None
    assert len(calls) == (0 if case == "disabled" else 1)
    assert client.get(f"/api/places/{saved['id']}").json()["menus"] == []


@pytest.mark.parametrize(("google_name", "address_suffix", "ambiguous", "has_photos", "reason"), [
    ("레시피 중리점", "", False, True, "matched"),
    ("레시피 중리", "", False, True, "matched"),
    ("레시피 대전", "", False, True, "no_match"),
    ("레시피 중리", "", True, True, "ambiguous_match"),
    ("레시피 중리점", "", False, False, "no_photos"),
    ("레시피 중리점", ", (중리동)", False, True, "matched"),
    ("레시피 중리점", " (101동)", False, True, "no_match"),
    ("레시피 중리점", " (2층)", False, True, "no_match"),
    ("레시피 중리점", "-1 (중리동)", False, True, "no_match"),
])
def test_venue_photo_requires_one_matching_store(client, monkeypatch, caplog, google_name, address_suffix, ambiguous, has_photos, reason):
    import httpx

    from app.services import venue_photos

    address = "대전 대덕구 계족로489번길 84"
    saved = client.post("/api/places", json={"name": "레시피 중리점", "address": address + address_suffix}).json()
    path = f"/api/places/{saved['id']}/venue-photo"
    assert client.get(path).json() == {"photo_path": None}
    assert client.get("/api/places/missing/venue-photo").status_code == 404

    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-server-key")
    monkeypatch.setenv("GOOGLE_PLACES_WIDGET_KEY", "test-browser-key")
    candidate = {
        "id": "ChIJ_test",
        "displayName": {"text": google_name},
        "formattedAddress": "대한민국 대전광역시 대덕구 계족로489번길 84 34393",
        "businessStatus": "OPERATIONAL",
        "photos": [{"name": "places/ChIJ_test/photos/example"}] if has_photos else [],
    }
    wrong_address = {**candidate, "id": "ChIJ_other", "formattedAddress": "대한민국 대전광역시 대덕구 계족로489번길 48"}

    def search(url, *, json, headers, **_):
        assert url == venue_photos.SEARCH_URL
        query_suffix = {", (중리동)": "", "-1 (중리동)": "-1"}.get(address_suffix, address_suffix)
        assert json["textQuery"] == "레시피 중리점 " + address + query_suffix
        assert headers["X-Goog-Api-Key"] == "test-server-key"
        results = [wrong_address, candidate]
        if ambiguous:
            results.append({**candidate, "id": "ChIJ_duplicate", "displayName": {"text": "레시피 중리점"}})
        return httpx.Response(200, json={"places": results})

    monkeypatch.setattr(httpx, "post", search)
    with caplog.at_level("INFO", logger="uvicorn.error.venue_photos"):
        photo_path = client.get(path).json()["photo_path"]
    assert bool(photo_path) is (reason == "matched")
    if reason == "matched":
        assert photo_path.startswith("/venue-photos/ChIJ_test_")
        gallery = client.get(photo_path)
        assert gallery.status_code == 200
        assert 'place="ChIJ_test"' in gallery.text
        assert '<gmp-place-details-compact orientation="vertical">' in gallery.text
        assert "<gmp-place-media>" in gallery.text
        assert "gmp-place-attribution" in gallery.text
        assert "test-browser-key" in gallery.text
        assert "test-server-key" not in gallery.text
        assert client.get(photo_path.replace("ChIJ_test", "ChIJ_other")).status_code == 404
        photo_token = photo_path.rsplit("/", 1)[1]
        expires = int(photo_token.rsplit("_", 2)[1])
        monkeypatch.setattr(venue_photos.time, "time", lambda: expires + 1)
        assert client.get(photo_path).status_code == 404
    else:
        assert f"venue_photo_lookup reason={reason} http=-" in caplog.messages
        assert address not in caplog.text
        assert "test-server-key" not in caplog.text
    assert client.get("/venue-photos/ChIJ_test").status_code == 404
    assert client.get("/venue-photos/invalid%3C").status_code == 404


@pytest.mark.parametrize(("scenario", "reason", "status_code"), [
    ("timeout", "provider_timeout", None),
    ("connection", "provider_connection_error", None),
    ("quota", "provider_http_error", 429),
    ("malformed", "invalid_response", None),
    ("malformed_places", "invalid_response", None),
    ("empty", "no_match", None),
])
def test_venue_photo_distinguishes_provider_failures(monkeypatch, scenario, reason, status_code):
    import httpx

    from app.services import venue_photos

    def search(*_, **__):
        if scenario == "timeout":
            raise httpx.ReadTimeout("timeout")
        if scenario == "connection":
            raise httpx.ConnectError("connection")
        if scenario == "quota":
            return httpx.Response(429)
        if scenario == "malformed":
            return httpx.Response(200, content=b"invalid")
        return httpx.Response(200, json={"places": False} if scenario == "malformed_places" else {})

    monkeypatch.setattr(venue_photos, "post_with_retry", search)
    result = venue_photos.lookup_photo("레시피 중리점", "대전 대덕구 계족로489번길 84", "test-server-key")
    assert (result.reason, result.place_id, result.status_code) == (reason, None, status_code)


@pytest.mark.parametrize(("google_name", "different_address", "expected"), [
    ("레시피 중리점", False, True),
    ("레시피제과", False, True),
    ("레시피제과", True, False),
    ("레시피음식점", False, False),
    ("다른레시피제과", False, False),
    ("베이커리", False, False),
])
def test_venue_photo_recovers_short_saved_name(monkeypatch, google_name, different_address, expected):
    import httpx

    from app.services import venue_photos

    address = "대전 대덕구 계족로489번길 84"
    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: httpx.Response(200, json={"places": [{
        "id": "ChIJ_test", "displayName": {"text": google_name},
        "formattedAddress": address + "-1" if different_address else address,
        "photos": [{"name": "photo"}],
    }]}))
    assert (venue_photos.photo_place_id("레시피", address, "test-server-key") == "ChIJ_test") is expected


@pytest.mark.parametrize(("suffix", "candidate_lat", "accuracy", "competing_floor", "expected"), [
    (" 검증프라자", 36.4001, "exact", False, True),
    (" 검증프라자 1층", 36.4001, "exact", False, True),
    (" (1층)", 36.4001, "exact", False, True),
    (" 검증프라자", 36.401, "exact", False, False),
    (" 검증프라자", 36.4001, "approx", False, False),
    (" 검증프라자", None, "exact", False, False),
    (" 검증프라자", 36.4001, "exact", True, False),
    (" 검증프라자 2층", 36.4001, "exact", False, False),
    (" 검증프라자 103호", 36.4001, "exact", False, False),
    (" (101동)", 36.4001, "exact", False, False),
    ("-1 검증프라자", 36.4001, "exact", False, False),
    ("0 검증프라자", 36.4001, "exact", False, False),
])
def test_venue_photo_uses_exact_coordinates_for_building_notes(client, monkeypatch, suffix, candidate_lat, accuracy,
                                                             competing_floor, expected):
    import httpx

    from app.services import venue_photos

    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-server-key")
    name = "검증 카페 한빛역점"
    address = "대전 유성구 북유성대로 303"
    saved = client.post("/api/places", json={"name": name, "address": address, "lat": 36.4000, "lng": 127.3500,
                                              "coord_accuracy": accuracy}).json()
    calls = []

    def search(url, *, json, headers, **_):
        calls.append(url)
        assert ("places.location" in headers["X-Goog-FieldMask"]) is (accuracy == "exact")
        assert ("locationBias" in json) is (accuracy == "exact")
        candidate = {"id": "ChIJ_same", "displayName": {"text": name},
                     "formattedAddress": f"대한민국 대전광역시 유성구 북유성대로 303{suffix}",
                     "location": {"latitude": candidate_lat, "longitude": 127.3500}, "photos": [{"name": "photo"}]}
        candidates = [candidate]
        if competing_floor:
            candidates.append({**candidate, "id": "ChIJ_upstairs", "formattedAddress": f"{address} 2층", "photos": []})
        return httpx.Response(200, json={"places": candidates})

    monkeypatch.setattr(httpx, "post", search)
    result = client.get(f"/api/places/{saved['id']}/venue-photo")
    assert result.status_code == 200
    assert bool(result.json()["photo_path"]) is expected
    assert calls == [venue_photos.SEARCH_URL]


@pytest.mark.parametrize("google_configured", [False, True])
def test_venue_photo_only_uses_google(client, monkeypatch, google_configured):
    import httpx

    from app.services import tour_api, venue_photos

    saved = client.post("/api/places", json={"name": "검증 카페", "address": "대전 대덕구 계족로489번길 84"}).json()
    monkeypatch.setattr(tour_api, "service_key", lambda: pytest.fail("매장 사진에서 관광공사를 호출했어요."))
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-google" if google_configured else "")
    monkeypatch.setenv("GOOGLE_PLACES_WIDGET_KEY", "test-browser-key")
    calls = []

    def search(url, **_):
        calls.append(url)
        return httpx.Response(429, json={})

    monkeypatch.setattr(httpx, "post", search)
    response = client.get(f"/api/places/{saved['id']}/venue-photo")
    assert response.json() == {"photo_path": None}
    assert calls == ([venue_photos.SEARCH_URL] if google_configured else [])

    old_link = venue_photos.photo_path("kto-3-obsolete")
    assert client.get(old_link).status_code == 404


def test_ios_extension_receipt_and_failure_push(client, monkeypatch):
    from app import auth, db
    from app.services import analysis_push, place_analysis_jobs

    user = db.upsert_user("guest", "extension-tester")
    login = auth.create_access_token(user["id"])["access_token"]
    base = "/api/place-analysis-jobs/ios-share"
    registered = client.post(f"{base}/registration", headers={"Authorization": f"Bearer {login}"},
                             json={"push_token": "ExpoPushToken[test-device]"})
    assert registered.status_code == 200
    headers = {"Authorization": f"Bearer {registered.json()['credential']}"}
    assert client.get("/api/place-analysis-jobs", headers=headers).status_code == 401
    payload = {"url": "https://www.instagram.com/p/unknown/?igsh=first", "text": "확인할 수 없는 게시물",
               "idempotency_key": "extension-1"}
    response = client.post(base, headers=headers, json=payload)
    assert response.status_code == 202
    job_id = response.json()["job_id"]
    assert client.post(base, headers=headers, json=payload).json()["job_id"] == job_id
    repeated = {**payload, "url": "https://www.instagram.com/p/unknown/?igsh=second", "idempotency_key": "extension-repeat"}
    repeated_response = client.post(base, headers=headers, json=repeated)
    assert repeated_response.status_code == 200
    assert repeated_response.json()["job_id"] == job_id
    assert not analysis_push.deliver_one()

    def unavailable(**_):
        raise ValueError("게시물 정보를 읽을 수 없어요.")

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", unavailable)
    assert place_analysis_jobs.run_one()
    pushes = []

    def send(_, *, json, **kwargs):
        pushes.append(json)
        return type("Accepted", (), {"status_code": 200})()

    monkeypatch.setattr(analysis_push, "post_with_retry", send)
    assert analysis_push.deliver_one()
    assert not analysis_push.deliver_one()
    assert [item["title"] for item in pushes] == ["장소를 저장하지 못했어요"]
    assert pushes[0]["data"]["url"] == f"pinmap://analysis/{job_id}"
    assert client.post(base, headers=headers, json={**repeated, "idempotency_key": "extension-done"}).json()["job_id"] == job_id
    assert not analysis_push.deliver_one()

    other_device = client.post(f"{base}/registration", headers={"Authorization": f"Bearer {login}"},
                               json={"push_token": "ExpoPushToken[second-device]"})
    other_headers = {"Authorization": f"Bearer {other_device.json()['credential']}"}
    assert client.post(base, headers=other_headers, json=repeated).json()["job_id"] == job_id
    assert analysis_push.deliver_one()
    assert pushes[-1]["to"] == "ExpoPushToken[second-device]"
    assert pushes[-1]["data"]["url"] == f"pinmap://analysis/{job_id}"
    assert not analysis_push.deliver_one()

    candidate_job = client.post(base, headers=headers, json={
        "url": "https://www.instagram.com/p/candidates/", "text": "후보가 여러 곳인 게시물", "idempotency_key": "extension-2",
    }).json()["job_id"]
    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", lambda **_: {
        "draft": {"name": "동명 카페", "category": "카페"},
        "candidates": [{"name": "동명 카페 2호점"}],
        "seek_text": True,
    })
    assert place_analysis_jobs.run_one()
    assert place_analysis_jobs.get(candidate_job, user["id"])["saved_place_id"] is None
    assert analysis_push.deliver_one()
    assert pushes[-1]["title"] == "장소 후보를 찾았어요"
    assert pushes[-1]["data"]["url"] == f"pinmap://analysis/{candidate_job}"


def test_saved_post_only_shows_cited_menus_and_cdn_photo(client, monkeypatch):
    from app.services import extractor

    photo = "https://scontent.cdninstagram.com/v/t51.2885-15/example.jpg"
    phrase = "메뉴: 라떼 6,500원 / 아메리카노"
    url = "https://www.instagram.com/p/EXAMPLE/"
    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: {
        "ok": True, "meta": {"og:description": f"성수동 어니언 성수\n{phrase}", "og:image": photo},
    })
    result = client.post("/api/places/extract", json={"url": url}).json()
    draft = result["draft"]
    assert draft["source_photo_url"] == photo
    assert draft["menus"] == [{"name": "라떼", "price": 6500}]
    saved = client.post("/api/places", json={**draft, "menus": [
        *draft["menus"], {"name": "아메리카노", "price": 5000},
    ]})
    assert saved.status_code in (200, 201)
    assert saved.json()["menus"] == draft["menus"]
    assert saved.json()["source_photo_url"] == photo
    assert client.get(f"/api/places/{saved.json()['id']}").json()["source_photo_url"] == photo

    legacy = client.post("/api/places", json={"name": "예전 게시물", "source_url": url}).json()
    monkeypatch.setattr(extractor, "refresh_public_post_photo", lambda *_: photo)
    refreshed = client.post(f"/api/places/{legacy['id']}/source-photo")
    assert refreshed.json() == {"source_photo_url": photo}
    assert client.get(f"/api/places/{legacy['id']}").json()["source_photo_url"] == photo


def test_wrong_platform_or_non_cdn_photo_is_not_saved(client):
    result = client.post("/api/places", json={
        "name": "예시 카페", "source_url": "https://www.instagram.com/p/EXAMPLE/",
        "source_photo_url": "https://cdninstagram.com.example.net/not-a-photo.jpg",
    })
    assert result.json()["source_photo_url"] is None


@pytest.mark.parametrize(("url", "resolved", "platform"), [
    ("https://vm.tiktok.com/ZShare/", "https://www.tiktok.com/@reviewer/video/12345?utm_source=share", "tiktok"),
    ("https://vt.tiktok.com/ZPhoto/", "https://www.tiktok.com/@reviewer/photo/54321", "tiktok"),
    ("https://fb.watch/beet/", "https://www.facebook.com/reviewer/posts/123", "facebook"),
    ("https://www.threads.com/@reviewer/post/123", None, "threads"),
    ("https://twitter.com/reviewer/status/123", None, "x"),
])
def test_public_social_share_reads_place_from_description(client, monkeypatch, url, resolved, platform):
    from app.services import extractor

    reply = {"ok": True, "final_url": resolved or url, "meta": {"og:title": "작성자", "og:description": SAMPLE_CAPTION}}
    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: reply)
    response = client.post("/api/places/extract", json={"url": url})
    assert response.status_code == 200
    result = response.json()
    assert result["source_platform"] == platform
    assert result["draft"]["name"] == "어니언 성수"
    assert result["saved"] is None
    if platform == "tiktok":
        assert result["draft"]["source_url"] == resolved.split("?")[0]


@pytest.mark.parametrize("title", ["YouTube", "서울", "Seongsu", "주소", "TikTok", "contact - contact"])
def test_share_does_not_offer_generic_title_as_a_place(client, monkeypatch, title):
    from app.services import extractor

    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: {"ok": True, "meta": {"og:title": title}})
    response = client.post("/api/places/extract", json={"url": "https://www.youtube.com/watch?v=beet1234567"})
    assert response.status_code == 200
    assert response.json()["draft"]["name"] == "이름 미확인"
    assert response.json()["seek_text"] is True


def test_tiktok_profile_description_is_not_saved_as_a_post(client, monkeypatch):
    from app.services import extractor

    profile = "https://www.tiktok.com/@reviewer"
    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: {
        "ok": True, "final_url": profile, "meta": {"og:description": SAMPLE_CAPTION},
    })
    result = client.post("/api/places/extract", json={"url": profile}).json()
    assert result["draft"]["name"] == "이름 미확인"
    assert result["seek_text"] is True


def test_google_maps_preview_does_not_use_viewport_as_exact_pin(client, monkeypatch):
    from app.services import extractor

    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: {"ok": False})
    url = "https://www.google.com/maps/place/Beet+Cafe/@37.5,127.0,17z"
    result = client.post("/api/places/extract", json={"url": url}).json()
    assert result["source_platform"] == "google_map"
    assert result["draft"]["name"] == "Beet Cafe"
    assert result["draft"]["coord_accuracy"] != "exact"


def test_video_timestamps_do_not_hide_distinct_place_markers(client, monkeypatch):
    from app.services import extractor

    text = "#Seúl #CoreaDelSur\n00:57 📍성수동 모퉁이 카페\n02:31 📍성수동 차분 카페"
    monkeypatch.setattr(extractor, "fetch_page_meta", lambda _: {"ok": True, "meta": {"og:description": text}})
    result = client.post("/api/places/extract", json={"url": "https://www.youtube.com/watch?v=beet1234567"}).json()
    assert result["draft"]["name"] == "모퉁이 카페"
    assert [candidate["name"] for candidate in result["candidates"]] == ["차분 카페"]


def test_distinct_mentioned_addresses_require_review(client):
    text = "상호: 모퉁이 카페\n주소: 서울 성동구 연무장길 10\n주소: 서울 성동구 연무장길 45"
    result = client.post("/api/places/extract", json={"text": text}).json()
    assert result["signals"]["multiple_addresses"] is True
    assert "address" in result["needs_review"]


def test_shared_link_auto_saves_only_a_confirmed_place(client, login, bearer, monkeypatch):
    from app.services import place_analysis_jobs

    headers = bearer(login()["access_token"])
    draft = {
        "name": "테스트 카페", "address": "서울 성동구 연무장길 10", "category": "카페",
        "lat": 37.54, "lng": 127.05, "coord_accuracy": "exact", "provider_place_id": "naver:1234",
    }

    def extract(*, url, text, **options):
        current = {**draft, "source_url": url}
        if url.endswith("missing"):
            current.update(lat=None, lng=None, coord_accuracy=None, address=None)
        if url.endswith("namesakes"):
            current["name"] = "동명 카페"
        if url.endswith("other-branch"):
            current.update(address="서울 마포구 독막로 20", lat=37.55, lng=126.92, provider_place_id="naver:5678")
        candidates = [{"name": "두 번째 카페"}] if url.endswith("ambiguous") else []
        return {
            "draft": current,
            "signals": {
                "auto_save_match": not url.endswith(("conflict", "namesakes")),
                "multiple_addresses": url.endswith("multiple-addresses"),
            },
            "candidates": candidates,
            "seek_text": False,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)
    monkeypatch.setattr(place_analysis_jobs.ai_extractor, "match_place", lambda name, _, **__: {
        "road_address": "서울 성동구 연무장길 1", "verified_for_auto_save": True, "ambiguous": name == "동명 카페",
    })

    def analyze(key, **options):
        created = client.post("/api/place-analysis-jobs", headers=headers, json={
            "url": f"https://example.com/{key}", "idempotency_key": key, **options,
        }).json()["job"]
        assert place_analysis_jobs._run_job(created["id"])
        return client.get(f"/api/place-analysis-jobs/{created['id']}", headers=headers).json()["job"]

    new = analyze("first")
    assert new["result"]["auto_save"] == "created"
    assert new["saved_place_id"] == new["result"]["saved"]["id"]
    assert "owner_id" not in new["result"]["saved"]
    duplicate = analyze("second")
    assert duplicate["result"]["auto_save"] == "existing"
    assert duplicate["saved_place_id"] == new["saved_place_id"]
    other_branch = analyze("other-branch")
    assert other_branch["result"]["auto_save"] == "created"
    assert other_branch["saved_place_id"] != new["saved_place_id"]
    assert analyze("ambiguous")["saved_place_id"] is None
    multiple_addresses = analyze("multiple-addresses")
    assert multiple_addresses["saved_place_id"] is None
    assert multiple_addresses["result"]["seek_text"] is True
    missing = analyze("missing")
    assert missing["saved_place_id"] is None
    assert missing["result"]["seek_text"] is True
    conflict = analyze("conflict")
    assert conflict["saved_place_id"] is None
    assert conflict["result"]["seek_text"] is True
    assert conflict["result"]["signals"]["location_review_reason"] == "address_conflict"
    namesakes = analyze("namesakes")
    assert namesakes["saved_place_id"] is None
    assert namesakes["result"]["seek_text"] is True
    assert namesakes["result"]["signals"]["location_review_reason"] == "multiple_matches"
    assert client.get("/api/places", headers=headers).json()["total"] == 2
    manual = analyze("manual-review", manual_save=True)
    assert manual["saved_place_id"] is None
    assert manual["result"]["draft"]["coord_accuracy"] == "exact"
    assert "auto_save" not in manual["result"]
    assert client.get("/api/places", headers=headers).json()["total"] == 2


def test_place_extract_ignores_promotional_lines(client):
    caption = SAMPLE_CAPTION + "\n이벤트 참여 방법은 프로필의 안내에서 꼭 확인해 주세요\n유료 광고를 포함하고 있습니다"
    response = client.post("/api/places/extract", json={"text": caption})
    assert response.status_code == 200
    draft = response.json()["draft"]
    assert draft["name"] == "어니언 성수"
    assert "이벤트 참여" not in draft["summary"]
    assert "유료 광고" not in draft["summary"]


def test_share_extract_keeps_lot_number_and_two_marked_places(client):
    caption = "📍성수동 모퉁이 카페\n📍성수동 차분 카페\n주소: 서울 성동구 성수동2가 95"
    response = client.post("/api/places/extract", json={"text": caption})
    assert response.status_code == 200
    result = response.json()
    assert result["draft"]["address"] == "서울 성동구 성수동2가 95"
    assert any(candidate["name"] == "차분 카페" for candidate in result["candidates"])


def test_analysis_job_records_malformed_url_without_server_error(client):
    from app.services import place_analysis_jobs

    response = client.post("/api/place-analysis-jobs", json={
        "url": "https://[broken-host]/post", "idempotency_key": "malformed-url",
    })
    assert response.status_code == 202
    job_id = response.json()["job"]["id"]
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}").json()["job"]
    assert job["status"] == "failed" or job["result"]["seek_text"] is True
    assert job["saved_place_id"] is None


def test_analysis_retry_reuses_an_existing_caption_job(client):
    url = "https://example.com/retry"
    first, second = [client.post("/api/place-analysis-jobs", json={
        "url": url, "text": caption, "idempotency_key": caption,
    }).json()["job"] for caption in ("old caption", "new caption")]
    client.post(f"/api/place-analysis-jobs/{first['id']}/cancel")
    response = client.post(f"/api/place-analysis-jobs/{first['id']}/retry", json={"text": second["text"]})
    assert response.status_code == 200
    assert response.json()["job"]["id"] == second["id"]
    assert client.get(f"/api/place-analysis-jobs/{first['id']}").json()["job"]["status"] == "canceled"


def test_public_auth_config_only_returns_public_oauth_identifiers(client, monkeypatch):
    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    monkeypatch.setenv("PINMAP_PUBLIC_KAKAO_CLIENT_ID", "kakao-public")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "kakao-server-key")
    monkeypatch.setenv("NAVER_CLIENT_ID", "naver-public")
    monkeypatch.setenv("NAVER_CLIENT_SECRET", "naver-secret")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "google-public")
    response = client.get("/api/auth/config")
    assert response.status_code == 200
    assert response.json()["client_ids"] == {"kakao": "kakao-public", "naver": "naver-public", "google": "google-public"}
    assert "secret" not in response.text
    assert "kakao-server-key" not in response.text


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["version"] == "0.1.0"
    assert body["places"] >= 4  # 샘플 시드


def test_seed_data_is_marked_as_sample(client):
    items = client.get("/api/places").json()["items"]
    assert len(items) >= 4
    assert all(item["is_sample"] for item in items)
    names = {item["name"] for item in items}
    assert "어니언 성수" in names


def test_create_get_patch_delete(client):
    created = client.post(
        "/api/places",
        json={
            "name": "테스트 카페",
            "region": "성수동",
            "category": "카페",
            "menus": [{"name": "라떼", "price": 6000}],
            # 자유 태그: 사전에 없는 말도 저장하고, 12자를 넘는 값만 버린다.
            "tags": ["데이트", "웨이팅주의", "브런치", "#해시태그", "이 태그는 열두 자를 넘는 문장입니다"],
        },
    )
    assert created.status_code == 201
    place = created.json()
    assert place["id"].startswith("pl_")
    assert place["tags"] == ["데이트", "웨이팅주의", "브런치", "해시태그"]  # 사전 밖 태그도 살린다
    assert place["lat"] is not None and place["coord_accuracy"] == "approx"  # 오프라인 사전 좌표
    assert place["has_coords"] is True

    fetched = client.get(f"/api/places/{place['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "테스트 카페"

    patched = client.patch(
        f"/api/places/{place['id']}",
        json={"rating": 5, "status": "visited", "note": "커피 맛있음"},
    )
    assert patched.status_code == 200
    assert patched.json()["rating"] == 5
    assert patched.json()["status"] == "visited"
    assert patched.json()["visited"] is True
    assert patched.json()["visited_at"].endswith("+09:00")

    deleted = client.delete(f"/api/places/{place['id']}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": place["id"]}
    assert client.get(f"/api/places/{place['id']}").status_code == 404


def test_unknown_place_returns_404_shape(client):
    resp = client.get("/api/places/pl_nope")
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "not_found"


def test_empty_patch_is_400(client):
    place_id = client.get("/api/places").json()["items"][0]["id"]
    resp = client.patch(f"/api/places/{place_id}", json={})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "empty_body"


def test_create_requires_name(client):
    resp = client.post("/api/places", json={"name": ""})
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_request"


def test_invalid_status_value(client):
    place_id = client.get("/api/places").json()["items"][0]["id"]
    resp = client.patch(f"/api/places/{place_id}", json={"status": "maybe"})
    assert resp.status_code == 422


def test_nearby_events_keeps_official_link_when_provider_is_not_configured(client):
    result = client.post("/api/discover/nearby-events", json={"lat": 37.54, "lng": 127.05}).json()
    assert result["status"] == "unconfigured"
    assert result["items"] == []
    assert result["source_url"].startswith("https://korean.visitkorea.or.kr/")
    assert client.post("/api/discover/nearby-events", json={"lat": 91, "lng": 127}).status_code == 422


def test_discovery_shows_dated_nearby_events_and_excludes_expired_events(monkeypatch):
    import httpx

    from app.services import nearby_events, tour_api

    today = datetime.now(timezone(timedelta(hours=9))).date()
    day = today.strftime("%Y%m%d")
    yesterday = (today - timedelta(days=1)).strftime("%Y%m%d")
    base = {"mapy": "37.54", "mapx": "127.05", "addr1": "서울 성동구", "eventstartdate": yesterday, "eventenddate": day}

    def response(url, **_):
        assert url.endswith("/locationBasedList2")
        rows = [
            {**base, "contentid": "11", "title": "진행 중 전시", "firstimage2": "http://tong.visitkorea.or.kr/example.jpg"},
            {**base, "contentid": "12", "title": "지난 행사", "eventenddate": yesterday},
            {**base, "contentid": "13", "title": "먼 행사", "mapy": "36"},
            {**base, "contentid": "14", "title": "취소 행사", "progresstype": "취소"},
        ]
        return httpx.Response(200, request=httpx.Request("GET", url), json={
            "response": {"header": {"resultCode": "0000"}, "body": {"items": {"item": rows}}},
        })

    monkeypatch.setattr(tour_api, "get_with_retry", response)
    result = nearby_events.discover(37.54, 127.05, "test")
    assert [(item["id"], item["end_date"]) for item in result["items"]] == [("11", today.isoformat())]
    assert result["items"][0]["image_url"] == "https://tong.visitkorea.or.kr/example.jpg"


def test_filters(client):
    client.post("/api/places", json={
        "name": "필터 카페", "region": "익선동", "category": "카페", "tags": ["혼밥", "가성비"],
        "note": "작업하기 조용함", "menus": [{"name": "흑임자 라테", "price": 6500}],
    })
    tagged = client.get("/api/places", params={"tag": "혼밥"}).json()
    assert tagged["total"] >= 1
    assert all("혼밥" in item["tags"] for item in tagged["items"])

    visited = client.get("/api/places", params={"status": "visited"}).json()
    assert all(item["status"] == "visited" for item in visited["items"])

    searched = client.get("/api/places", params={"q": "필터"}).json()
    assert searched["total"] == 1
    assert searched["items"][0]["name"] == "필터 카페"
    for query in ("라테 익선동", "혼밥 조용함", "필터 흑임자 익선동"):
        assert [item["name"] for item in client.get("/api/places", params={"q": query}).json()["items"]] == ["필터 카페"]
    assert client.get("/api/places", params={"q": "필터 %"}).json()["total"] == 0

    all_places = client.get("/api/places", params={"tag": "전체"}).json()
    assert all_places["total"] == client.get("/api/places").json()["total"]


def test_extract_from_caption(client):
    resp = client.post("/api/places/extract", json={"text": SAMPLE_CAPTION})
    assert resp.status_code == 200
    body = resp.json()
    draft = body["draft"]
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert "데이트" in draft["tags"]
    assert 0.5 < body["confidence"] <= 1.0
    assert body["seek_text"] is False
    assert body["saved"] is None


def test_extract_and_save(client):
    before = client.get("/api/places").json()["total"]
    resp = client.post("/api/places/extract", json={"text": SAMPLE_CAPTION, "save": True})
    body = resp.json()
    assert body["saved"]["name"] == "어니언 성수"
    after = client.get("/api/places").json()["total"]
    assert after == before + 1


def test_extract_empty_input_is_400(client):
    resp = client.post("/api/places/extract", json={})
    assert resp.status_code == 422 or resp.status_code == 400
    assert resp.json()["error"]["code"] in {"empty_input", "invalid_request"}

    resp2 = client.post("/api/places/extract", json={"url": "   ", "text": ""})
    assert resp2.status_code in (400, 422)


def test_extract_instagram_url_without_meta_seeks_text(client, monkeypatch):
    """인스타 로그인 벽 상황을 흉내: 캡션 붙여넣기를 요청해야 한다."""
    from app.services import extractor

    def fake_fetcher(url: str):
        return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": "<html>login</html>"}

    monkeypatch.setattr(extractor, "fetch_page_meta", fake_fetcher)
    resp = client.post("/api/places/extract", json={"url": "https://www.instagram.com/p/Cabc123/"})
    body = resp.json()
    assert resp.status_code == 200
    assert body["seek_text"] is True
    assert body["signals"]["fetched_source"] == "instagram_blocked"
    assert any("캡션" in warning for warning in body["warnings"])


def test_recommendations(client):
    resp = client.get("/api/recommendations", params={"mood": "sweet", "limit": 2})
    assert resp.status_code == 200
    body = resp.json()
    assert body["mood"] == "sweet"
    assert body["mood_label"]
    assert 1 <= len(body["items"]) <= 2
    for item in body["items"]:
        assert 0 <= item["score"] <= 1
        assert item["place"]["id"]
        assert item["reason"]


def test_meta(client):
    body = client.get("/api/meta").json()
    assert "혼밥" in body["tags"]
    assert "카페" in body["categories"]
    assert {"key": "rainy", "label": "비 오는 날"} in body["moods"]
    assert body["stats"]["total"] >= 4


def test_share_route_serves_app(client):
    resp = client.get("/share", params={"url": "https://www.instagram.com/p/Cabc123/"})
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]


@pytest.mark.parametrize("sort", ["recent", "name", "near"])
def test_place_list_pagination_preserves_filters_and_owner(client, login, bearer, sort):
    from app import db

    account = login(sub="page-owner")
    headers = bearer(account["access_token"])
    for name in ("한남동 코스 A", "한남동 코스 B", "한남동 코스 C"):
        db.create_place({"name": name, "lat": 37.535, "lng": 127.001}, owner_id=account["user"]["id"])
    other = login(sub="other-owner")["user"]["id"]
    db.create_place({"name": "한남동 코스 D", "lat": 37.535, "lng": 127.001}, owner_id=other)
    db.create_place({"name": "성수동 카페"}, owner_id=account["user"]["id"])
    params = {"q": "한남동 코스", "sort": sort, "lat": 37.535, "lng": 127.001}

    unpaged = client.get("/api/places", params=params, headers=headers).json()
    assert "next_offset" not in unpaged
    assert unpaged["total"] == 3

    first = client.get("/api/places", params={**params, "limit": 2, "offset": 0}, headers=headers).json()
    assert first["total"] == 2
    assert first["next_offset"] == 2
    second = client.get("/api/places", params={**params, "limit": 2, "offset": first["next_offset"]}, headers=headers).json()
    assert second["next_offset"] is None
    assert [place["id"] for place in first["items"] + second["items"]] == [place["id"] for place in unpaged["items"]]
    assert all(place["name"] != "한남동 코스 D" for place in second["items"])


def test_place_list_pages_past_two_hundred_for_the_map(client, login, bearer):
    """지도(#2): 200곳 상한 없이 offset 으로 이어 받는다(앱이 지도 핀을 끝까지 모은다)."""
    from app import db

    account = login(sub="map-pages")
    headers = bearer(account["access_token"])
    owner = account["user"]["id"]
    with db.get_conn() as conn:
        for index in range(235):
            db._insert(  # 테스트 픽스처를 빠르게: HTTP 대신 DB 직접 삽입(같은 삽입 경로).
                conn,
                {"name": f"지도 핀 {index:03d}", "lat": 37.5, "lng": 127.0, "owner_id": owner},
                commit=False,
            )
        conn.commit()

    seen: list[str] = []
    offset = 0
    pages = 0
    while offset is not None:
        body = client.get("/api/places", params={"limit": 200, "offset": offset}, headers=headers).json()
        assert len(body["items"]) <= 200
        seen.extend(place["id"] for place in body["items"])
        offset = body["next_offset"]
        pages += 1
        assert pages <= 5

    assert pages == 2
    assert len(seen) == len(set(seen)) == 235


# --------------------------------------------------------------------------- #
# 장소 후보 검색 (/api/places/search)
# --------------------------------------------------------------------------- #
def test_places_search_offline_returns_candidates(client):
    resp = client.get("/api/places/search", params={"q": "성수동 어니언 성수"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["provider"] == "offline"
    assert body["cached"] is False
    assert body["items"]
    top = body["items"][0]
    assert top["name"] == "성수동"
    assert top["precision"] == "approx"
    assert top["lat"] is not None and top["lng"] is not None
    assert body["providers"]["online"] is False
    assert body["providers"]["setting"] == "offline"


def test_places_search_empty_query_is_400(client):
    resp = client.get("/api/places/search", params={"q": "   "})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "empty_query"


def test_places_search_rate_limit(client, monkeypatch):
    from app.main import reset_rate_limits

    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "2")
    reset_rate_limits()

    assert client.get("/api/places/search", params={"q": "성수동"}).status_code == 200
    assert client.get("/api/places/search", params={"q": "성수동"}).status_code == 200
    blocked = client.get("/api/places/search", params={"q": "성수동"})
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) >= 1


def test_places_search_uses_kakao_when_configured(client, monkeypatch):
    from app.services import geocode

    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")

    def fake_http(url, *, params, headers, timeout=3.0):
        return {
            "documents": [
                {
                    "place_name": "어니언 성수",
                    "x": "127.0569967",
                    "y": "37.5444712",
                    "address_name": "서울 성동구 성수동2가 272-1",
                    "road_address_name": "서울 성동구 아차산로9길 8",
                    "phone": "02-1234-5678",
                    "place_url": "http://place.map.kakao.com/1234567",
                    "category_name": "음식점 > 카페",
                }
            ]
        }

    monkeypatch.setattr(geocode, "_http_get_json", fake_http)
    body = client.get("/api/places/search", params={"q": "성수동 어니언 성수"}).json()
    assert body["provider"] == "kakao"
    assert body["items"][0]["road_address"] == "서울 성동구 아차산로9길 8"
    assert body["items"][0]["precision"] == "exact"
    assert body["providers"]["configured"]["kakao"] is True


def test_places_search_with_map_center_returns_distance(client, monkeypatch):
    """`lat`·`lng`(내 위치·지도 중심)를 주면 이름 순서는 그대로 두고 거리만 채운다."""
    from app.services import geocode

    monkeypatch.setenv("GEOCODE_PROVIDER", "kakao")
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-kakao-key")

    def fake_http(url, *, params, headers, timeout=3.0):
        return {
            "documents": [
                {
                    "place_name": "어니언 성수",
                    "x": "127.0569967",
                    "y": "37.5444712",
                    "address_name": "서울 성동구 성수동2가 272-1",
                    "road_address_name": "서울 성동구 아차산로9길 8",
                    "category_name": "음식점 > 카페",
                }
            ]
        }

    monkeypatch.setattr(geocode, "_http_get_json", fake_http)
    body = client.get(
        "/api/places/search",
        params={"q": "성수동 어니언 성수", "lat": 37.5444, "lng": 127.0569},
    ).json()

    top = body["items"][0]
    assert top["name"] == "어니언 성수"
    assert isinstance(top["distance"], int) and top["distance"] < 50
    # 요청 좌표는 되돌려주지 않는다(거리만).
    assert "origin" not in body


def test_places_search_without_one_of_lat_lng_skips_distance(client):
    body = client.get("/api/places/search", params={"q": "성수동", "lat": 37.5444}).json()

    assert body["items"]
    assert body["items"][0].get("distance") is None


def test_places_search_item_has_category_group_and_region(client):
    body = client.get("/api/places/search", params={"q": "성수동"}).json()
    top = body["items"][0]
    assert top["category_group"] == "기타"
    assert top["region"] == "성수동"
    assert top["kakao_place_url"] is None


def test_place_saved_from_search_keeps_exact_coordinates(client, monkeypatch):
    """직접 검색으로 고른 좌표는 다시 지오코딩하지 않고 그대로 저장한다."""
    from app.services import geocode

    def _boom(*_args, **_kwargs):
        raise AssertionError("좌표가 있으면 지오코딩을 부르면 안 된다")

    monkeypatch.setattr(geocode, "geocode", _boom)

    created = client.post(
        "/api/places",
        json={
            "name": "성심당 본점",
            "region": None,
            "address": "대전 중구 대종로480번길 15",
            "category": "맛집",
            "lat": 36.3270541,
            "lng": 127.4211523,
            "coord_accuracy": "exact",
            "source_url": "http://place.map.kakao.com/1234567",
            "source_platform": "kakao_map",
        },
    )
    assert created.status_code == 201
    place = created.json()
    assert place["lat"] == pytest.approx(36.3270541)
    assert place["lng"] == pytest.approx(127.4211523)
    assert place["coord_accuracy"] == "exact"
    assert place["has_coords"] is True
    assert place["source_platform"] == "kakao_map"


def test_station_is_saved_and_returned(client):
    created = client.post("/api/places", json={"name": "역 테스트", "station": "2호선 성수역 3번 출구"})
    assert created.status_code == 201
    assert created.json()["station"] == "2호선 성수역 3번 출구"


def test_meta_includes_geocode_status(client):
    body = client.get("/api/meta").json()
    assert body["geocode"]["setting"] == "offline"
    assert body["geocode"]["online"] is False

