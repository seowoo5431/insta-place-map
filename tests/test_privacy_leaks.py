"""프라이버시 감사(2026-12-06) 회귀 테스트 — 4가지 역할로 응답을 확인한다.

역할
1. 소유자(owner): 내 지도는 메모·별점·방문 기록·사진 설명까지 그대로 보여야 한다.
2. 로그인한 다른 사람: 발견·추천·공유·파티 응답에 남의 개인 기록이 없어야 한다.
3. 비로그인 방문자: 같은 기준(더 엄격하게) 적용.
4. 참여한 파티 멤버: 파티의 모임 정보는 보이되, 남의 장소 기록은 여전히 비공개.

비밀 표식(고유 문자열)을 넣고 응답 본문에서 그대로 찾는 방식이라, 필드 이름이 바뀌어도
값이 새면 잡힌다.
"""

from __future__ import annotations

import json

import pytest

SECRETS = {
    "note": "내_개인메모_비밀",
    "visit_note": "방문후기_비밀",
    "source_text": "붙여넣은_원문_비밀",
    "caption1": "사진설명_비밀1",
    "caption2": "사진설명_비밀2",
    "memo": "모임메모_비밀",
    "item_note": "후보메모_비밀",
}

# 파티 제목은 비멤버 미리보기에도 보이는 값이라 비밀 목록에 넣지 않는다.
PARTY_TITLE = "파티제목_확인용"

PRIVATE_PLACE_KEYS = (
    "note", "rating", "visit_note", "visit_verdict", "visited", "visited_at", "status",
    "source_text", "source_url", "source_photo_url", "ai_summary",
)

SHARED_PLACE = {
    "name": "비밀테스트카페",
    "region": "성수동",
    "address": "서울 성동구 아차산로9길 8",
    "category": "카페",
    "lat": 37.5445,
    "lng": 127.0557,
}


def _auth(login_result) -> dict[str, str]:
    return {"Authorization": f"Bearer {login_result['access_token']}"}


def _assert_no_secrets(payload) -> None:
    text = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
    leaked = [name for name, value in SECRETS.items() if value in text]
    assert leaked == [], f"비밀 값이 응답에 나갔다: {leaked}"


