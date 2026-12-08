"""구글 매장 사진: 테스트 계정 전용 채우기 · 분리 집계 상한 · 오류 쿨다운 · 출처 링크 구분.

사진은 있어도 없어도 되는 부가 기능이다. 그래서 여기서 확인하는 것은 두 가지다.
1. 구글 호출이 정해진 계정·정해진 횟수 안에서만 나가는가(비용·쿼터 보호).
2. 호출이 막히거나 실패해도 지도 조회·장소 저장은 그대로 되는가.
그리고 출처에서 작성자 프로필 주소와 사진 링크를 섞지 않는지도 함께 본다.
"""

from __future__ import annotations

import httpx
import pytest

from app import db
from app.services import places_budget, venue_photos

ADDRESS = "대전 대덕구 계족로489번길 84"
NAME = "레시피제과"
PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
    b"\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _google_env(monkeypatch, *, allow: bool = True) -> None:
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.delenv("GOOGLE_PLACES_SERVER_KEY", raising=False)
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    if allow:
        monkeypatch.setenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", "1")


def _post(client, *, name: str = NAME, address: str = ADDRESS, headers=None, duplicate: bool = False):
    params = {"skip_geocode": "true"}
    if duplicate:
        params["allow_duplicate"] = "true"
    response = client.post(
        "/api/places",
        params=params,
        json={"name": name, "address": address, "category": "카페"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _search_calls(monkeypatch, *, status: int = 200, photos: list[dict] | None = None):
    """검색 대역. 호출마다 `places` 한 건(상호·주소 일치)을 준다."""
    calls: list[str] = []
    photo_list = photos if photos is not None else [{"name": "places/ChIJ_budget/photos/one"}]

    def search(url, *, json, headers, **_):
        calls.append(url)
        if status != 200:
            return httpx.Response(status, json={})
        return httpx.Response(200, json={"places": [{
            "id": "ChIJ_budget",
            "displayName": {"text": NAME},
            "formattedAddress": f"대한민국 {ADDRESS} 34393",
            "businessStatus": "OPERATIONAL",
            "photos": photo_list,
        }]})

    monkeypatch.setattr(httpx, "post", search)
    return calls


def _details_and_media(monkeypatch, *, media_status: int = 200):
    """상세(출처)와 사진 다운로드 대역. 부른 쪽을 기록한다."""
    calls: list[str] = []

    def get(url, *, headers=None, params=None, **_):
        if url == venue_photos.DETAILS_URL.format(place_id="ChIJ_budget"):
            calls.append("details")
            return httpx.Response(200, json={"photos": [{
                "name": "places/ChIJ_budget/photos/one",
                "authorAttributions": [{
                    "displayName": "사진 올린 사람",
                    "uri": "https://maps.google.com/contrib/review/1",
                    "photoUri": "https://lh3.googleusercontent.com/avatar.jpg",
                }],
                "googleMapsUri": "https://maps.google.com/?cid=123",
            }]})
        if url.startswith("https://places.googleapis.com/v1/places/ChIJ_budget/photos/one/media"):
            calls.append("media")
            if media_status != 200:
                return httpx.Response(media_status, json={})
            return httpx.Response(200, content=PNG, headers={"content-type": "image/png"})
        raise AssertionError(f"예상하지 않은 구글 호출: {url}")

    monkeypatch.setattr(httpx, "get", get)
    return calls


# --------------------------------------------------------------------------- #
# 1. 테스트 계정 전용 자동 채우기
# --------------------------------------------------------------------------- #
def test_auto_fill_runs_only_for_allowed_test_accounts(client, login, bearer, monkeypatch):
    _google_env(monkeypatch, allow=False)
    calls = _search_calls(monkeypatch)
    session = login()
    headers = bearer(session["access_token"])

    # 허용 목록이 비어 있으면 저장·목록·상세 어느 쪽도 구글을 부르지 않는다.
    saved = _post(client, headers=headers)
    client.get("/api/places", headers=headers)
    detail = client.get(f"/api/places/{saved['id']}/venue-photo", headers=headers)
    assert calls == []
    assert detail.json() == {"photo_path": None, "attribution": None}
    assert db.get_place(saved["id"], owner_id=session["user"]["id"])["venue_photo_place_id"] is None

    # 허용한 계정은 같은 저장 경로에서 한 번 확인하고, 확인한 지점 id를 남긴다.
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_OWNERS", session["user"]["id"])
    second = _post(client, headers=headers, duplicate=True)
    assert len(calls) == 1
    assert db.get_place(second["id"], owner_id=session["user"]["id"])["venue_photo_place_id"] == "ChIJ_budget"


def test_allowed_owner_list_ignores_blank_entries(monkeypatch):
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_OWNERS", " , usr_a ,, usr_b ")
    assert venue_photos.allowed_owners() == {"usr_a", "usr_b"}
    assert venue_photos.lookup_allowed("usr_a") is True
    assert venue_photos.lookup_allowed("usr_c") is False
    assert venue_photos.lookup_allowed(None) is False


# --------------------------------------------------------------------------- #
# 2. 검색·사진 다운로드 분리 집계와 하루 상한
# --------------------------------------------------------------------------- #
def test_search_and_media_are_counted_separately_with_their_own_caps(client, monkeypatch):
    _google_env(monkeypatch)
    monkeypatch.setenv("PINMAP_PLACES_SEARCH_DAILY_CAP", "1")
    monkeypatch.setenv("PINMAP_PLACES_MEDIA_DAILY_CAP", "1")
    searches = _search_calls(monkeypatch)
    media = _details_and_media(monkeypatch)

    first = _post(client)
    assert len(searches) == 1
    # 검색 상한을 다 써도 두 번째 장소 저장은 그대로 성공하고, 구글만 안 부른다.
    second = _post(client, name=f"{NAME} 둘", address=f"{ADDRESS} 2")
    assert len(searches) == 1
    assert db.get_place(second["id"])["venue_photo_place_id"] is None

    # 사진 다운로드는 따로 센다 — 검색 상한과 무관하게 한 번은 받는다.
    path = client.get(f"/api/places/{first['id']}/venue-photo").json()["photo_path"]
    assert path and client.get(f"{path}/image?w=300").status_code == 200
    # 같은 폭은 메모리 캐시에서 주므로 다운로드 횟수가 늘지 않는다.
    assert client.get(f"{path}/image?w=300").status_code == 200
    assert media.count("media") == 1
    # 다른 폭은 새 다운로드지만 사진 상한(1)에 걸려 404 — 앱은 사진 자리만 비운다.
    assert client.get(f"{path}/image?w=600").status_code == 404
    assert media.count("media") == 1
    # 그래도 지도·저장은 그대로다.
    assert client.get("/api/places").status_code == 200
    assert places_budget.used(places_budget.BUCKET_SEARCH) == 1
    assert places_budget.used(places_budget.BUCKET_MEDIA) == 1


def test_daily_cap_is_separate_per_bucket(monkeypatch):
    places_budget.reset()
    monkeypatch.setenv("PINMAP_PLACES_SEARCH_DAILY_CAP", "2")
    monkeypatch.setenv("PINMAP_PLACES_MEDIA_DAILY_CAP", "1")
    monkeypatch.delenv("PINMAP_PLACES_DETAILS_DAILY_CAP", raising=False)

    assert places_budget.consume(places_budget.BUCKET_SEARCH) is None
    assert places_budget.consume(places_budget.BUCKET_SEARCH) is None
    assert places_budget.consume(places_budget.BUCKET_SEARCH) == "daily_cap"
    # 검색이 막혀도 사진 다운로드·상세는 따로 남아 있다.
    assert places_budget.consume(places_budget.BUCKET_MEDIA) is None
    assert places_budget.consume(places_budget.BUCKET_MEDIA) == "daily_cap"
    assert places_budget.consume(places_budget.BUCKET_DETAILS) is None


def test_zero_cap_closes_that_bucket(monkeypatch):
    places_budget.reset()
    monkeypatch.setenv("PINMAP_PLACES_MEDIA_DAILY_CAP", "0")
    assert places_budget.consume(places_budget.BUCKET_MEDIA) == "daily_cap"
    assert places_budget.used(places_budget.BUCKET_MEDIA) == 0


def test_day_rollover_clears_counts_only(monkeypatch):
    places_budget.reset()
    monkeypatch.setenv("PINMAP_PLACES_SEARCH_DAILY_CAP", "1")
    monkeypatch.setattr(places_budget, "_WALL_CLOCK", lambda: 1_800_000_000.0)  # 2027-01-15 UTC
    assert places_budget.consume(places_budget.BUCKET_SEARCH) is None
    assert places_budget.consume(places_budget.BUCKET_SEARCH) == "daily_cap"
    # 다음 UTC 날짜에는 다시 한 번 부를 수 있다.
    monkeypatch.setattr(places_budget, "_WALL_CLOCK", lambda: 1_800_000_000.0 + 86_400)
    assert places_budget.consume(places_budget.BUCKET_SEARCH) is None


# --------------------------------------------------------------------------- #
# 3. 일시 오류 뒤 쿨다운 — 새로고침해도 바로 다시 부르지 않는다
# --------------------------------------------------------------------------- #
def test_transient_error_cooldown_blocks_refresh_retries(client, monkeypatch):
    _google_env(monkeypatch)
    monkeypatch.setenv("PINMAP_PLACES_COOLDOWN_SECONDS", "60")
    searches = _search_calls(monkeypatch, status=429)

    saved = _post(client)
    assert len(searches) == 1
    assert saved["venue_photo_path"] is None

    # 사진이 없는 상태로 새로고침·상세 연기를 되풀이해도 쿨다운 동안은 구글을 부르지 않는다.
    for index in range(3):
        assert client.get("/api/places").status_code == 200
        assert client.get(f"/api/places/{saved['id']}/venue-photo").json()["photo_path"] is None
        _post(client, name=f"{NAME} {index}", address=f"{ADDRESS} {index}번지")
    assert len(searches) == 1
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) > 0

    # 쿨다운이 지나면 다시 한 번 시도한다(그때도 429면 다시 닫힌다).
    monkeypatch.setattr(places_budget, "_MONO_CLOCK", lambda: 10_000_000.0 + 61.0)
    _post(client, name=f"{NAME} 다시", address=f"{ADDRESS} 다시")
    assert len(searches) == 2


def test_cooldown_backs_off_and_clears_on_success(monkeypatch):
    places_budget.reset()
    monkeypatch.setenv("PINMAP_PLACES_COOLDOWN_SECONDS", "60")
    monkeypatch.setenv("PINMAP_PLACES_COOLDOWN_MAX_SECONDS", "150")
    base = 5_000.0
    monkeypatch.setattr(places_budget, "_MONO_CLOCK", lambda: base)

    places_budget.note_transient_error(places_budget.BUCKET_SEARCH)
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) == pytest.approx(60)
    assert places_budget.consume(places_budget.BUCKET_SEARCH) == "cooldown"

    # 실패가 이어지면 2배씩, 최대치까지만 늘어난다.
    places_budget.note_transient_error(places_budget.BUCKET_SEARCH)
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) == pytest.approx(120)
    places_budget.note_transient_error(places_budget.BUCKET_SEARCH)
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) == pytest.approx(150)

    places_budget.note_success(places_budget.BUCKET_SEARCH)
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) == 0
    assert places_budget.consume(places_budget.BUCKET_SEARCH) is None


