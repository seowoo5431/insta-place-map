"""상세 묶음(`/venue-bundle`)·지도 선반입(`/venue-bundles`)·짧은 메모리 캐시 회귀(2026-12-13).

서우 님: "사진·메뉴가 초스피드로 떠야 한다". 실서버에서 히트인데도 0.9초 걸리던 까닭은
사진·메뉴·영업시간 세 요청이 각각 인증·장소 조회로 원격 DB(서울)를 왕복했기 때문이다.
여기서는 ① 한 요청에 세 구역을 주는지 ② 캐시에 없는 곳만 골라 선반입하는지
③ 인증·장소 행 메모리 캐시가 (켜졌을 때) DB 왕복을 줄이고 수정·삭제에 바로 비워지는지를 고정한다.
"""

from __future__ import annotations

import pytest

from app import db
from app import main as app_main
from app.services import naver_place

PLACE = {
    "name": "레시피",
    "address": "대전 대덕구 계족로489번길 84",
    "lat": 36.35558,
    "lng": 127.428109,
    "coord_accuracy": "exact",
    "category": "카페",
}


SOURCE = "https://m.place.naver.com/restaurant/16054749/home"
PHOTO = (
    "https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2F2026%2Fbusiness.jpg"
    "&type=f640_480"
)


def _venue_payload() -> dict:
    """`naver_place.resolve()`가 돌려주는 모양(파서 자체는 test_naver_place.py가 검사한다)."""
    return {
        "place_id": "16054749",
        "photos": {
            "items": [{"url": PHOTO, "width": 3784, "height": 2498}],
            "total": 1,
            "source_url": SOURCE,
            "place_id": "16054749",
        },
        "menus": {
            "items": [{"name": "쌀소금빵", "price": 2600, "price_text": "2,600원", "description": "쫄깃한 쌀가루 반죽"}],
            "source_url": SOURCE,
            "updated_at": "26.11.22",
        },
        "hours": {
            "periods": [{"open_day": 1, "open_minute": 600, "close_day": 1, "close_minute": 1200}],
            "weekday_descriptions": ["월요일 10:00 - 20:00", "수요일 정기휴무"],
        },
    }


@pytest.fixture()
def naver_on(monkeypatch):
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    naver_place.reset_block()
    naver_place.clear_image_cache()
    app_main.forget_place_memo()
    yield
    naver_place.reset_block()
    naver_place.clear_image_cache()
    app_main.forget_place_memo()


def _venue(monkeypatch) -> dict:
    return _venue_payload()


