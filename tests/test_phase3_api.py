"""3단계(재밌음·바이럴) 서버: 장소 1곳 공유·동적 OG·캘린더·친구·기록·메뉴 가격·테마·취향."""

from __future__ import annotations

import base64

from app import db


def _create(client, headers, **payload):
    response = client.post("/api/places", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _png_bytes() -> str:
    """1×1 PNG(사진 업로드 테스트용)."""
    return base64.b64encode(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
            "0000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082"
        )
    ).decode()


# --------------------------------------------------------------------------- #
# #20 장소 1곳 공유 · #26 방문 배지(동의 시)
# --------------------------------------------------------------------------- #
def test_share_single_place_hides_private_fields_until_allowed(client, login, bearer):
    headers = bearer(login("apple", "share-one")["access_token"])
    place = _create(
        client, headers, name="성수 팡도르", region="성수동", category="카페",
        tags=["데이트", "디저트"], note="창가 자리가 좋아요", rating=5,
        menus=[{"name": "팡도르", "price": 6500}, {"name": "아메리카노", "price": 4500}],
        lat=37.5445, lng=127.0557, coord_accuracy="manual",
    )
    client.patch(f"/api/places/{place['id']}", json={"visited": True, "visit_verdict": "love"}, headers=headers)

    first = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers)
    assert first.status_code == 201, first.text
    share = first.json()
    assert share["share_url"].endswith(f"/p/{share['slug']}")
    assert share["card_url"].endswith(f"/og/place/{share['slug']}/card.png")
    assert share["story_url"].endswith(f"/og/place/{share['slug']}/story.png")
    assert share["note"] is None and share["rating"] == 0
    assert share["visited"] is None and share["visit_verdict"] is None

    # 같은 범위로 다시 공유하면 링크가 바뀌지 않는다.
    again = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers)
    assert again.json()["slug"] == share["slug"]

    # 메모·방문 기록을 켜면 그때만 나간다(새 링크).
    open_share = client.post(
        f"/api/places/{place['id']}/share",
        json={"include_notes": True, "include_visits": True},
        headers=headers,
    ).json()
    assert open_share["slug"] != share["slug"]
    assert open_share["note"] == "창가 자리가 좋아요" and open_share["rating"] == 5
    assert open_share["visited"] is True and open_share["visit_verdict"] == "love"

    # 로그인 없이 열람할 수 있고, 남의 링크를 열면 열람 수가 오른다.
    public = client.get(f"/api/shared-places/{share['slug']}")
    assert public.status_code == 200, public.text
    assert public.json()["view_count"] == 1
    dumped = str(public.json())
    assert "owner_id" not in dumped and "us_" not in dumped

    page = client.get(f"/p/{share['slug']}")
    assert page.status_code == 200
    assert f"/og/place/{share['slug']}/card.png" in page.text
    assert "성수 팡도르" in page.text

    card = client.get(f"/og/place/{share['slug']}/card.png")
    assert card.status_code == 200
    assert card.headers["content-type"] == "image/png"
    assert card.content.startswith(b"\x89PNG")
    story = client.get(f"/og/place/{share['slug']}/story.png")
    assert story.status_code == 200 and story.content.startswith(b"\x89PNG")

    # 폐기하면 곧바로 404.
    assert client.delete(f"/api/shared-places/{share['slug']}", headers=headers).status_code == 200
    assert client.get(f"/api/shared-places/{share['slug']}").status_code == 404
    assert client.get(f"/p/{share['slug']}").status_code == 404


def test_share_single_place_requires_owner_and_valid_place(client, login, bearer):
    owner = bearer(login("apple", "share-owner")["access_token"])
    other = bearer(login("apple", "share-other")["access_token"])
    place = _create(client, owner, name="남의 가게", category="맛집")
    response = client.post(f"/api/places/{place['id']}/share", json={}, headers=other)
    assert response.status_code == 404
    assert client.post("/api/places/pl_missing/share", json={}, headers=owner).status_code == 404


def test_shared_collection_shows_visit_badges_only_when_owner_allows(client, login, bearer):
    headers = bearer(login("apple", "visit-badge")["access_token"])
    place = _create(client, headers, name="연남 또갈집", region="연남동", category="맛집")
    client.patch(f"/api/places/{place['id']}", json={"visited": True, "visit_verdict": "love"}, headers=headers)

    hidden = client.post(
        "/api/collections", json={"title": "기본 공유", "place_ids": [place["id"]]}, headers=headers
    ).json()
    assert hidden["include_visits"] is False
    assert hidden["items"][0]["visited"] is None

    shown = client.post(
        "/api/collections",
        json={"title": "방문 공유", "place_ids": [place["id"]], "include_visits": True},
        headers=headers,
    ).json()
    assert shown["include_visits"] is True
    assert shown["items"][0]["visited"] is True
    assert shown["items"][0]["visit_verdict"] == "love"


