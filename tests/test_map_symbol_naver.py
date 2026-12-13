"""지도 이름표 → 네이버 플레이스 폴백 (2026-12-13).

서우 님 제보: "아직도 한정식 백반 이러면서 안 나오는 곳 겁나 많은데?"
공공 상가데이터에 이름표의 가게가 없으면 `map-symbol`이 `place: null`로 끝나, 앱 카드에
이름·사진·메뉴가 통째로 비었다(실서버 실측: 대전 이름표 27%). 이제 이름표(상호) + 좌표로
네이버 플레이스를 바로 찾아 이름·주소·업종·사진·메뉴를 채운다.
"""

from __future__ import annotations

import pytest

from app.services import categories, naver_place

NAVER_ID = "1853772115"
ADDRESS = "대전 서구 둔산로123번길 21 1층 107호"


def _venue() -> dict:
    return {
        "place_id": NAVER_ID,
        "name": "담온식당",
        "category": "한식",
        "road_address": ADDRESS,
        "address": "대전 서구 둔산동",
        "latitude": 36.3523,
        "longitude": 127.3871,
        "phone": "042-123-4567",
        "source_url": f"https://m.place.naver.com/restaurant/{NAVER_ID}/home",
        "photos": {
            "place_id": NAVER_ID,
            "source_url": f"https://m.place.naver.com/restaurant/{NAVER_ID}/home",
            "items": [
                {"url": "https://search.pstatic.net/common/?src=a.jpg", "width": 600, "height": 400},
                {"url": "https://search.pstatic.net/common/?src=b.jpg", "width": 600, "height": 400},
            ],
            "total": 6,
        },
        "menus": {
            "items": [
                {"name": "한정식", "price": 12000, "price_text": "12,000원"},
                {"name": "제육볶음", "price_text": "시가"},
            ],
            "updated_at": "26.12.01",
            "source_url": f"https://m.place.naver.com/restaurant/{NAVER_ID}/home",
        },
        "hours": None,
    }


@pytest.fixture()
def naver_on(monkeypatch):
    """네이버를 켜고, 이름표 조회만 대역으로 바꾼다(네트워크 없이)."""
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    monkeypatch.setattr(naver_place, "blocked", lambda: False)
    calls: list[tuple[str, float, float]] = []

    def lookup_label(caption, latitude, longitude):
        calls.append((caption, latitude, longitude))
        return _venue()

    monkeypatch.setattr(naver_place, "lookup_label", lookup_label)
    return calls


def _hdr(login, bearer):
    return bearer(login()["access_token"])


def test_symbol_without_public_record_uses_naver_place(client, login, bearer, naver_on, monkeypatch, tmp_path):
    """공공자료에 없는 이름표도 네이버에서 찾아 이름·주소·업종·사진·메뉴를 보여 준다."""
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "none.sqlite"))
    # 사진·메뉴는 방금 받은 네이버 자료를 캐시에서 꺼내므로 resolve를 다시 부르면 안 된다.
    monkeypatch.setattr(
        naver_place, "resolve", lambda place: pytest.fail("이름표 조회 뒤 네이버를 다시 불렀어요.")
    )
    headers = _hdr(login, bearer)
    tap = {"q": "담온식당", "lat": 36.3523, "lng": 127.3871}
    reply = client.get("/api/places/map-symbol", params={**tap, "include_photo": "true", "include_menu": "true"}, headers=headers)
    assert reply.status_code == 200, reply.text
    body = reply.json()
    place = body["place"]
    assert place["name"] == "담온식당"
    assert place["address"] == ADDRESS
    assert place["category"] == "맛집"
    assert place["provider_category"] == "한식"
    assert place["phone"] == "042-123-4567"
    # 사진은 서명 경로로, 메뉴는 가격 있는 항목만 준다.
    assert body["photo_path"].startswith("/venue-photos/")
    assert [menu["name"] for menu in body["venue_menu"]["menus"]] == ["한정식"]
    assert naver_on == [("담온식당", 36.3523, 127.3871)]


def test_symbol_prefers_naver_over_public_record(client, login, bearer, naver_on, monkeypatch, tmp_path):
    """공공자료와 네이버가 둘 다 있으면, 사진·메뉴를 가진 네이버 상호·주소를 쓴다."""
    import sqlite3
    from contextlib import closing

    filename = tmp_path / "venues.sqlite"
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(filename))
    with closing(sqlite3.connect(filename)) as conn, conn:
        conn.execute(
            "CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
            "phone TEXT, source TEXT, lat REAL, lng REAL)"
        )
        conn.execute(
            "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ("담온식당", "담온식당", "대전 서구 둔산로 123", "백반/한정식", None, "shops", 36.3523, 127.3871),
        )
    place = client.get("/api/places/map-symbol", params={"q": "담온식당", "lat": 36.3523, "lng": 127.3871},
                       headers=_hdr(login, bearer)).json()["place"]
    assert place["address"] == ADDRESS
    assert place["provider_category"] == "한식"