def test_bundle_returns_photos_menu_hours_in_one_request(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    calls: list[str] = []

    def resolve(place):
        calls.append("resolve")
        return venue

    monkeypatch.setattr(naver_place, "resolve", resolve)
    saved = client.post("/api/places", json=PLACE).json()

    bundle = client.get(f"/api/places/{saved['id']}/venue-bundle").json()
    assert bundle["place_id"] == saved["id"]
    assert len(bundle["venue_photos"]["photos"]) == 1
    assert bundle["venue_photos"]["photos"][0]["url"].startswith("https://search.pstatic.net/common/?")
    # 카드용 400px 썸네일을 함께 준다(같은 사진, 작은 바이트).
    assert "type=f400_300" in bundle["venue_photos"]["photos"][0]["thumb"]
    assert bundle["venue_menu"]["menus"][0]["name"] == "쌀소금빵"
    assert bundle["opening_hours"]["source"] == "naver_place"
    assert bundle["photo_path"].startswith("/venue-photos/naver-16054749_")
    assert bundle["attribution"]["provider"] == "naver"
    assert bundle["ready"] is True and bundle["pending"] == []
    assert len(calls) == 1  # 한 요청에 네이버 1회

    # 두 번째 열기는 DB 캐시로 답한다(제공처를 다시 부르지 않는다).
    def boom(place):
        raise AssertionError("캐시가 있는데 네이버를 다시 불렀다")

    monkeypatch.setattr(naver_place, "resolve", boom)
    again = client.get(f"/api/places/{saved['id']}/venue-bundle").json()
    assert again["venue_photos"] == bundle["venue_photos"]
    assert again["venue_menu"] == bundle["venue_menu"]


def test_bundle_404_for_other_users_place(empty_client, naver_on, monkeypatch):
    saved = empty_client.post("/api/places", json=PLACE).json()
    other = empty_client.post("/api/auth/guest", json={"display_name": "다른 사람"}).json()["access_token"]
    response = empty_client.get(
        f"/api/places/{saved['id']}/venue-bundle", headers={"Authorization": f"Bearer {other}"},
    )
    assert response.status_code == 404


def test_bundle_batch_returns_cached_and_warms_the_rest(client, naver_on, monkeypatch):
    venue = _venue(monkeypatch)
    # 저장 직후 선반입(2026-12-12)은 따로 검사한다 — 여기서는 빈 캐시에서 시작한다.
    monkeypatch.setattr(app_main, "_schedule_naver_prefetch", lambda *args, **kwargs: None)
    monkeypatch.setattr(naver_place, "resolve", lambda place: venue)
    warm = client.post("/api/places", json=PLACE).json()
    cold = client.post("/api/places", json={**PLACE, "name": "카페온도", "address": "대전 유성구 반석로11번길 31"}).json()

    # 한 곳만 먼저 데운다.
    client.get(f"/api/places/{warm['id']}/venue-bundle")

    body = client.post("/api/places/venue-bundles", json={"place_ids": [warm["id"], cold["id"]]}).json()
    assert body["items"][warm["id"]]["ready"] is True
    assert body["items"][warm["id"]]["venue_photos"]["photos"]
    # 캐시에 없는 곳은 즉시 응답에서 비어 있고 `pending`에 들어간다.
    assert body["pending"] == [cold["id"]]
    assert body["items"][cold["id"]]["ready"] is False

    # 응답이 나간 뒤 백그라운드 선반입이 돌아 다음 요청에는 준비돼 있다(TestClient는 백그라운드를 기다린다).
    after = client.post("/api/places/venue-bundles", json={"place_ids": [cold["id"]]}).json()
    assert after["pending"] == []
    assert after["items"][cold["id"]]["ready"] is True


def test_bundle_batch_keeps_place_rows_for_the_next_tap(client, naver_on, monkeypatch):
    """배치가 읽은 장소 행을 메모리에 담아, 곧바로 핀을 눌러도 장소 조회를 다시 하지 않는다."""
    monkeypatch.setenv("PINMAP_PLACE_MEMO_SECONDS", "60")
    app_main.forget_place_memo()
    monkeypatch.setattr(app_main, "_schedule_naver_prefetch", lambda *args, **kwargs: None)
    monkeypatch.setattr(naver_place, "resolve", lambda place: _venue_payload())
    saved = client.post("/api/places", json=PLACE).json()
    client.post("/api/places/venue-bundles", json={"place_ids": [saved["id"]]})

    owner = login_owner(client)
    assert app_main._place_memo_get(saved["id"], owner) is not None
    # 배치 뒤 번들을 열어도 장소 조회(DB)를 다시 하지 않는다.
    calls: list[str] = []
    original = db.get_place

    def counting(place_id, owner_id=None):
        calls.append(place_id)
        return original(place_id, owner_id=owner_id)

    monkeypatch.setattr(db, "get_place", counting)
    assert client.get(f"/api/places/{saved['id']}/venue-bundle").status_code == 200
    assert calls == []


def test_bundle_batch_never_calls_google_for_hours(client, naver_on, monkeypatch):
    from app.services import venue_hours

    no_hours = {**_venue_payload(), "hours": None}
    monkeypatch.setattr(naver_place, "resolve", lambda place: no_hours)
    saved = client.post("/api/places", json=PLACE).json()
    # 네이버 영업시간이 없는 가게 — 선반입이 Google(제공처)을 부르면 실패한다.
    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "google-key")
    monkeypatch.setattr(venue_hours, "lookup_hours", lambda *_a, **_k: pytest.fail("선반입이 Google을 불렀다"))

    body = client.post("/api/places/venue-bundles", json={"place_ids": [saved["id"]]}).json()
    assert body["items"][saved["id"]]["opening_hours"] is None


