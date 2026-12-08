"""구글 Places 매장 사진 연동: 저장·목록 뒤 백그라운드로 한 번만 채운다.

- 키가 없으면(또는 채우기를 끄면) 아무 호출 없이 조용히 지나간다.
- 상호·주소가 일치하는 지점 하나가 사진을 가질 때만 place id를 남긴다.
- 이미 대표 사진(인스타 썸네일·직접 올린 사진)이 있는 장소는 부르지 않는다.
- 사진이 없다고 확인한 곳은 한 달 동안 다시 부르지 않는다.
- 제공처 오류·타임아웃이 나도 장소 저장은 절대 실패하지 않는다.
- 사진 바이트는 DB에 복사하지 않고 서명 경로로 프록시한다.
"""

from __future__ import annotations

import base64

import httpx
import pytest

from app import db
from app.services import venue_photos

ADDRESS = "대전 대덕구 계족로489번길 84"
NAME = "레시피제과"
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _enable(monkeypatch, key: str = "test-places-key") -> list[str]:
    """키를 넣고 채우기를 켠 뒤, 구글 검색 호출을 기록하는 대역을 건다."""
    # `GEOCODE_PROVIDER=offline` 은 테스트용 '외부 호출 금지' 표시라 구글 사진도 함께 꺼진다.
    # 이 파일은 구글 응답을 대역으로 바꿔 끼우므로 offline 표시만 잠시 뗀다(지오코딩은 skip_geocode).
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", key)
    monkeypatch.delenv("GOOGLE_PLACES_SERVER_KEY", raising=False)
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    # 자동 채우기는 허용된 계정에서만 돈다 — 테스트는 이 파일 전체를 허용한다.
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", "1")
    calls: list[dict] = []

    def search(url, *, json, headers, **_):
        calls.append({"url": url, "json": json, "key": headers["X-Goog-Api-Key"]})
        return httpx.Response(200, json={"places": [{
            "id": "ChIJ_fill",
            "displayName": {"text": NAME},
            "formattedAddress": f"대한민국 {ADDRESS} 34393",
            "businessStatus": "OPERATIONAL",
            "photos": [{"name": "places/ChIJ_fill/photos/one"}],
        }]})

    monkeypatch.setattr(httpx, "post", search)

    # 상세의 출처 표시 조회(사진 정보)도 대역으로 바꾼다 — 테스트가 실제 구글을 부르지 않게.
    def details(url, *, headers, **_):
        assert url == venue_photos.DETAILS_URL.format(place_id="ChIJ_fill")
        return httpx.Response(200, json={"photos": [{
            "name": "places/ChIJ_fill/photos/one",
            "authorAttributions": [{
                "displayName": "레시피제과",
                "uri": "//maps.google.com/contrib/review/1",
            }],
            "googleMapsUri": "https://maps.google.com/?cid=987654321",
        }]})

    monkeypatch.setattr(httpx, "get", details)
    return calls


def _save(client, **payload):
    body = {"name": NAME, "address": ADDRESS, "category": "카페", **payload}
    response = client.post("/api/places", params={"skip_geocode": "true"}, json=body)
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 키·스위치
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


def test_lookup_key_no_longer_needs_browser_widget_key(monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.delenv("GOOGLE_PLACES_WIDGET_KEY", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "server-only")
    assert venue_photos.lookup_key() == "server-only"


def test_fill_switch(monkeypatch):
    monkeypatch.delenv("PINMAP_VENUE_PHOTO_FILL", raising=False)
    assert venue_photos.fill_enabled() is True
    for value in ("0", "false", "off", "NO"):
        monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", value)
        assert venue_photos.fill_enabled() is False
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    assert venue_photos.fill_enabled() is True


def test_save_without_key_never_calls_google(client, monkeypatch):
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.delenv("GOOGLE_PLACES_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_PLACES_SERVER_KEY", raising=False)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: pytest.fail("키가 없는데 구글을 불렀어요."))

    saved = _save(client)
    assert saved["venue_photo_path"] is None
    assert db.get_place(saved["id"]) ["venue_photo_place_id"] is None


# --------------------------------------------------------------------------- #
# 성공·실패를 한 번만 확인한다
# --------------------------------------------------------------------------- #
def test_save_fills_photo_once_and_list_serves_it(client, monkeypatch):
    calls = _enable(monkeypatch)

    saved = _save(client)
    assert calls, "저장할 때 사진을 한 번 확인해야 해요."
    assert len(calls) == 1
    assert calls[0]["url"] == venue_photos.SEARCH_URL
    assert calls[0]["key"] == "test-places-key"
    assert calls[0]["json"]["textQuery"].startswith(NAME)

    # 저장 응답은 구글 호출을 기다리지 않는다(응답 뒤 백그라운드에서 채운다).
    assert saved["venue_photo_path"] is None
    stored = db.get_place(saved["id"])
    assert stored["venue_photo_place_id"] == "ChIJ_fill"

    # 목록은 DB에 남은 id로 서명 경로만 만든다 — 추가 호출 0회.
    listed = next(item for item in client.get("/api/places").json()["items"] if item["id"] == saved["id"])
    assert listed["venue_photo_path"].startswith("/venue-photos/ChIJ_fill_")
    assert "venue_photo_place_id" not in listed
    assert client.get("/api/places").status_code == 200
    assert len(calls) == 1

    # 상세의 사진 조회도 같은 id를 써서 다시 부르지 않는다(사진 검색 호출은 그대로 1회).
    detail_response = client.get(f"/api/places/{saved['id']}/venue-photo")
    detail = detail_response.json()
    assert detail["photo_path"].startswith("/venue-photos/ChIJ_fill_")
    assert len(calls) == 1
    # 구글 약관: 사진과 함께 작성자 이름·사진 페이지(출처)를 보여 준다.
    assert detail["attribution"] == {
        "display_name": "레시피제과",
        # 작성자 프로필 주소는 사진 링크가 아니다 — 따로 내려 준다.
        "author_uri": "https://maps.google.com/contrib/review/1",
        # 실제 사진 링크는 Photo.googleMapsUri 하나뿐이다.
        "photo_uri": "https://maps.google.com/?cid=987654321",
    }
    # 개인 장소 정보라 기기·프록시 캐시에 남기지 않는다.
    assert detail_response.headers["cache-control"] == "private, no-store"


