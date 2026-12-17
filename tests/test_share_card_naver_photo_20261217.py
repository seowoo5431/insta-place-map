"""공유 카드(카톡 미리보기·스토리)는 네이버 플레이스 사진을 배경으로 쓴다(2026-12-17).

실기기 제보(IMG_9840): 사진을 한 장도 올린 적 없는 가게의 카톡 미리보기 카드는 늘 기본
땅콩 동그라미였다. `_share_photo_bytes` 는 **내가 올린 사진**만 배경으로 썼기 때문이다.
이제 내 사진 → 네이버 플레이스 사진 순으로 물러선다.

여기서 지키는 것

- 로그인한 사용자가 저장한(=소유자가 있는) 장소도 카드 배경을 받는다.
  `db.get_place(place_id)` 는 소유자 범위가 `owner_id IS NULL`(로그인 전 범위)이라,
  소유자 id 없이 부르면 늘 `None` 이었다 — 카드에 사진이 절대 붙지 않던 원인.
- 네이버 이미지 호스트가 아니면(인스타 CDN 등) 배경으로 쓰지 않는다.
- 네이버 사진이 없으면 지금처럼 기본 카드(사진 없음)로 그린다.
"""

from __future__ import annotations

import base64

from app import db, main
from app.services import naver_place

ADDRESS = "서울 송파구 중대로 64"
NAVER_PHOTO = "https://ldb-phinf.pstatic.net/20261204_69/bbq.jpg"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


class _FakeResponse:
    def __init__(self, content: bytes = PNG, content_type: str = "image/png", status_code: int = 200):
        self.content = content
        self.headers = {"content-type": content_type}
        self.status_code = status_code


def _owner_place(client, headers, **extra):
    payload = {
        "name": "BBQ 패밀리타운점",
        "address": ADDRESS,
        "region": "송파구",
        "category": "맛집",
        "lat": 37.4915448,
        "lng": 127.1160549,
        **extra,
    }
    response = client.post("/api/places", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _naver_photo_available(monkeypatch):
    monkeypatch.setattr(main.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(db, "venue_cache_get_many", lambda keys: {})
    monkeypatch.setattr(db, "venue_cache_cooling_down", lambda key, cooldown_seconds=None: False)
    monkeypatch.setattr(main, "_rate_limit", lambda *args, **kwargs: None)
    monkeypatch.setattr(main, "_store_venue_sections", lambda keys, venue: None)
    monkeypatch.setattr(
        naver_place,
        "resolve",
        lambda place: {
            "place_id": "11799815",
            "photos": {"place_id": "11799815", "items": [{"url": NAVER_PHOTO}]},
        },
    )
    monkeypatch.setattr(main, "get_with_retry", lambda url, **kwargs: _FakeResponse())


def _naver_empty(monkeypatch):
    monkeypatch.setattr(main.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(db, "venue_cache_get_many", lambda keys: {})
    monkeypatch.setattr(db, "venue_cache_cooling_down", lambda key, cooldown_seconds=None: False)
    monkeypatch.setattr(main, "_rate_limit", lambda *args, **kwargs: None)
    monkeypatch.setattr(naver_place, "resolve", lambda place: None)


def test_share_card_background_comes_from_naver_for_an_owned_place(client, login, bearer, monkeypatch):
    headers = bearer(login("apple", "card-naver")["access_token"])
    place = _owner_place(client, headers)
    _naver_photo_available(monkeypatch)
    assert main._share_photo_bytes(place["id"]) == PNG


def test_share_card_background_is_none_without_any_photo(client, login, bearer, monkeypatch):
    headers = bearer(login("apple", "card-empty")["access_token"])
    place = _owner_place(client, headers)
    _naver_empty(monkeypatch)
    assert main._share_photo_bytes(place["id"]) is None


def test_share_card_ignores_photo_hosts_outside_naver(client, login, bearer, monkeypatch):
    headers = bearer(login("apple", "card-other-host")["access_token"])
    place = _owner_place(client, headers)
    monkeypatch.setattr(main.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(db, "venue_cache_get_many", lambda keys: {})
    monkeypatch.setattr(db, "venue_cache_cooling_down", lambda key, cooldown_seconds=None: False)
    monkeypatch.setattr(main, "_rate_limit", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        naver_place,
        "resolve",
        lambda place: {
            "place_id": "11799815",
            "photos": {"place_id": "11799815", "items": [{"url": "https://evil.example/a.jpg"}]},
        },
    )
    called: list[str] = []
    monkeypatch.setattr(main, "get_with_retry", lambda url, **kwargs: called.append(url) or _FakeResponse())
    assert main._share_photo_bytes(place["id"]) is None
    assert called == []


def test_og_card_route_renders_with_the_naver_background(client, login, bearer, monkeypatch):
    headers = bearer(login("apple", "card-route")["access_token"])
    place = _owner_place(client, headers)
    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    _naver_photo_available(monkeypatch)
    card = client.get(f"/og/place/{share['slug']}/card.png")
    assert card.status_code == 200
    assert card.headers["content-type"] == "image/png"
    assert card.content.startswith(b"\x89PNG")
