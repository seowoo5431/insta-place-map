"""분석·공유로 장소가 확정·저장되면 사진·메뉴·영업시간을 미리 받아 둔다(2026-12-13).

서우 님: 인스타에서 공유해 담으면 사진·메뉴가 한참 뒤에 뜬다. 원인은 분석 워커가 장소를
저장해도 그 가게의 네이버 자료를 **아무도 미리 받아 두지 않던 것**이다. `POST /api/places`
(앱에서 직접 저장)만 선반입을 걸고 있었고, 공유 접수(`manual_save=True`) 뒤의 저장
(`POST /api/place-analysis-jobs/{id}/save`)과 자동 저장은 빈 캐시로 남아, 사용자가 카드를
열거나 핀을 누르는 순간에야 네이버를 긁었다(1.5~3초 대기).

여기서 고정하는 것:
① 공유 카드에서 저장하면 그 자리에서 사진·메뉴·영업시간이 캐시에 담긴다
② 자동 저장(확실한 장소)도 담긴다
③ 이름을 못 읽은 글(인스타 차단)은 어느 가게인지 몰라 선반입하지 않는다
④ 선반입이 실패해도 저장은 그대로 성공한다
"""

from __future__ import annotations

import pytest

from app import db
from app import main as app_main
from app.services import naver_place, place_analysis_jobs

SOURCE = "https://m.place.naver.com/restaurant/16054749/home"
PHOTO = (
    "https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2F2026%2Fbusiness.jpg"
    "&type=f640_480"
)


def _venue() -> dict:
    """`naver_place.resolve()` 가 돌려주는 모양(파서는 test_naver_place.py 가 검사한다)."""
    return {
        "place_id": "16054749",
        "photos": {"items": [{"url": PHOTO, "width": 3784, "height": 2498}], "total": 1,
                   "source_url": SOURCE, "place_id": "16054749"},
        "menus": {"items": [{"name": "쌀소금빵", "price": 2600, "price_text": "2,600원"}],
                  "source_url": SOURCE, "updated_at": "26.11.22"},
        "hours": {"periods": [{"open_day": 1, "open_minute": 600, "close_day": 1, "close_minute": 1200}],
                  "weekday_descriptions": ["월요일 10:00 - 20:00"]},
    }


@pytest.fixture()
def naver_on(monkeypatch):
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    naver_place.reset_block()
    # 선반입은 원래 응답 뒤 별도 스레드로 돈다. 테스트에서는 그 자리에서 돌려 결과를 기다린다.
    monkeypatch.setattr(app_main, "_spawn_venue_warm", lambda target, *args: target(*args))
    app_main.forget_place_memo()
    yield
    naver_place.reset_block()


def _warmed(place_id: str, owner_id: str | None = None) -> dict[str, bool]:
    place = db.get_place(place_id, owner_id=owner_id)
    assert place
    keys = {
        db.venue_cache_key(place, section): db.VENUE_CACHE_TTL_SECONDS[section]
        for section in db.VENUE_CACHE_SECTIONS
    }
    rows = db.venue_cache_get_many(keys)
    return {
        section: bool(rows.get(db.venue_cache_key(place, section)))
        for section in db.VENUE_CACHE_SECTIONS
    }


def _create_text_job(client, headers, key: str) -> dict:
    created = client.post(
        "/api/place-analysis-jobs", headers=headers,
        json={"text": "📍대전 성심당 본점\n대전 중구 대종로480번길 15", "idempotency_key": key},
    )
    assert created.status_code == 202
    return created.json()["job"]


def _place_payload() -> dict:
    return {
        "name": "성심당 본점",
        "region": "대전 중구",
        "address": "대전 중구 대종로480번길 15",
        "category": "카페",
        "lat": 36.327,
        "lng": 127.427,
        "coord_accuracy": "exact",
    }