# --------------------------------------------------------------------------- #
# #22 동적 OG (코스)
# --------------------------------------------------------------------------- #
def test_collection_og_card_is_rendered_per_course(client, login, bearer):
    headers = bearer(login("apple", "og-course")["access_token"])
    place = _create(client, headers, name="어니언 성수", region="성수동", category="카페")
    collection = client.post(
        "/api/collections", json={"title": "성수 카페 투어", "place_ids": [place["id"]]}, headers=headers
    ).json()
    card = client.get(f"/og/collection/{collection['slug']}/card.png")
    assert card.status_code == 200
    assert card.content.startswith(b"\x89PNG")
    page = client.get(f"/m/{collection['slug']}")
    assert f"/og/collection/{collection['slug']}/card.png" in page.text
    # 없는 코스는 정적 카드로 넘어간다(미리보기가 비지 않게).
    missing = client.get("/og/collection/nope1234/card.png", follow_redirects=False)
    assert missing.status_code == 307


# --------------------------------------------------------------------------- #
# #24 약속 → 캘린더
# --------------------------------------------------------------------------- #
def test_party_calendar_ics(client, login, bearer):
    headers = bearer(login("apple", "party-ics")["access_token"])
    party = client.post(
        "/api/parties", json={"theme": "데이트", "meet_date": "2026-12-20", "end_date": "2026-12-21"},
        headers=headers,
    ).json()
    # 캘린더 파일은 참여한 사람만 받는다(제목·날짜가 담긴다).
    anonymous = client.get(f"/api/parties/{party['invite_code']}/calendar.ics")
    assert anonymous.status_code == 403
    response = client.get(f"/api/parties/{party['invite_code']}/calendar.ics", headers=headers)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/calendar")
    body = response.text
    assert "BEGIN:VCALENDAR" in body
    assert "DTSTART;VALUE=DATE:20261220" in body
    # 끝나는 날 다음 날이 DTEND다(종일 일정).
    assert "DTEND;VALUE=DATE:20261222" in body
    assert party["title"] in body

    nodate = client.post("/api/parties", json={"theme": "친구"}, headers=headers).json()
    missing = client.get(f"/api/parties/{nodate['invite_code']}/calendar.ics", headers=headers)
    assert missing.status_code == 400
    assert missing.json()["error"]["code"] == "no_meet_date"


def test_party_detail_exposes_revision_that_changes(client, login, bearer):
    headers = bearer(login("apple", "party-rev")["access_token"])
    party = client.post("/api/parties", json={"theme": "친구"}, headers=headers).json()
    first = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()["revision"]
    client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"name": "새 후보", "category": "카페"},
        headers=headers,
    )
    second = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()["revision"]
    assert first != second


# --------------------------------------------------------------------------- #
# #25 가벼운 친구
# --------------------------------------------------------------------------- #
def test_follow_shared_map_and_friend_feed(client, login, bearer):
    owner_headers = bearer(login("apple", "friend-owner", name="서우")["access_token"])
    viewer_headers = bearer(login("apple", "friend-viewer", name="민지")["access_token"])
    place = _create(client, owner_headers, name="성수 카페", region="성수동", category="카페")
    collection = client.post(
        "/api/collections", json={"title": "성수 카페 코스", "place_ids": [place["id"]]}, headers=owner_headers
    ).json()
    slug = collection["slug"]

    view = client.get(f"/api/collections/{slug}", headers=viewer_headers).json()
    assert view["following"] is False and view["mine"] is False
    # 공유 링크만으로는 만든 사람의 계정 식별자가 드러나지 않는다.
    assert "owner_id" not in str(view) and "us_" not in str(view)

    followed = client.post(f"/api/collections/{slug}/follow", headers=viewer_headers)
    assert followed.status_code == 200, followed.text
    assert followed.json()["following"] is True

    friends = client.get("/api/friends", headers=viewer_headers).json()
    assert friends["total"] == 1
    assert friends["items"][0]["name"] == "서우"
    assert friends["items"][0]["latest_slug"] == slug

    feed = client.get("/api/friends/feed", headers=viewer_headers).json()
    assert feed["total"] == 1
    assert feed["items"][0]["slug"] == slug

    # 내 지도는 따라갈 수 없다.
    mine = client.post(f"/api/collections/{slug}/follow", headers=owner_headers)
    assert mine.status_code == 400 and mine.json()["error"]["code"] == "self_follow"

    removed = client.delete(f"/api/collections/{slug}/follow", headers=viewer_headers).json()
    assert removed["following"] is False and removed["removed"] is True
    assert client.get("/api/friends", headers=viewer_headers).json()["total"] == 0