def test_timeout_also_opens_cooldown(client, monkeypatch):
    _google_env(monkeypatch)
    monkeypatch.setenv("PINMAP_PLACES_COOLDOWN_SECONDS", "30")
    calls: list[str] = []

    def timeout(url, **_):
        calls.append(url)
        raise httpx.TimeoutException("too slow")

    monkeypatch.setattr(httpx, "post", timeout)
    monkeypatch.setattr("app.http_retry.time.sleep", lambda *_a, **_k: None)
    monkeypatch.setattr(places_budget, "_MONO_CLOCK", lambda: 20_000.0)

    _post(client)
    client.get("/api/places")
    # 전송 오류는 http_retry가 최대 3회 시도한 뒤 포기한다(예산은 논리 호출 1회로 센다).
    assert len(calls) == 3
    # 그 뒤 새로고침은 쿨다운에 막혀 더 부르지 않는다.
    client.get("/api/places")
    _post(client, name=f"{NAME} 둘", address=f"{ADDRESS} 2")
    assert len(calls) == 3
    assert places_budget.cooldown_left(places_budget.BUCKET_SEARCH) == pytest.approx(30)


# --------------------------------------------------------------------------- #
# 4. 사진이 없거나 실패해도 지도·저장은 그대로
# --------------------------------------------------------------------------- #
def test_photo_failure_keeps_map_and_save_working(client, login, bearer, monkeypatch):
    _google_env(monkeypatch)
    session = login()
    headers = bearer(session["access_token"])
    monkeypatch.setattr(httpx, "post", lambda *a, **k: httpx.Response(500, json={}))
    monkeypatch.setattr("app.http_retry.time.sleep", lambda *_a, **_k: None)

    # 지도에서 바로 연 카드: 사진만 빠지고 장소 정보는 그대로 온다.
    card = client.get(
        "/api/places/map-symbol",
        params={"q": "혜화 순대국밥점", "lat": 37.587, "lng": 127.001, "include_photo": "true"},
        headers=headers,
    )
    assert card.status_code == 200
    # 공개 자료에 없는 이름이라 place 는 없을 수 있지만, 응답은 항상 200이고 사진은 비어 있다.
    assert card.json()["photo_path"] is None
    assert card.json()["attribution"] is None

    # 저장은 사진 실패와 무관하게 성공한다.
    saved = _post(client, headers=headers)
    assert saved["venue_photo_path"] is None
    assert client.get(f"/api/places/{saved['id']}", headers=headers).status_code == 200
    assert client.get("/api/places", headers=headers).status_code == 200


