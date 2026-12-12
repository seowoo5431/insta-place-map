"""매장 사진은 네이버 플레이스 전용: 구글 자동 채우기·폴백을 하지 않는다(2026-12-13).

서우 님이 `"네이버플레이스로만 사진,메뉴확인할수있게고쳐"`라고 해, 저장·목록·상세 어느 경로에서도
Google Places 사진을 부르지 않게 바꿨다. 이 파일은 그 회귀를 지킨다.

- 구글 키와 허용 목록을 다 켜 두어도 저장·목록·상세가 구글을 부르지 않는다.
- 사진이 없으면 `venue_photo_path`·`photo_path`·`venue_photos` 모두 `null`이다.
- 저장하면 응답 뒤 **네이버 선반입**이 돈다(네이버가 꺼져 있으면 아무 요청도 나가지 않는다).
- 제공처 오류·타임아웃이 나도 장소 저장은 실패하지 않는다.
"""

from __future__ import annotations

import base64

import httpx
import pytest

from app import db
from app.services import naver_place, venue_photos

ADDRESS = "대전 대덕구 계족로489번길 84"
NAME = "레시피제과"
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _enable_google(monkeypatch) -> list[str]:
    """구글 사진 조회가 가능한 조건(키·허용 목록·채우기)을 모두 켜고, 호출을 기록한다.

    폴백이 되살아나면 `calls`에 남거나 `pytest.fail`로 터진다.
    """
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", "1")
    calls: list[str] = []

    def forbidden_post(url, **_kwargs):
        calls.append(url)
        raise AssertionError("구글 Places 사진을 불렀어요 — 이제 네이버 플레이스만 씁니다.")

    def forbidden_get(url, **_kwargs):
        calls.append(url)
        raise AssertionError("구글 Places 사진을 불렀어요 — 이제 네이버 플레이스만 씁니다.")

    monkeypatch.setattr(httpx, "post", forbidden_post)
    monkeypatch.setattr(httpx, "get", forbidden_get)
    return calls


def _save(client, **payload):
    body = {"name": NAME, "address": ADDRESS, "category": "카페", **payload}
    response = client.post("/api/places", params={"skip_geocode": "true"}, json=body)
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 키·스위치(레거시 모듈이 그대로 남아 있는 부분)
# --------------------------------------------------------------------------- #
def test_lookup_key_accepts_new_and_legacy_names(monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.delenv("GOOGLE_PLACES_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_PLACES_SERVER_KEY", raising=False)
    assert venue_photos.lookup_key() == ""

    monkeypatch.setenv("GOOGLE_PLACES_SERVER_KEY", "legacy-key")
    assert venue_photos.lookup_key() == "legacy-key"

    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "new-key")
    assert venue_photos.lookup_key() == "new-key"

    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    assert venue_photos.lookup_key() == ""


# --------------------------------------------------------------------------- #
# 저장·목록·상세는 구글을 부르지 않는다
# --------------------------------------------------------------------------- #
def test_save_and_list_never_call_google(client, monkeypatch):
    calls = _enable_google(monkeypatch)

    saved = _save(client)
    assert saved["venue_photo_path"] is None
    assert db.get_place(saved["id"])["venue_photo_place_id"] is None
    assert db.get_place(saved["id"])["venue_photo_checked_at"] is None

    listed = next(item for item in client.get("/api/places").json()["items"] if item["id"] == saved["id"])
    assert listed["venue_photo_path"] is None
    assert calls == []


def test_detail_endpoints_return_null_without_calling_google(client, monkeypatch):
    calls = _enable_google(monkeypatch)
    saved = _save(client)

    single = client.get(f"/api/places/{saved['id']}/venue-photo")
    assert single.json() == {"photo_path": None, "attribution": None}
    assert single.headers["cache-control"] == "private, no-store"
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json() == {"venue_photos": None}
    assert calls == []


def test_map_symbol_card_never_calls_google(client, monkeypatch):
    calls = _enable_google(monkeypatch)
    card = client.get(
        "/api/places/map-symbol",
        params={"q": "레시피제과", "lat": 36.35558, "lng": 127.428109, "include_photo": "true"},
    )
    assert card.status_code == 200
    assert card.json()["photo_path"] is None
    assert card.json()["attribution"] is None
    assert calls == []


def test_place_with_uploaded_photo_is_untouched(client, monkeypatch):
    saved = _save(client)
    uploaded = client.post(
        f"/api/places/{saved['id']}/photos",
        json={"data_base64": PNG_B64, "mime": "image/png"},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert base64.b64decode(PNG_B64)[:4] == b"\x89PNG"

    calls = _enable_google(monkeypatch)
    client.get("/api/places")
    assert db.get_place(saved["id"])["venue_photo_place_id"] is None
    assert calls == []


# --------------------------------------------------------------------------- #
# 저장하면 네이버 선반입이 돈다 (네이버가 꺼져 있으면 조용히 지나간다)
# --------------------------------------------------------------------------- #
def test_save_prefetches_naver_venue_once(client, monkeypatch):
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    calls: list[str] = []

    def resolve(place):
        calls.append(str(place.get("name")))
        return {
            "place_id": "16054749",
            "photos": {"items": [{"url": "https://search.pstatic.net/common/?src=x.jpg"}], "total": 1},
            "menus": {"items": [{"name": "쌀소금빵", "price": 2600}], "updated_at": "26.11.22"},
            "hours": None,
        }

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = _save(client)
    assert calls == [NAME]  # 저장 응답 뒤 선반입 한 번(사진·메뉴·영업시간을 함께)

    place = db.get_place(saved["id"])
    rows = db.venue_cache_get_many({
        db.venue_cache_key(place, section): db.VENUE_CACHE_TTL_SECONDS[section]
        for section in db.VENUE_CACHE_SECTIONS
    })
    assert set(rows) == {db.venue_cache_key(place, section) for section in db.VENUE_CACHE_SECTIONS}

    def boom(place):
        raise AssertionError("선반입이 끝났는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"]["source"] == "naver_place"


def test_save_without_naver_writes_nothing(client, monkeypatch):
    # conftest 기본값(네이버 꺼짐)에서는 선반입도 아무 요청도 하지 않는다.
    monkeypatch.setattr(
        naver_place, "resolve", lambda place: pytest.fail("네이버가 꺼졌는데 불렀어요.")
    )
    saved = _save(client)
    assert saved["venue_photo_path"] is None
    place = db.get_place(saved["id"])
    assert db.venue_cache_get_many({
        db.venue_cache_key(place, section): db.VENUE_CACHE_TTL_SECONDS[section]
        for section in db.VENUE_CACHE_SECTIONS
    }) == {}


def test_naver_error_does_not_fail_saving(client, monkeypatch):
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)

    def timeout(place):
        raise httpx.TimeoutException("too slow")

    monkeypatch.setattr(naver_place, "resolve", timeout)
    saved = _save(client)
    assert saved["venue_photo_path"] is None

    # 선반입이 실패해도 사진·메뉴는 null로 답하고 지도·저장은 그대로다(여기서는 재현을 위해
    # 예외를 걷어 내고 '네이버에 없음'과 같은 결과를 확인한다).
    monkeypatch.setattr(naver_place, "resolve", lambda place: None)
    assert client.get(f"/api/places/{saved['id']}/venue-photos").json()["venue_photos"] is None
    assert client.get("/api/places").status_code == 200