# --------------------------------------------------------------------------- #
# #19 나의 기록
# --------------------------------------------------------------------------- #
def test_records_aggregate_regions_categories_and_months(client, login, bearer):
    headers = bearer(login("apple", "records")["access_token"])
    first = _create(client, headers, name="성수 카페", region="성수동", category="카페")
    _create(client, headers, name="성수 베이커리", region="성수동", category="카페")
    third = _create(client, headers, name="연남 국수", region="연남동", category="맛집")
    client.patch(f"/api/places/{first['id']}", json={"visited": True, "visit_verdict": "love"}, headers=headers)
    client.patch(f"/api/places/{third['id']}", json={"visited": True, "visit_verdict": "ok"}, headers=headers)

    body = client.get("/api/records", headers=headers).json()
    assert body["totals"]["saved"] == 3
    assert body["totals"]["visited"] == 2
    assert body["totals"]["love"] == 1 and body["totals"]["again"] == 1
    assert body["top_regions"][0] == {"name": "성수동", "count": 2, "visited": 1}
    assert body["top_categories"][0]["name"] == "카페"
    assert sum(item["count"] for item in body["monthly_visits"]) == 2
    assert len(body["recent_visits"]) == 2
    assert "또 갈래요" in body["share_text"]


# --------------------------------------------------------------------------- #
# #55 메뉴·가격 검색
# --------------------------------------------------------------------------- #
def test_menu_search_highlights_and_filters_by_price(client, login, bearer):
    headers = bearer(login("apple", "menu-search")["access_token"])
    cheap = _create(
        client, headers, name="성수 팡도르", region="성수동", category="카페",
        menus=[{"name": "팡도르", "price": 4500}, {"name": "아메리카노", "price": 3000}],
    )
    pricey = _create(
        client, headers, name="성수 스테이크", region="성수동", category="맛집",
        menus=[{"name": "팡도르 스테이크", "price": 32000}, {"name": "와인", "price": 15000}],
    )

    found = client.get("/api/places", params={"q": "팡도르"}, headers=headers).json()
    ids = {item["id"] for item in found["items"]}
    assert ids == {cheap["id"], pricey["id"]}
    highlighted = next(item for item in found["items"] if item["id"] == cheap["id"])
    assert highlighted["menu_matches"][0]["name"] == "팡도르"
    assert highlighted["menu_matches"][0]["price_label"] == "4,500원"

    cheap_only = client.get("/api/places", params={"q": "팡도르", "max_price": 5000}, headers=headers).json()
    assert {item["id"] for item in cheap_only["items"]} == {cheap["id"]}
    assert cheap_only["matched"] == 1

    chip = client.get("/api/places", params={"price_filter": "under_5000"}, headers=headers).json()
    assert {item["id"] for item in chip["items"]} == {cheap["id"]}
    assert chip["filters"]["price"] == "5천원 이하"

    menu_only = client.get("/api/places", params={"q": "팡도르", "menu_only": "true"}, headers=headers).json()
    assert {item["id"] for item in menu_only["items"]} == {cheap["id"], pricey["id"]}
    no_menu = client.get("/api/places", params={"q": "성수", "menu_only": "true"}, headers=headers).json()
    assert no_menu["items"] == []


# --------------------------------------------------------------------------- #
# #29 계절 테마 · #57 또 갈래요 취향 · #48 발견
# --------------------------------------------------------------------------- #
def test_themes_list_and_theme_places(client, login, bearer):
    headers = bearer(login("apple", "themes")["access_token"])
    date_place = _create(
        client, headers, name="성수 로맨틱 카페", region="성수동", category="카페", tags=["데이트", "야경"]
    )
    _create(client, headers, name="연남 국수", region="연남동", category="맛집")

    themes = client.get("/api/themes", params={"month": 12}).json()
    assert themes["month"] == 12
    ids = [theme["id"] for theme in themes["themes"]]
    assert ids[0] == "winter-date"  # 12월 테마가 맨 앞
    assert "year-end" in ids

    detail = client.get("/api/themes/winter-date", headers=headers).json()
    assert detail["title"] == "겨울 데이트"
    assert date_place["id"] in {item["id"] for item in detail["items"]}
    assert all(item["source"] == "saved" for item in detail["items"])

    assert client.get("/api/themes/nope", headers=headers).status_code == 404