def test_saving_from_the_shared_card_warms_photos_menu_and_hours(client, login, naver_on, monkeypatch):
    """공유 카드의 '저장' 직후 사진·메뉴·영업시간이 캐시에 담겨, 상세가 네이버를 기다리지 않는다."""
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    owner = session["user"]["id"]
    job = _create_text_job(client, headers, "warm-save-1")
    calls: list[str] = []
    monkeypatch.setattr(naver_place, "resolve", lambda place: (calls.append("resolve"), _venue())[1])

    saved = client.post(f"/api/place-analysis-jobs/{job['id']}/save", headers=headers, json=_place_payload())
    assert saved.status_code == 200
    place = saved.json()["place"]

    assert calls == ["resolve"]  # 저장할 때 한 번 미리 받는다
    assert _warmed(place["id"], owner) == {"photos": True, "menus": True, "hours": True}

    # 상세를 열 때는 제공처를 다시 부르지 않는다(캐시 히트).
    def boom(place):  # pragma: no cover - 불리면 실패
        raise AssertionError("선반입한 캐시가 있는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    bundle = client.get(f"/api/places/{place['id']}/venue-bundle", headers=headers).json()
    assert bundle["ready"] is True
    assert bundle["venue_photos"]["photos"]
    assert bundle["venue_menu"]["menus"][0]["name"] == "쌀소금빵"


def test_auto_saved_analysis_also_warms_the_place(client, login, naver_on, monkeypatch):
    """확실한 장소는 분석이 끝나며 자동 저장된다 — 그때도 사진·메뉴를 미리 받아 둔다."""
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    owner = session["user"]["id"]

    def extract(*, url, text, **options):
        return {
            "draft": {**_place_payload(), "source_url": url, "provider_place_id": "naver:1234"},
            "signals": {"auto_save_match": True, "multiple_addresses": False},
            "candidates": [],
            "seek_text": False,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)
    calls: list[str] = []
    monkeypatch.setattr(naver_place, "resolve", lambda place: (calls.append("resolve"), _venue())[1])

    created = client.post(
        "/api/place-analysis-jobs", headers=headers,
        json={"url": "https://www.instagram.com/p/CwarmAuto/", "idempotency_key": "warm-auto-1"},
    ).json()["job"]
    assert place_analysis_jobs._run_job(created["id"])

    job = client.get(f"/api/place-analysis-jobs/{created['id']}", headers=headers).json()["job"]
    assert job["saved_place_id"], "확실한 장소는 자동 저장돼야 이 검사가 의미 있다"
    assert calls == ["resolve"]
    assert _warmed(job["saved_place_id"], owner) == {"photos": True, "menus": True, "hours": True}


def test_blocked_instagram_draft_without_a_name_is_not_warmed(client, login, naver_on, monkeypatch):
    """인스타가 내용을 막아 이름조차 못 읽었으면 어느 가게인지 모르므로 선반입하지 않는다."""
    headers = {"Authorization": f"Bearer {login()['access_token']}"}

    def extract(*, url, text, **options):
        return {
            "draft": {"name": "이름 미확인", "source_url": url},
            "signals": {"fetched_source": "instagram_blocked", "has_url": True, "text_length": 0},
            "candidates": [],
            "seek_text": True,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)
    calls: list[str] = []
    monkeypatch.setattr(naver_place, "resolve", lambda place: (calls.append("resolve"), _venue())[1])

    created = client.post(
        "/api/place-analysis-jobs", headers=headers,
        json={"url": "https://www.instagram.com/p/CwarmBlocked/", "idempotency_key": "warm-blocked-1"},
    ).json()["job"]
    assert place_analysis_jobs._run_job(created["id"])

    job = client.get(f"/api/place-analysis-jobs/{created['id']}", headers=headers).json()["job"]
    assert job["result"]["seek_text"] is True
    assert calls == []  # 이름이 없으니 긁지 않는다


def test_only_two_warms_run_at_once(client, login, naver_on, monkeypatch):
    """공유가 한꺼번에 몰려도 선반입 스레드는 둘까지만 DB 연결을 쓴다(풀 5 보호)."""
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    owner = session["user"]["id"]
    job = _create_text_job(client, headers, "warm-slot-1")
    monkeypatch.setattr(naver_place, "resolve", lambda place: (calls.append("resolve"), _venue())[1])
    calls: list[str] = []
    # 두 자리를 미리 잡아 둔다 — 새 선반입은 자리가 없어 건너뛰고, 예전처럼 네이버를 긁지 않는다.
    assert app_main._VENUE_WARM_SLOTS.acquire(blocking=False)
    assert app_main._VENUE_WARM_SLOTS.acquire(blocking=False)
    try:
        saved = client.post(f"/api/place-analysis-jobs/{job['id']}/save", headers=headers, json=_place_payload())
        assert saved.status_code == 200
        assert calls == []
        assert _warmed(saved.json()["place"]["id"], owner) == {
            "photos": False, "menus": False, "hours": False,
        }
    finally:
        app_main._VENUE_WARM_SLOTS.release()
        app_main._VENUE_WARM_SLOTS.release()
    # 자리가 나면 다음 저장은 정상으로 선반입한다.
    client.post(f"/api/place-analysis-jobs/{job['id']}/save", headers=headers, json={**_place_payload(), "name": "성심당"})
    assert calls == ["resolve"]


def test_a_failed_warm_never_breaks_saving(client, login, naver_on, monkeypatch):
    """선반입이 터져도 저장 응답은 그대로 성공한다(부가 작업이 본 작업을 막지 않는다)."""
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    owner = session["user"]["id"]
    job = _create_text_job(client, headers, "warm-fail-1")

    def boom(place):
        raise RuntimeError("naver down")

    monkeypatch.setattr(naver_place, "resolve", boom)
    saved = client.post(f"/api/place-analysis-jobs/{job['id']}/save", headers=headers, json=_place_payload())
    assert saved.status_code == 200
    assert saved.json()["place"]["name"] == "성심당 본점"
    assert _warmed(saved.json()["place"]["id"], owner) == {"photos": False, "menus": False, "hours": False}