def test_auth_cache_skips_db_until_account_changes(client, monkeypatch):
    """인증 캐시(켰을 때): 두 번째 요청은 계정을 다시 읽지 않는다. 삭제하면 바로 401."""
    from app.main import reset_rate_limits

    reset_rate_limits()
    monkeypatch.setenv("PINMAP_AUTH_CACHE_SECONDS", "30")
    login = client.post("/api/auth/guest", json={"display_name": "캐시"}).json()
    token = login["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    calls: list[str] = []

    original = db.get_user_with_referral

    def counting(user_id):
        calls.append(user_id)
        return original(user_id)

    monkeypatch.setattr(db, "get_user_with_referral", counting)
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert len(calls) == 1

    # 계정을 지우면 캐시도 비워 바로 401(삭제 뒤 확인이 15초 늦지 않게).
    assert client.delete("/api/auth/me", headers=headers).status_code == 200
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_place_memo_is_dropped_when_place_changes(client, naver_on, monkeypatch):
    """장소 메모리 캐시: 이름을 고치면 다음 요청은 고친 값을 본다(옛 값이 남지 않는다)."""
    monkeypatch.setenv("PINMAP_PLACE_MEMO_SECONDS", "60")
    app_main.forget_place_memo()
    monkeypatch.setattr(naver_place, "resolve", lambda place: None)
    saved = client.post("/api/places", json=PLACE).json()

    assert client.get(f"/api/places/{saved['id']}/venue-bundle").status_code == 200
    assert app_main._place_memo_get(saved["id"], login_owner(client)) is not None

    client.patch(f"/api/places/{saved['id']}", json={"name": "레시피제과"})
    assert app_main._place_memo_get(saved["id"], login_owner(client)) is None


def login_owner(client) -> str | None:
    """테스트 클라이언트가 쓰는 계정 id(익명 체험 범위면 None)."""
    return client.get("/api/auth/me").json()["user"]["id"] if client.get("/api/auth/me").status_code == 200 else None


def test_thumbnail_sized_uses_smaller_naver_type():
    url = "https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2Fa.jpg&type=f640_480"
    assert naver_place.thumbnail_sized(url, 400).endswith("type=f400_300")
    assert naver_place.thumbnail_sized(url, 320).endswith("type=f320_240")
    # 640 이상은 원래 썸네일 그대로(상세 갤러리).
    assert naver_place.thumbnail_sized(url, 800) == url
    # 원본 주소를 주면 썸네일로 감싼 뒤 요청 폭에 맞는 종류를 고른다.
    original = "https://ldb-phinf.pstatic.net/2026/a.jpg"
    assert naver_place.thumbnail_sized(original, 400).endswith("type=f400_300")
    assert naver_place.thumbnail_sized(original, 800).endswith("type=f640_480")


def test_user_memo_skips_db_even_when_token_cache_is_off(client, monkeypatch):
    """계정 행 메모(2026-12-14): 토큰 캐시가 꺼진 운영에서도 두 번째 요청은 계정을 다시 읽지 않는다.

    실서버 실측에서 토큰이 같아도 요청마다 `users` 조회가 붙어 0.29초가 더 들었다
    (Render 대시보드에서 토큰 캐시를 끈 상태). 계정 id 기준 메모가 그 왕복을 없앤다.
    """
    from app.main import reset_rate_limits

    reset_rate_limits()
    monkeypatch.setenv("PINMAP_AUTH_CACHE_SECONDS", "0")
    monkeypatch.setenv("PINMAP_USER_MEMO_SECONDS", "30")
    login = client.post("/api/auth/guest", json={"display_name": "메모"}).json()
    headers = {"Authorization": f"Bearer {login['access_token']}"}
    calls: list[str] = []

    original = db.get_user_with_referral

    def counting(user_id):
        calls.append(user_id)
        return original(user_id)

    monkeypatch.setattr(db, "get_user_with_referral", counting)
    assert client.get("/api/meta", headers=headers).status_code == 200
    assert client.get("/api/places", headers=headers).status_code == 200
    assert client.get("/api/folders", headers=headers).status_code == 200
    # 첫 요청에서 한 번만 계정을 읽는다(토큰 캐시는 꺼져 있다).
    assert len(calls) == 1

    # 다른 토큰(같은 계정)으로 와도 계정 id 메모를 쓴다.
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert len(calls) == 1

    # 계정을 지우면 메모도 비워 바로 401(삭제 확인이 15초 늦지 않게).
    assert client.delete("/api/auth/me", headers=headers).status_code == 200
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_folder_list_reads_each_table_once(client, monkeypatch):
    """폴더 목록(2026-12-14): 폴더 수만큼 DB를 되풀이하지 않는다.

    예전에는 폴더마다 역할·장소·사진·멤버 수를 따로 조회해 폴더 4개에 원격 왕복이 13번
    (실서버 1.7~2.3초)이었다. 이제 폴더 수와 상관없이 한 번씩만 묻는다.
    """
    from app import main as main_module

    folders = [client.post("/api/folders", json={"title": f"폴더{i}"}).json() for i in range(4)]
    places = [client.post("/api/places", json={**PLACE, "name": f"가게{i}", "address": f"대전 대덕구 {i}로"}).json()
              for i in range(3)]
    client.post(f"/api/folders/{folders[0]['id']}/places", json={"place_id": places[0]["id"]})

    calls: list[str] = []
    original = main_module.db.folder_role

    def counting(collection_id, user_id):
        calls.append(collection_id)
        return original(collection_id, user_id)

    monkeypatch.setattr(main_module.db, "folder_role", counting)
    body = client.get("/api/folders").json()
    assert body["total"] == 4
    # 폴더마다 역할을 다시 묻지 않는다(`collections_overview`가 한 번에 모은다).
    assert calls == []
    first = next(item for item in body["items"] if item["id"] == folders[0]["id"])
    assert first["place_count"] == 1
    assert first["is_owner"] is True
    assert [item["name"] for item in first["items"]] == ["가게0"]
    assert first["preview_photos"] == []
    assert first["member_count"] == 0