def test_photo_lookup_rate_limit_does_not_break_map_card(client, login, bearer, monkeypatch):
    _google_env(monkeypatch)
    session = login()
    headers = bearer(session["access_token"])
    searches = _search_calls(monkeypatch)
    # 사진 조회 사용자 한도를 0으로 두면 사진 조회는 429 대신 조용히 사진만 빠져야 한다.
    monkeypatch.setenv("VENUE_PHOTO_RATE_LIMIT", "1")
    saved = _post(client, headers=headers)
    assert searches
    for _ in range(3):
        response = client.get(f"/api/places/{saved['id']}/venue-photo", headers=headers)
        assert response.status_code == 200


# --------------------------------------------------------------------------- #
# 5. 작성자 프로필 링크와 실제 사진 링크를 섞지 않는다
# --------------------------------------------------------------------------- #
def test_attribution_keeps_author_profile_and_photo_link_apart():
    photo = {
        "name": "places/ChIJ_x/photos/one",
        "authorAttributions": [{
            "displayName": "사진 올린 사람",
            "uri": "//maps.google.com/contrib/review/1",
            "photoUri": "//lh3.googleusercontent.com/avatar.jpg",
        }],
        "googleMapsUri": "//maps.google.com/?cid=123",
    }
    assert venue_photos._attribution_from_photo(photo) == {
        "display_name": "사진 올린 사람",
        "author_uri": "https://maps.google.com/contrib/review/1",
        "photo_uri": "https://maps.google.com/?cid=123",
    }


