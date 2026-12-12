"""구글 Places 예산·쿨다운(레거시 경로)과 사진 출처 규칙.

매장 사진·메뉴의 API 경로는 2026-12-13부터 **네이버 플레이스 전용**이라, 저장·목록·상세는
더 이상 Google Places를 부르지 않는다(그 회귀는 `test_venue_photo_fill.py`·`test_naver_place.py`가 본다).
여기서는 `app/services/venue_photos.py` 모듈에 남아 있는 예산(하루 상한·오류 쿨다운)과
사진 출처 해석 규칙만 모듈 단위로 확인한다 — 예전 웹뷰·서명 토큰 경로가 쓰는 코드다.
"""

from __future__ import annotations

import pytest

from app.services import places_budget, venue_photos


# --------------------------------------------------------------------------- #
# 1. 테스트 계정 전용 조회 허용 목록
# --------------------------------------------------------------------------- #
def test_allowed_owner_list_ignores_blank_entries(monkeypatch):
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_OWNERS", " , usr_a ,, usr_b ")
    assert venue_photos.allowed_owners() == {"usr_a", "usr_b"}
    assert venue_photos.lookup_allowed("usr_a") is True
    assert venue_photos.lookup_allowed("usr_c") is False
    assert venue_photos.lookup_allowed(None) is False


# --------------------------------------------------------------------------- #
# 2. 검색·사진 다운로드 분리 집계와 하루 상한
# --------------------------------------------------------------------------- #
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
# 3. 일시 오류 뒤 쿨다운 (지수 백오프·성공하면 해제)
# --------------------------------------------------------------------------- #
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


# --------------------------------------------------------------------------- #
# 4. 작성자 프로필 링크와 실제 사진 링크를 섞지 않는다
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
