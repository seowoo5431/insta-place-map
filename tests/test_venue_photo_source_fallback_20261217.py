"""네이버에서 찾지 못한 가게는 원본 게시물 썸네일로 물러선다(2026-12-17).

실기기 제보: `BBQ 패밀리타운점`·`오문창순대국밥`·`보광정 이태원점`·`삼국정 본점` 처럼
저장한 가게의 사진 자리가 비어 기본 아이콘만 보였다. 네이버 상호 표기가 달라 매칭에 실패한
가게는 **담을 때 받아 둔 원본 게시물(인스타·유튜브) 썸네일**이라도 보여 준다.

- 네이버 사진이 있으면 늘 네이버가 먼저다(원본 썸네일로 바뀌지 않는다).
- 원본 썸네일이 `https://` 가 아니면 쓰지 않는다(앱이 그대로 그릴 수 있는 주소만).
- 둘 다 없으면 `None` — 앱은 지금처럼 카테고리 아이콘을 그린다.
"""

from __future__ import annotations

import json

from app import db, main
from app.services import naver_place

ADDRESS = "서울 송파구 중대로 64"
SOURCE = "https://scontent.cdninstagram.com/v/t51/placeholder.jpg?stp=dst-jpg"


def _place(**extra):
    return {
        "id": "pl_test",
        "name": "BBQ 패밀리타운점",
        "address": ADDRESS,
        "region": "송파구",
        "lat": 37.4915448,
        "lng": 127.1160549,
        "is_sample": False,
        **extra,
    }


def _no_naver(monkeypatch):
    """네이버가 아무것도 찾지 못한 상태(캐시·요청 모두 비어 있음)."""
    monkeypatch.setattr(main.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(db, "venue_cache_get_many", lambda keys: {})
    monkeypatch.setattr(db, "venue_cache_cooling_down", lambda key, cooldown_seconds=None: False)
    monkeypatch.setattr(main, "_rate_limit", lambda *args, **kwargs: None)
    monkeypatch.setattr(naver_place, "resolve", lambda place: None)


def test_gallery_falls_back_to_the_original_post_thumbnail(monkeypatch):
    _no_naver(monkeypatch)
    photos = main._venue_photos(_place(source_photo_url=SOURCE))
    assert photos is not None
    assert photos["source"] == "source_post"
    assert photos["photos"][0]["url"] == SOURCE


def test_single_photo_falls_back_to_the_original_post_thumbnail(monkeypatch):
    _no_naver(monkeypatch)
    path, provider_id = main._venue_photo_lookup(_place(source_photo_url=SOURCE))
    assert path == SOURCE
    assert provider_id is None
    assert main._venue_photo_attribution(provider_id) is None


def test_naver_photo_keeps_priority(monkeypatch):
    monkeypatch.setattr(main.naver_place, "enabled", lambda: True)
    monkeypatch.setattr(db, "venue_cache_get_many", lambda keys: {})
    monkeypatch.setattr(db, "venue_cache_cooling_down", lambda key, cooldown_seconds=None: False)
    monkeypatch.setattr(main, "_rate_limit", lambda *args, **kwargs: None)
    monkeypatch.setattr(main, "_store_venue_sections", lambda keys, venue: None)
    monkeypatch.setattr(
        naver_place, "resolve",
        lambda place: {
            "place_id": "11799815",
            "photos": {"place_id": "11799815", "items": [{"url": "https://ldb-phinf.pstatic.net/a.jpg"}]},
        },
    )
    photos = main._venue_photos(_place(source_photo_url=SOURCE))
    assert photos is not None
    assert photos["source"] == "naver_place"
    assert photos["photos"][0]["url"] == "https://ldb-phinf.pstatic.net/a.jpg"


def test_http_source_photo_is_not_used(monkeypatch):
    _no_naver(monkeypatch)
    assert main._venue_photos(_place(source_photo_url="http://insecure.example/a.jpg")) is None
    assert main._venue_photo_lookup(_place(source_photo_url="http://insecure.example/a.jpg")) == (None, None)


def test_no_photo_at_all_stays_none(monkeypatch):
    _no_naver(monkeypatch)
    assert main._venue_photos(_place()) is None
    assert main._venue_photo_lookup(_place()) == (None, None)


def test_venue_cache_payload_shape_is_untouched(monkeypatch):
    """원본 썸네일 폴백은 캐시에 담지 않는다(만료되는 주소를 14일 굳히지 않는다)."""
    written: list[str] = []
    _no_naver(monkeypatch)
    monkeypatch.setattr(db, "venue_cache_put", lambda *args, **kwargs: written.append(args[0]))
    monkeypatch.setattr(db, "venue_cache_put_many", lambda entries: written.extend(entry[0] for entry in entries))
    main._venue_photos(_place(source_photo_url=SOURCE))
    assert written == []
    json.dumps({"ok": True})