def test_author_profile_link_is_never_used_as_photo_link():
    only_profile = {
        "name": "places/ChIJ_x/photos/one",
        "authorAttributions": [{
            "displayName": "사진 올린 사람",
            "uri": "https://maps.google.com/contrib/review/1",
            "photoUri": "https://lh3.googleusercontent.com/avatar.jpg",
        }],
    }
    attribution = venue_photos._attribution_from_photo(only_profile)
    assert attribution == {
        "display_name": "사진 올린 사람",
        "author_uri": "https://maps.google.com/contrib/review/1",
    }
    assert "photo_uri" not in attribution


def test_profile_image_uri_is_not_used_as_photo_link():
    only_avatar = {
        "name": "places/ChIJ_x/photos/one",
        "authorAttributions": [{
            "displayName": "사진 올린 사람",
            "photoUri": "https://lh3.googleusercontent.com/avatar.jpg",
        }],
    }
    attribution = venue_photos._attribution_from_photo(only_avatar)
    assert attribution == {"display_name": "사진 올린 사람"}
    assert "photo_uri" not in attribution


def test_attribution_requires_https_links_only():
    attribution = venue_photos._attribution_from_photo({
        "authorAttributions": [{"displayName": "사진 올린 사람", "uri": "http://insecure.example/1"}],
        "googleMapsUri": "javascript:alert(1)",
    })
    assert attribution == {"display_name": "사진 올린 사람"}