def test_symbol_keeps_public_record_when_naver_has_nothing(client, login, bearer, monkeypatch, tmp_path):
    """네이버에서 못 찾으면 공공자료 기록으로 그대로 답한다(지금까지의 동작)."""
    import sqlite3
    from contextlib import closing

    filename = tmp_path / "venues.sqlite"
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(filename))
    with closing(sqlite3.connect(filename)) as conn, conn:
        conn.execute(
            "CREATE TABLE venues (name_key TEXT, name TEXT, address TEXT, category TEXT, "
            "phone TEXT, source TEXT, lat REAL, lng REAL)"
        )
        conn.execute(
            "INSERT INTO venues VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            ("가화한정식", "가화한정식", "대전 서구 만년로67번길 18-9", "백반/한정식", None, "shops", 36.35, 127.38),
        )
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "1")
    monkeypatch.setattr(naver_place, "enabled", lambda: True)
    monkeypatch.setattr(naver_place, "blocked", lambda: False)
    monkeypatch.setattr(naver_place, "lookup_label", lambda *args, **kwargs: None)
    body = client.get("/api/places/map-symbol", params={"q": "가화한정식", "lat": 36.35, "lng": 127.38},
                      headers=_hdr(login, bearer)).json()
    assert body["place"]["name"] == "가화한정식"
    assert body["place"]["category"] == "맛집"
    assert body["place"]["source_url"]


def test_symbol_without_any_record_stays_empty(client, login, bearer, monkeypatch, tmp_path):
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "none.sqlite"))
    assert client.get("/api/places/map-symbol", params={"q": "없는가게", "lat": 36.35, "lng": 127.38},
                      headers=_hdr(login, bearer)).json() == {
        "place": None, "saved": None, "photo_path": None, "attribution": None,
    }


def test_saving_naver_symbol_keeps_category_and_naver_id(client, login, bearer, naver_on, monkeypatch, tmp_path):
    """이름표에서 담은 가게는 `맛집`으로, 사진·메뉴는 네이버 id로 바로 찾을 수 있게 저장된다."""
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "none.sqlite"))
    headers = _hdr(login, bearer)
    tap = {"q": "담온식당", "lat": 36.3523, "lng": 127.3871}
    reply = client.post("/api/places/map-symbol", json={
        **tap, "name": "담온식당", "address": ADDRESS,
    }, headers=headers)
    assert reply.status_code == 200, reply.text
    place = reply.json()["place"]
    assert place["category"] == "맛집"
    assert place["canonical_place_key"] == f"naver:{NAVER_ID}"

    # 같은 좌표의 이름표를 다시 눌러도(주소 표기가 같으면) 저장된다.
    again = client.post("/api/places/map-symbol", json={**tap, "name": "담온식당", "address": ADDRESS}, headers=headers)
    assert again.status_code == 200 and again.json()["created"] is False


def test_symbol_memo_does_not_carry_another_users_owner(client, login, bearer, naver_on, monkeypatch, tmp_path):
    """10분 메모를 다른 사용자가 써도 저장은 **지금 사용자** 계정으로 된다."""
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "none.sqlite"))
    monkeypatch.setenv("PINMAP_SYMBOL_MEMO_SECONDS", "600")
    first = _hdr(login, bearer)
    second = _hdr(login, bearer)
    tap = {"q": "담온식당", "lat": 36.3523, "lng": 127.3871}
    assert client.get("/api/places/map-symbol", params=tap, headers=first).json()["place"]
    reply = client.post("/api/places/map-symbol", json={**tap, "name": "담온식당", "address": ADDRESS}, headers=second)
    assert reply.status_code == 200, reply.text
    assert client.get("/api/places", headers=second).json()["total"] == 1
    assert client.get("/api/places", headers=first).json()["total"] == 0


def test_saving_symbol_with_changed_address_is_rejected(client, login, bearer, naver_on, monkeypatch, tmp_path):
    monkeypatch.setenv("PUBLIC_VENUES_PATH", str(tmp_path / "none.sqlite"))
    reply = client.post("/api/places/map-symbol", json={
        "q": "담온식당", "lat": 36.3523, "lng": 127.3871, "name": "담온식당", "address": "다른 주소",
    }, headers=_hdr(login, bearer))
    assert reply.status_code == 409


def test_naver_category_maps_to_food_group():
    assert categories.group_from_category("한식") == "맛집"
    assert categories.group_from_category("한정식") == "맛집"
    assert categories.group_from_category("백반/한정식") == "맛집"


def test_search_queries_shorten_long_brand_names():
    queries = naver_place._search_queries("찜의정석돼지김치찜")
    assert queries[0] == "찜의정석돼지김치찜"
    assert "찜의정석" in queries
    # 짧은 이름은 굳이 줄이지 않는다.
    assert naver_place._search_queries("수라정") == ["수라정"]


def test_name_score_accepts_brand_prefix_without_space():
    assert naver_place._name_score("찜의정석돼지김치찜", "찜의정석") > 0
    # 띄어 쓴 다른 낱말이 붙으면 다른 가게일 수 있어 붙이지 않는다(`성심당` ↔ `성심당 우동야`).
    assert naver_place._name_score("성심당", "성심당 우동야") == 0