def test_list_fills_a_few_places_per_request_only(client, monkeypatch):
    # 예전에 저장한 장소(사진 없음) 5곳: 한 요청에서 정해 둔 곳까지만 확인하고,
    # 확인한 장소는 다음 요청에서 다시 부르지 않는다.
    from app import main as app_main

    count = 5
    for index in range(count):
        db.create_place({"name": f"{NAME} {index}", "address": ADDRESS, "category": "카페"})
    calls = _enable(monkeypatch)
    per_request = app_main._VENUE_PHOTO_FILL_PER_REQUEST
    assert per_request >= count, "이 테스트는 한 번에 다 채우는 경우를 본다."

    client.get("/api/places")
    assert len(calls) == count
    client.get("/api/places")
    assert len(calls) == count, "확인한 장소는 다시 부르지 않아요."


def test_no_photo_answer_is_not_asked_again_for_a_month(client, monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", "1")
    calls: list[str] = []

    def search(url, **_):
        calls.append(url)
        return httpx.Response(200, json={"places": []})

    monkeypatch.setattr(httpx, "post", search)

    saved = _save(client)
    assert len(calls) == 1
    stored = db.get_place(saved["id"])
    assert stored["venue_photo_place_id"] is None
    assert stored["venue_photo_checked_at"], "사진이 없다는 사실을 남겨 두어야 다시 부르지 않아요."

    listed = next(item for item in client.get("/api/places").json()["items"] if item["id"] == saved["id"])
    assert listed["venue_photo_path"] is None
    assert len(calls) == 1

    # 한 달이 지나면 다시 한 번 확인한다.
    assert venue_photos.retry_due(stored["venue_photo_checked_at"]) is False
    import datetime as _dt

    old = (_dt.datetime.now(_dt.UTC) - _dt.timedelta(days=31)).isoformat()
    db.save_venue_photo(saved["id"], None)
    with db.get_conn() as conn:
        conn.execute("UPDATE places SET venue_photo_checked_at=? WHERE id=?", [old, saved["id"]])
    assert venue_photos.retry_due(db.get_place(saved["id"])["venue_photo_checked_at"]) is True


def test_provider_error_or_limit_does_not_fail_saving(client, monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.setattr(httpx, "post", lambda *a, **k: httpx.Response(429, json={}))

    saved = _save(client)
    assert saved["venue_photo_path"] is None
    stored = db.get_place(saved["id"])
    assert stored["venue_photo_place_id"] is None
    # 한도 초과는 일시 오류 — 확인 시각을 남기지 않아 다음에 곧 다시 시도한다.
    assert stored["venue_photo_checked_at"] is None


def test_provider_timeout_does_not_fail_saving(client, monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")

    def timeout(*_a, **_k):
        raise httpx.TimeoutException("too slow")

    monkeypatch.setattr(httpx, "post", timeout)
    monkeypatch.setattr("app.http_retry.time.sleep", lambda *_a, **_k: None)

    saved = _save(client)
    assert saved["venue_photo_path"] is None
    assert db.get_place(saved["id"])["venue_photo_checked_at"] is None


# --------------------------------------------------------------------------- #
# 이미 사진이 있으면 부르지 않는다
# --------------------------------------------------------------------------- #
def test_place_with_source_photo_skips_google(client, monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setattr(httpx, "post", lambda *a, **k: pytest.fail("이미 사진이 있는데 구글을 불렀어요."))

    # 인스타에서 저장한 장소: 게시물 썸네일이 이미 붙어 있다(추출·보강이 하는 일과 같다).
    saved = db.create_place({
        "name": NAME, "address": ADDRESS, "category": "카페",
        "source_url": "https://www.instagram.com/p/example/",
        "source_photo_url": "https://scontent.cdninstagram.com/example.jpg",
    })
    client.get("/api/places")
    stored = db.get_place(saved["id"])
    assert stored["venue_photo_place_id"] is None and stored["venue_photo_checked_at"] is None


def test_place_with_uploaded_photo_skips_google(client, monkeypatch):
    saved = _save(client)
    uploaded = client.post(
        f"/api/places/{saved['id']}/photos",
        json={"data_base64": PNG_B64, "mime": "image/png"},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert base64.b64decode(PNG_B64)[:4] == b"\x89PNG"

    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "1")
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setattr(httpx, "post", lambda *a, **k: pytest.fail("직접 올린 사진이 있는데 구글을 불렀어요."))
    client.get("/api/places")
    assert db.get_place(saved["id"])["venue_photo_place_id"] is None


def test_fill_can_be_turned_off(client, monkeypatch):
    monkeypatch.delenv("GEOCODE_PROVIDER", raising=False)
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "test-places-key")
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "0")
    monkeypatch.setattr(httpx, "post", lambda *a, **k: pytest.fail("채우기를 껐는데 구글을 불렀어요."))
    _save(client)
    client.get("/api/places")