def _secret_place(client, headers, *, name: str = SHARED_PLACE["name"], captions=("사진설명_비밀1", "사진설명_비밀2")):
    """메모·별점·방문 후기·붙여넣은 원문·사진 설명이 모두 들어간 장소를 하나 만든다."""
    response = client.post(
        "/api/places",
        json={
            **SHARED_PLACE,
            "name": name,
            "note": SECRETS["note"],
            "rating": 5,
            "status": "visited",
            "visit_verdict": "love",
            "visit_note": SECRETS["visit_note"],
            "source_url": "https://www.instagram.com/p/secret-post/",
            "source_text": SECRETS["source_text"],
            "summary": "공개해도 되는 한 줄 소개",
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    place = response.json()
    # 방문 후기·'또 갈래요'는 방문 기록 API로 넣는다(만든 응답에는 아직 없다).
    client.patch(
        f"/api/places/{place['id']}",
        json={"visited": True, "visit_note": SECRETS["visit_note"], "visit_verdict": "love"},
        headers=headers,
    )
    for caption in captions:
        photo = client.post(
            f"/api/places/{place['id']}/photos",
            json={"data_base64": _png_base64(), "caption": caption},
            headers=headers,
        )
        assert photo.status_code in (200, 201), photo.text
    return client.get(f"/api/places/{place['id']}", headers=headers).json()


def _png_base64() -> str:
    # 1x1 투명 PNG
    return (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=="
    )


def _saved(login) -> dict:
    return login()


# --------------------------------------------------------------------------- #
# 1) 발견·추천 — 남의 개인 기록 없음, 내 지도는 그대로
# --------------------------------------------------------------------------- #
def test_discover_strips_other_peoples_private_records(client, login):
    first = _auth(login("apple", "privacy-a"))
    second = _auth(login("apple", "privacy-b"))
    _secret_place(client, first)
    _secret_place(client, second)

    viewer = _auth(login("apple", "privacy-viewer"))
    feed = client.get("/api/discover", headers=viewer)
    assert feed.status_code == 200, feed.text
    body = feed.json()
    cards = body["hot"] + body["new"]
    if cards:
        assert cards[0]["name"] == SHARED_PLACE["name"]
        for key in PRIVATE_PLACE_KEYS:
            assert key not in cards[0], f"발견 카드에 {key} 가 남았다"
        assert cards[0]["photos"] == []


def test_theme_and_taste_feeds_strip_private_records(client, login):
    first = _auth(login("apple", "privacy-theme-a"))
    second = _auth(login("apple", "privacy-theme-b"))
    _secret_place(client, first)
    _secret_place(client, second)

    viewer = login("apple", "privacy-theme-viewer")
    headers = _auth(viewer)
    theme_id = client.get("/api/discover", headers=headers).json()["themes"][0]["id"]
    theme = client.get(f"/api/themes/{theme_id}", headers=headers)
    assert theme.status_code == 200, theme.text
    for item in theme.json()["items"]:
        for key in PRIVATE_PLACE_KEYS:
            assert key not in item, f"테마 카드에 {key} 가 남았다"
    taste = client.get("/api/recommendations/taste", headers=headers)
    assert taste.status_code == 200
    for entry in taste.json()["items"]:
        for key in PRIVATE_PLACE_KEYS:
            assert key not in entry["place"], f"취향 추천에 {key} 가 남았다"


def test_owner_still_sees_own_private_records(client, login):
    owner = login("apple", "privacy-owner")
    headers = _auth(owner)
    place = _secret_place(client, headers)
    assert place["note"] == SECRETS["note"]
    assert place["visit_note"] == SECRETS["visit_note"]
    assert place["source_text"] == SECRETS["source_text"]
    assert sorted(photo["caption"] for photo in place["photos"]) == sorted([SECRETS["caption1"], SECRETS["caption2"]])
    mine = client.get("/api/places?limit=100", headers=headers).json()["items"]
    assert any(item["note"] == SECRETS["note"] for item in mine)


# --------------------------------------------------------------------------- #
# 2) 사진 픽셀 — 사진 id만 아는 남에게는 열리지 않는다
# --------------------------------------------------------------------------- #
def test_private_place_photo_is_not_served_to_others(client, login):
    owner = _auth(login("apple", "privacy-photo-owner"))
    place = _secret_place(client, owner)
    signed_url = place["photos"][0]["url"]
    raw_url = f"/api/photos/{place['photos'][0]['id']}"

    # 주인에게 준 주소(서명 포함)는 그대로 열리고, 서명 없는 주소는 남에게 열리지 않는다.
    assert client.get(signed_url).status_code == 200
    assert client.get(raw_url, headers=owner).status_code == 200
    stranger = _auth(login("apple", "privacy-photo-stranger"))
    assert client.get(raw_url, headers=stranger).status_code == 404
    assert client.get(raw_url).status_code == 404
    # 남의 손에 들어간 서명 조합도 위조할 수 없다.
    assert client.get(f"{raw_url}?s=forged", headers=stranger).status_code == 404


def test_photo_opens_for_a_place_that_is_shared(client, login):
    owner = login("apple", "privacy-photo-share")
    headers = _auth(owner)
    place = _secret_place(client, headers)
    share = client.post(
        f"/api/places/{place['id']}/share", json={"include_notes": False}, headers=headers
    )
    assert share.status_code == 201, share.text
    photo_url = place["photos"][0]["url"]
    assert client.get(photo_url).status_code == 200
    # 사진 설명은 공유 응답에 나가지 않는다.
    _assert_no_secrets(share.json())


# --------------------------------------------------------------------------- #
# 3) 지도 공유 — 사진 설명·메모 비공개
# --------------------------------------------------------------------------- #
def test_shared_collection_hides_photo_captions_and_notes(client, login):
    owner = login("apple", "privacy-share-owner")
    headers = _auth(owner)
    place = _secret_place(client, headers)
    created = client.post(
        "/api/collections",
        json={"title": "비밀 없는 지도", "place_ids": [place["id"]]},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    slug = body["slug"]
    _assert_no_secrets(body)

    public = client.get(f"/api/collections/{slug}")
    assert public.status_code == 200, public.text
    _assert_no_secrets(public.json())
    item = public.json()["items"][0]
    assert item["photos"], "공유 지도에는 사진 자체는 남는다"
    for photo in item["photos"]:
        assert "caption" not in photo
    assert item["note"] is None and item["rating"] is None
    assert item["visited"] is None and item["visit_verdict"] is None


def test_shared_collection_still_shows_notes_when_owner_opts_in(client, login):
    owner = login("apple", "privacy-share-opt-in")
    headers = _auth(owner)
    place = _secret_place(client, headers)
    created = client.post(
        "/api/collections",
        json={"title": "메모 포함", "place_ids": [place["id"]], "include_notes": True},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    public = client.get(f"/api/collections/{created.json()['slug']}").json()
    assert public["items"][0]["note"] == SECRETS["note"]
    # 켜도 사진 설명은 여전히 비공개다.
    assert "caption" not in json.dumps(public["items"][0]["photos"], ensure_ascii=False)


# --------------------------------------------------------------------------- #
# 4) 폴더 같이 담기 — 다른 사람 장소의 원문·방문 기록·사진 설명 제거
# --------------------------------------------------------------------------- #
def test_shared_folder_hides_other_peoples_records(client, login):
    owner = login("apple", "privacy-folder-owner")
    owner_headers = _auth(owner)
    place = _secret_place(client, owner_headers)
    folder = client.post(
        "/api/folders", json={"title": "같이 담기", "emoji": "🍰"}, headers=owner_headers
    )
    assert folder.status_code in (200, 201), folder.text
    folder_id = folder.json()["id"]
    added = client.post(
        f"/api/folders/{folder_id}/places", json={"place_ids": [place["id"]]}, headers=owner_headers
    )
    assert added.status_code in (200, 201), added.text
    shared = client.post(f"/api/folders/{folder_id}/share", json={}, headers=owner_headers)
    assert shared.status_code in (200, 201), shared.text
    code = shared.json()["share_code"]

    member = login("apple", "privacy-folder-member")
    member_headers = _auth(member)
    joined = client.post(f"/api/shared-folders/{code}/join", json={}, headers=member_headers)
    if joined.status_code == 404:
        pytest.skip("이 브랜치에는 폴더 같이 담기가 없다")
    assert joined.status_code == 200, joined.text

    view = client.get(f"/api/folders/{folder_id}", headers=member_headers)
    assert view.status_code == 200, view.text
    body = view.json()
    _assert_no_secrets(body)
    item = body["items"][0]
    assert item["editable"] is False
    for key in ("note", "visit_note", "visit_verdict", "visited", "source_text", "source_photo_url"):
        assert item[key] in (None, 0, ""), f"폴더 공유에서 {key} 가 남았다"
    for photo in item["photos"]:
        assert "caption" not in photo


# --------------------------------------------------------------------------- #
# 5) 파티 — 비멤버/비로그인에게는 초대에 필요한 것만
# --------------------------------------------------------------------------- #
def _party_with_secrets(client, headers) -> dict:
    party = client.post(
        "/api/parties",
        json={
            "title": PARTY_TITLE,
            "theme": "데이트",
            "memo": SECRETS["memo"],
            "meet_date": "2026-12-20",
            "end_date": "2026-12-21",
        },
        headers=headers,
    )
    assert party.status_code == 201, party.text
    code = party.json()["invite_code"]
    place = _secret_place(client, headers, name="파티후보가게")
    added = client.post(
        f"/api/parties/{code}/places",
        json={"name": "파티후보가게", "category": "카페", "note": SECRETS["item_note"]},
        headers=headers,
    )
    assert added.status_code in (200, 201), added.text
    return {"code": code, "party": party.json(), "place": place}


@pytest.mark.parametrize("viewer", ["anonymous", "logged_in_non_member"])
def test_party_preview_hides_member_only_fields(client, login, viewer):
    owner = login("apple", f"privacy-party-owner-{viewer}")
    headers = _auth(owner)
    made = _party_with_secrets(client, headers)

    if viewer == "anonymous":
        response = client.get(f"/api/parties/{made['code']}")
    else:
        stranger = _auth(login("apple", f"privacy-party-stranger-{viewer}"))
        response = client.get(f"/api/parties/{made['code']}", headers=stranger)
    assert response.status_code == 200, response.text
    body = response.json()
    _assert_no_secrets(body)
    assert body["viewer"]["is_member"] is False
    assert body["memo"] is None
    assert body["meet_date"] is None and body["end_date"] is None
    assert body["members"] == []
    assert body["photos"] == [] and body["cover_photo"] is None
    assert body["share_text"] is None
    assert body["match"] is None
    assert body["title"] == PARTY_TITLE
    assert body["items"] and body["items"][0]["name"] == "파티후보가게"
    assert "note" not in body["items"][0] and "added_by_name" not in body["items"][0]
    assert "vote_count" in body["items"][0]


def test_party_member_sees_full_detail(client, login):
    owner = login("apple", "privacy-party-member-owner")
    headers = _auth(owner)
    made = _party_with_secrets(client, headers)

    member = login("apple", "privacy-party-member")
    member_headers = _auth(member)
    joined = client.post(f"/api/parties/{made['code']}/join", json={}, headers=member_headers)
    assert joined.status_code in (200, 201), joined.text

    detail = client.get(f"/api/parties/{made['code']}", headers=member_headers)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["memo"] == SECRETS["memo"]
    assert body["meet_date"] == "2026-12-20"
    assert body["members"], "멤버에게는 참가자 목록이 보인다"
    assert body["items"][0]["note"] == SECRETS["item_note"]
    assert body["items"][0]["added_by_name"]


def test_party_calendar_requires_membership(client, login):
    owner = login("apple", "privacy-ics-owner")
    headers = _auth(owner)
    made = _party_with_secrets(client, headers)
    url = f"/api/parties/{made['code']}/calendar.ics"

    assert client.get(url).status_code == 403
    stranger = _auth(login("apple", "privacy-ics-stranger"))
    assert client.get(url, headers=stranger).status_code == 403

    member = _auth(login("apple", "privacy-ics-member"))
    client.post(f"/api/parties/{made['code']}/join", json={}, headers=member)
    allowed = client.get(url, headers=member)
    assert allowed.status_code == 200, allowed.text
    assert "BEGIN:VCALENDAR" in allowed.text

    # 브라우저(헤더 없음)에서도 멤버에게 발급한 티켓으로 받을 수 있다.
    detail = client.get(f"/api/parties/{made['code']}", headers=member).json()
    ticket_url = detail["calendar_url"]
    assert "?t=" in ticket_url
    hosted = client.get(ticket_url)
    assert hosted.status_code == 200, hosted.text
    # 티켓이 없거나 위조되면 막힌다.
    assert client.get(f"{url}?t=forged").status_code == 403


# --------------------------------------------------------------------------- #
# 6) 랭킹·친구처럼 이미 공개 화이트리스트인 곳도 비밀 값이 없어야 한다
# --------------------------------------------------------------------------- #
def test_rankings_and_friends_do_not_leak_private_values(client, login):
    first = _auth(login("apple", "privacy-rank-a"))
    second = _auth(login("apple", "privacy-rank-b"))
    _secret_place(client, first)
    _secret_place(client, second)
    viewer = _auth(login("apple", "privacy-rank-viewer"))
    rankings = client.get("/api/rankings", headers=viewer)
    assert rankings.status_code == 200
    _assert_no_secrets(rankings.json())
    friends = client.get("/api/friends", headers=viewer)
    assert friends.status_code == 200
    _assert_no_secrets(friends.json())