def test_saved_place_detail_serves_author_and_photo_link(client, monkeypatch):
    _google_env(monkeypatch)
    searches = _search_calls(monkeypatch)
    media = _details_and_media(monkeypatch)
    saved = _post(client)
    assert len(searches) == 1

    detail = client.get(f"/api/places/{saved['id']}/venue-photo").json()
    assert detail["photo_path"].startswith("/venue-photos/ChIJ_budget_")
    assert detail["attribution"] == {
        "display_name": "사진 올린 사람",
        "author_uri": "https://maps.google.com/contrib/review/1",
        "photo_uri": "https://maps.google.com/?cid=123",
    }
    # 출처는 한 번 받으면 6시간 캐시 — 두 번째 상세는 구글을 부르지 않는다.
    client.get(f"/api/places/{saved['id']}/venue-photo")
    assert media.count("details") == 1
    # 사진 링크(작성자 프로필이 아니다)를 열면 사진 바이트가 온다.
    assert client.get(f"{detail['photo_path']}/image?w=800").status_code == 200
    assert media.count("media") == 1


# --------------------------------------------------------------------------- #
# 6. 지도에서 바로 연 장소 카드도 출처를 함께 준다
# --------------------------------------------------------------------------- #
def test_map_symbol_card_returns_author_and_photo_link(client, login, bearer, monkeypatch):
    _google_env(monkeypatch)
    session = login()
    headers = bearer(session["access_token"])
    monkeypatch.setattr(
        "app.main.public_venues.find",
        lambda q, lat, lng: {
            "name": NAME, "address": ADDRESS, "category": "음식점 > 한식", "phone": None,
            "lat": lat, "lng": lng, "source": "shops",
        },
    )
    monkeypatch.setattr("app.main.db.find_confirmed_place", lambda data: None)
    searches = _search_calls(monkeypatch, photos=[{
        "name": "places/ChIJ_budget/photos/one",
        "authorAttributions": [{
            "displayName": "사진 올린 사람",
            "uri": "https://maps.google.com/contrib/review/1",
        }],
        "googleMapsUri": "https://maps.google.com/?cid=123",
    }])
    details_calls: list[str] = []
    monkeypatch.setattr(httpx, "get", lambda url, **_: details_calls.append(url) or httpx.Response(500))

    card = client.get(
        "/api/places/map-symbol",
        params={"q": NAME, "lat": 37.587, "lng": 127.001, "include_photo": "true"},
        headers=headers,
    )
    assert card.status_code == 200
    body = card.json()
    assert body["photo_path"].startswith("/venue-photos/ChIJ_budget_")
    assert body["attribution"] == {
        "display_name": "사진 올린 사람",
        "author_uri": "https://maps.google.com/contrib/review/1",
        "photo_uri": "https://maps.google.com/?cid=123",
    }
    assert searches == [venue_photos.SEARCH_URL]
    # 검색 응답에 출처가 이미 있어 상세를 따로 부르지 않는다(비용 1회 절약).
    assert details_calls == []


def test_map_symbol_without_allowlist_returns_no_photo(client, login, bearer, monkeypatch):
    monkeypatch.setattr(
        "app.main.public_venues.find",
        lambda q, lat, lng: {
            "name": NAME, "address": ADDRESS, "category": "음식점 > 한식", "phone": None,
            "lat": lat, "lng": lng, "source": "shops",
        },
    )
    monkeypatch.setattr("app.main.db.find_confirmed_place", lambda data: None)
    _google_env(monkeypatch, allow=False)
    searches = _search_calls(monkeypatch)
    session = login()
    card = client.get(
        "/api/places/map-symbol",
        params={"q": NAME, "lat": 37.587, "lng": 127.001, "include_photo": "true"},
        headers=bearer(session["access_token"]),
    )
    assert card.status_code == 200
    assert card.json()["photo_path"] is None
    assert card.json()["attribution"] is None
    assert searches == []