def test_taste_recommendation_uses_love_tags(client, login, bearer):
    headers = bearer(login("apple", "taste")["access_token"])
    loved = _create(client, headers, name="또 갈 카페", region="성수동", category="카페", tags=["데이트", "분위기"])
    candidate = _create(client, headers, name="새 데이트 카페", region="성수동", category="카페", tags=["데이트"])
    _create(client, headers, name="무관한 곳", region="연남동", category="맛집")
    client.patch(f"/api/places/{loved['id']}", json={"visited": True, "visit_verdict": "love"}, headers=headers)

    body = client.get("/api/recommendations/taste", headers=headers).json()
    assert body["profile"]["loved_count"] == 1
    assert "데이트" in body["profile"]["tags"]
    ids = [item["place"]["id"] for item in body["items"]]
    assert ids == [candidate["id"]]
    assert "또 갈래요" in body["items"][0]["reason"]

    empty = client.get("/api/recommendations/taste", headers=bearer(login("apple", "taste-empty")["access_token"])).json()
    assert empty["items"] == [] and empty["message"]


def test_discover_feed_returns_sections(client, login, bearer):
    headers = bearer(login("apple", "discover")["access_token"])
    _create(client, headers, name="성수 카페", region="성수동", category="카페", tags=["데이트"])
    body = client.get("/api/discover", params={"lat": 37.5445, "lng": 127.0557}, headers=headers).json()
    for key in ("themes", "hot", "new", "nearby", "taste", "friends", "taste_profile", "friend_count"):
        assert key in body
    assert len(body["themes"]) >= 1
    # 좌표를 하나만 주면 400.
    assert client.get("/api/discover", params={"lat": 37.5}, headers=headers).status_code == 400


# --------------------------------------------------------------------------- #
# DB 단위: 공유 장소 스냅숏·친구·기록
# --------------------------------------------------------------------------- #
def test_db_place_share_snapshot_keeps_owner_scoped(client, login, bearer):
    user = login("apple", "db-share")
    headers = bearer(user["access_token"])
    place = _create(client, headers, name="스냅숏 가게", region="성수동", menus=[{"name": "라떼", "price": 5000}])
    share = db.create_place_share(
        owner_id=user["user"]["id"], place=db.get_place(place["id"], owner_id=user["user"]["id"])
    )
    # 공유 뒤 장소 이름을 바꿔도 링크의 이름은 그대로다(보낸 카드가 바뀌지 않게).
    client.patch(f"/api/places/{place['id']}", json={"name": "이름 바뀐 가게"}, headers=headers)
    assert db.get_place_share(share["slug"])["name"] == "스냅숏 가게"
    assert db.list_place_share_ids(user["user"]["id"]) == {place["id"]}
    # 남의 계정으로는 폐기할 수 없다.
    other = login("apple", "db-share-other")
    assert db.delete_place_share(share["slug"], other["user"]["id"]) is False
    assert db.delete_place_share(share["slug"], user["user"]["id"]) is True

def test_existing_database_gains_include_visits_column(tmp_path, monkeypatch):
    """이미 있던 DB(칼럼 없음)도 서버가 뜰 때 마이그레이션된다(운영 Render 배포 대비)."""
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "old.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    db.init_db(seed=False)
    with db.get_conn() as conn:
        try:
            conn.execute("ALTER TABLE shared_collections DROP COLUMN include_visits")
        except Exception:  # SQLite 3.35 미만이면 생략
            return
    db.init_db(seed=False)
    with db.get_conn() as conn:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(shared_collections)").fetchall()}
        assert "include_visits" in columns
        # 새 테이블도 그대로 만들어진다.
        tables = {row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()}
        assert {"place_shares", "follows"} <= tables

def test_account_delete_revokes_place_share_and_follows(client, login, bearer):
    """계정을 지우면 장소 공유 링크·친구 관계도 함께 사라진다(남은 정보 노출 방지)."""
    owner = login("apple", "cleanup-owner")
    viewer = login("apple", "cleanup-viewer")
    owner_headers = bearer(owner["access_token"])
    viewer_headers = bearer(viewer["access_token"])
    place = _create(client, owner_headers, name="지울 가게", category="카페")
    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=owner_headers).json()
    collection = client.post(
        "/api/collections", json={"title": "지울 코스", "place_ids": [place["id"]]}, headers=owner_headers
    ).json()
    assert client.post(f"/api/collections/{collection['slug']}/follow", headers=viewer_headers).status_code == 200

    assert client.delete(f"/api/shared-places/{share['slug']}", headers=owner_headers).status_code == 200
    # 공유를 먼저 폐기하면 404. 계정 삭제 시나리오는 새 공유로 확인한다.
    second = client.post(f"/api/places/{place['id']}/share", json={}, headers=owner_headers).json()

    assert client.delete("/api/auth/me", headers=owner_headers).status_code == 200
    assert client.get(f"/api/shared-places/{second['slug']}").status_code == 404
    assert client.get(f"/p/{second['slug']}").status_code == 404
    assert client.get("/api/friends", headers=viewer_headers).json()["total"] == 0
