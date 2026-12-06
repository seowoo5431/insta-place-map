"""파티(모임) 공동 지도·투표·취향 매칭: 초대 코드·공개 미리보기·후보·득표·동선."""

from __future__ import annotations

import re

from app import db

CODE_PATTERN = re.compile(r"^[23456789abcdefghjkmnpqrstuvwxyz]{6}$")


def _save(client, headers, **payload):
    body = {"name": "어니언 성수", "region": "성수동", "category": "카페", **payload}
    response = client.post("/api/places", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _create(client, headers, **payload):
    response = client.post("/api/parties", json={"title": "이번 주 토요일 성수 모임", **payload}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _join(client, headers, code):
    response = client.post(f"/api/parties/{code}/join", json={}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 만들기·목록·공개 미리보기
# --------------------------------------------------------------------------- #
def test_create_party_issues_invite_code_and_adds_owner(client, login, bearer):
    user = login("apple", "party-owner")
    headers = bearer(user["access_token"])

    party = _create(client, headers, memo="성수 골목 카페 위주로", meet_date="2026-12-05 15:00")
    assert party["id"].startswith("pt_")
    assert CODE_PATTERN.match(party["invite_code"]), party["invite_code"]
    assert party["title"] == "이번 주 토요일 성수 모임"
    assert party["memo"] == "성수 골목 카페 위주로"
    assert party["meet_date"] == "2026-12-05 15:00"
    assert party["member_count"] == 1 and party["place_count"] == 0
    assert party["is_member"] is True
    assert party["deep_link"] == f"pinmap://party/{party['invite_code']}"
    assert party["invite_code"] in party["share_text"]
    assert party["members"][0]["is_owner"] is True and party["members"][0]["is_me"] is True
    # 계정 id 는 응답 어디에도 나가지 않는다.
    assert user["user"]["id"] not in str(party)

    listing = client.get("/api/parties", headers=headers).json()
    assert listing["total"] == 1
    assert listing["items"][0]["invite_code"] == party["invite_code"]


def test_party_requires_login_to_create(client):
    assert client.post("/api/parties", json={"title": "몰래"}).status_code == 401


def test_public_preview_before_login(client, login, bearer):
    headers = bearer(login("apple", "preview-owner")["access_token"])
    place = _save(client, headers, name="대림창고", region="성수동")
    party = _create(client, headers)
    client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"place_id": place["id"]},
        headers=headers,
    )

    # 토큰 없이도 코드만 알면 후보·득표를 미리 본다.
    preview = client.get(f"/api/parties/{party['invite_code']}").json()
    assert preview["viewer"] == {"authenticated": False, "is_member": False, "can_vote": False}
    assert preview["is_member"] is False
    assert [item["name"] for item in preview["items"]] == ["대림창고"]
    assert preview["items"][0]["vote_count"] == 0
    assert preview["match"] is None

    # 대문자·공백·PN- 접두사가 붙어도 같은 파티를 찾는다.
    loose = client.get(f"/api/parties/PN-{party['invite_code'].upper()}")
    assert loose.status_code == 200
    assert loose.json()["id"] == party["id"]


def test_unknown_invite_code_returns_404(client):
    response = client.get("/api/parties/zzzzzz")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "party_not_found"


def test_join_by_code_is_idempotent(client, login, bearer):
    owner = login("apple", "join-owner", name="서우")
    guest = login("google", "join-friend", name="민지")
    party = _create(client, bearer(owner["access_token"]))

    joined = _join(client, bearer(guest["access_token"]), party["invite_code"])
    assert joined["joined"] is True
    assert joined["is_member"] is True
    assert joined["viewer"]["can_vote"] is True
    assert joined["member_count"] == 2
    names = {member["name"] for member in joined["members"]}
    assert len(names) == 2

    again = _join(client, bearer(guest["access_token"]), party["invite_code"])
    assert again["member_count"] == 2

    friend_list = client.get("/api/parties", headers=bearer(guest["access_token"])).json()
    assert [item["invite_code"] for item in friend_list["items"]] == [party["invite_code"]]


# --------------------------------------------------------------------------- #
# 후보 올리기
# --------------------------------------------------------------------------- #
def test_add_place_requires_membership(client, login, bearer):
    owner = login("apple", "cand-owner")
    outsider = login("google", "cand-outsider")
    headers = bearer(owner["access_token"])
    place = _save(client, headers, name="어니언 성수")
    party = _create(client, headers)

    response = client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"place_id": place["id"]},
        headers=bearer(outsider["access_token"]),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "not_member"


def test_add_from_my_place_and_skip_duplicates(client, login, bearer):
    headers = bearer(login("apple", "cand-copy")["access_token"])
    place = _save(client, headers, name="어니언 성수", menus=[{"name": "팡도르", "price": 7000}])
    party = _create(client, headers)

    first = client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"place_id": place["id"]},
        headers=headers,
    )
    assert first.status_code == 201, first.text
    body = first.json()
    assert body["created"] is True
    assert body["place_count"] == 1
    item = body["items"][0]
    assert item["name"] == "어니언 성수"
    assert item["place_id"] == place["id"]  # 내가 올린 곳은 내 장소 id 로 상세를 열 수 있다.
    assert item["mine"] is True and item["has_coords"] is True

    second = client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"place_id": place["id"]},
        headers=headers,
    )
    assert second.status_code == 200
    assert second.json()["created"] is False
    assert second.json()["place_count"] == 1

    # 다른 사람이 같은 가게를 올려도 한 번만 센다(정규화 키).
    friend = login("google", "cand-copy-friend")
    friend_headers = bearer(friend["access_token"])
    _join(client, friend_headers, party["invite_code"])
    friend_place = _save(client, friend_headers, name="어니언성수", region="성수동")
    third = client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"place_id": friend_place["id"]},
        headers=friend_headers,
    )
    assert third.status_code == 200
    assert third.json()["created"] is False
    # 다른 사람이 올린 후보의 내부 장소 id 는 나에게 보이지 않는다.
    assert third.json()["items"][0]["place_id"] is None
    assert third.json()["items"][0]["mine"] is False


def test_add_new_place_by_name_uses_offline_geocode(client, login, bearer):
    headers = bearer(login("apple", "cand-new")["access_token"])
    party = _create(client, headers)
    response = client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"name": "테스트 카페", "region": "성수동", "category": "카페", "note": "여기 가자"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    item = response.json()["items"][0]
    assert item["name"] == "테스트 카페"
    assert item["note"] == "여기 가자"
    assert item["lat"] is not None and item["lng"] is not None

    empty = client.post(
        f"/api/parties/{party['invite_code']}/places", json={}, headers=headers
    )
    assert empty.status_code == 400
    assert empty.json()["error"]["code"] == "empty_place"


# --------------------------------------------------------------------------- #
# 투표
# --------------------------------------------------------------------------- #
def test_vote_toggle_and_ranking(client, login, bearer):
    owner = login("apple", "vote-owner")
    friend = login("google", "vote-friend")
    owner_headers = bearer(owner["access_token"])
    friend_headers = bearer(friend["access_token"])

    first = _save(client, owner_headers, name="어니언 성수")
    second = _save(client, owner_headers, name="대림창고", region="성수동")
    party = _create(client, owner_headers)
    for place in (first, second):
        client.post(
            f"/api/parties/{party['invite_code']}/places",
            json={"place_id": place["id"]},
            headers=owner_headers,
        )
    _join(client, friend_headers, party["invite_code"])
    items = client.get(f"/api/parties/{party['invite_code']}", headers=owner_headers).json()["items"]
    assert [item["rank"] for item in items] == [1, 2]
    target = items[0]["id"]
    other = items[1]["id"]

    voted = client.post(
        f"/api/parties/{party['invite_code']}/places/{target}/vote", json={}, headers=owner_headers
    )
    assert voted.status_code == 200
    assert voted.json()["vote_count"] == 1 and voted.json()["voted_by_me"] is True

    # 친구가 다른 곳에 표를 주고, 내가 한 표를 더 주면 그 곳이 1등이 된다(득표순 정렬).
    for _ in range(2):
        client.post(
            f"/api/parties/{party['invite_code']}/places/{other}/vote",
            json={"liked": True},
            headers=friend_headers,
        )
    tie = client.get(f"/api/parties/{party['invite_code']}", headers=friend_headers).json()["items"]
    assert tie[0]["vote_count"] == 1  # 같은 사람이 두 번 눌러도 한 표
    client.post(
        f"/api/parties/{party['invite_code']}/places/{other}/vote",
        json={"liked": True},
        headers=owner_headers,
    )
    reordered = client.get(f"/api/parties/{party['invite_code']}", headers=friend_headers).json()["items"]
    assert [item["id"] for item in reordered] == [other, target]
    assert reordered[0]["vote_count"] == 2
    assert reordered[0]["rank"] == 1 and reordered[0]["voted_by_me"] is True

    cancelled = client.post(
        f"/api/parties/{party['invite_code']}/places/{target}/vote",
        json={"liked": False},
        headers=owner_headers,
    )
    assert cancelled.json()["vote_count"] == 0 and cancelled.json()["voted_by_me"] is False

    missing = client.post(
        f"/api/parties/{party['invite_code']}/places/pi_nope/vote", json={}, headers=owner_headers
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "item_not_found"


def test_vote_requires_membership(client, login, bearer):
    owner = login("apple", "vote-guard")
    outsider = login("google", "vote-guard-outsider")
    headers = bearer(owner["access_token"])
    party = _create(client, headers)
    client.post(
        f"/api/parties/{party['invite_code']}/places",
        json={"name": "새 후보", "region": "성수동"},
        headers=headers,
    )
    item_id = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()["items"][0]["id"]
    response = client.post(
        f"/api/parties/{party['invite_code']}/places/{item_id}/vote",
        json={},
        headers=bearer(outsider["access_token"]),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "not_member"


# --------------------------------------------------------------------------- #
# 취향 매칭률 · 겹치는 찐맛집
# --------------------------------------------------------------------------- #
def test_match_percent_and_overlap_places(client, login, bearer):
    owner = login("apple", "taste-owner")
    friend = login("google", "taste-friend")
    owner_headers = bearer(owner["access_token"])
    friend_headers = bearer(friend["access_token"])

    _save(client, owner_headers, name="어니언 성수", region="성수동")
    _save(client, owner_headers, name="대림창고", region="성수동")
    _save(client, friend_headers, name="어니언 성수", region="성수동")
    _save(client, friend_headers, name="연무장길 국수", region="성수동")
    party = _create(client, owner_headers)
    _join(client, friend_headers, party["invite_code"])

    detail = client.get(f"/api/parties/{party['invite_code']}", headers=owner_headers).json()
    match = detail["match"]
    assert match["overlap_count"] == 1
    # 내 2곳 + 친구 2곳 − 겹침 1 = 합집합 3 → 33%
    assert match["match_percent"] == 33
    overlap = match["overlap_places"][0]
    assert overlap["name"] == "어니언 성수"
    assert overlap["match_type"] == "same_place"
    # 상대의 장소 id 는 내보내지 않는다(2차 점검 P2).
    assert "their_place_id" not in overlap

    friends = [member for member in detail["members"] if not member["is_me"]]
    assert friends[0]["match"]["overlap_count"] == 1
    assert friends[0]["match"]["match_percent"] == 33


def test_nearby_coordinates_only_match_when_precise(client, login, bearer):
    owner = login("apple", "near-owner")
    friend = login("google", "near-friend")
    owner_headers = bearer(owner["access_token"])
    friend_headers = bearer(friend["access_token"])

    _save(client, owner_headers, name="정확한 카페", region="성수동", lat=37.5445, lng=127.0557, coord_accuracy="exact")
    _save(client, friend_headers, name="이름이 다른 집", region="성수동", lat=37.5446, lng=127.0558, coord_accuracy="exact")
    party = _create(client, owner_headers)
    _join(client, friend_headers, party["invite_code"])

    match = client.get(f"/api/parties/{party['invite_code']}", headers=owner_headers).json()["match"]
    assert match["overlap_count"] == 1
    assert match["overlap_places"][0]["match_type"] == "nearby"
    assert match["overlap_places"][0]["distance_m"] <= 100

    # 같은 동네 대표 좌표(approx)만 있으면 거리로 묶지 않는다.
    other = login("google", "near-approx")
    other_headers = bearer(other["access_token"])
    _save(client, other_headers, name="또 다른 집", region="성수동", lat=37.5445, lng=127.0557)
    second = _create(client, owner_headers, title="근처 모임")
    _join(client, other_headers, second["invite_code"])
    approx_match = client.get(f"/api/parties/{second['invite_code']}", headers=owner_headers).json()["match"]
    assert approx_match["overlap_count"] == 0


def test_match_percent_is_jaccard_not_share_of_mine(client, login, bearer):
    owner = login("apple", "jaccard-owner")
    friend = login("google", "jaccard-friend")
    owner_headers = bearer(owner["access_token"])
    friend_headers = bearer(friend["access_token"])
    for name in ("A", "B", "C", "D"):
        _save(client, owner_headers, name=f"{name} 카페", region="성수동")
    _save(client, friend_headers, name="A 카페", region="성수동")
    _save(client, friend_headers, name="Z 카페", region="성수동")
    party = _create(client, owner_headers)
    _join(client, friend_headers, party["invite_code"])

    match = client.get(f"/api/parties/{party['invite_code']}", headers=owner_headers).json()["match"]
    assert match["overlap_count"] == 1
    # 1 / (4 + 2 − 1) = 20%
    assert match["match_percent"] == 20


# --------------------------------------------------------------------------- #
# 투표 상위로 동선 짜기
# --------------------------------------------------------------------------- #
def test_route_from_top_voted_places(client, login, bearer):
    headers = bearer(login("apple", "route-owner")["access_token"])
    first = _save(client, headers, name="어니언 성수", region="성수동")
    second = _save(client, headers, name="대림창고", region="성수동")
    party = _create(client, headers)
    for place in (first, second):
        client.post(
            f"/api/parties/{party['invite_code']}/places",
            json={"place_id": place["id"]},
            headers=headers,
        )
    too_early = client.post(f"/api/parties/{party['invite_code']}/route", headers=headers)
    assert too_early.status_code == 400
    assert too_early.json()["error"]["code"] == "not_enough_places"

    items = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()["items"]
    # 두 후보 모두 표를 받아야 동선을 짠다. 두 번째 후보에 두 표를 모아 1등으로 만든다.
    friend = login("google", "route-friend", name="동선친구")
    friend_headers = bearer(friend["access_token"])
    _join(client, friend_headers, party["invite_code"])
    client.post(
        f"/api/parties/{party['invite_code']}/places/{items[0]['id']}/vote",
        json={"liked": True},
        headers=headers,
    )
    client.post(
        f"/api/parties/{party['invite_code']}/places/{items[1]['id']}/vote",
        json={"liked": True},
        headers=headers,
    )
    client.post(
        f"/api/parties/{party['invite_code']}/places/{items[1]['id']}/vote",
        json={"liked": True},
        headers=friend_headers,
    )

    plan = client.post(f"/api/parties/{party['invite_code']}/route", headers=headers)
    assert plan.status_code == 200, plan.text
    body = plan.json()
    assert body["total"]["stop_count"] == 2
    assert [stop["name"] for stop in body["stops"]][0] == items[1]["name"]
    assert all(stop["route_links"] for stop in body["stops"])
    assert body["party_invite_code"] == party["invite_code"]

    stranger = login("google", "route-stranger")
    blocked = client.post(
        f"/api/parties/{party['invite_code']}/route", headers=bearer(stranger["access_token"])
    )
    assert blocked.status_code == 403


def test_delete_account_removes_owned_parties(client, login, bearer):
    owner = login("apple", "party-delete")
    headers = bearer(owner["access_token"])
    party = _create(client, headers)
    client.post(
        f"/api/parties/{party['invite_code']}/places", json={"name": "지울 후보"}, headers=headers
    )

    deleted = client.delete("/api/auth/me", headers=headers).json()
    assert deleted["parties_deleted"] == 1
    assert db.get_party_by_code(party["invite_code"]) is None


# --------------------------------------------------------------------------- #
# 초대 웹 페이지 (앱이 없어도 카톡 미리보기로 보인다)
# --------------------------------------------------------------------------- #
def test_party_share_text_has_web_invite_page(client, login, bearer):
    headers = bearer(login("apple", "share-page")["access_token"])
    party = _create(client, headers)
    assert party["share_url"] == f"http://testserver/party/{party['invite_code']}"
    assert party["share_text"].endswith(f"http://testserver/party/{party['invite_code']}")
    assert party["invite_code"] in party["share_text"]

    listing = client.get("/api/parties", headers=headers).json()["items"][0]
    assert listing["share_url"] == party["share_url"]


def test_party_invite_page_shows_code_and_deep_link(client, login, bearer):
    headers = bearer(login("apple", "share-page-html")["access_token"])
    party = _create(client, headers, title="금요일 성수 모임")
    client.post(
        f"/api/parties/{party['invite_code']}/places", json={"name": "어니언 성수", "region": "성수동"}, headers=headers
    )

    page = client.get(f"/party/{party['invite_code']}")
    assert page.status_code == 200
    assert page.headers["content-type"].startswith("text/html")
    body = page.text
    assert party["invite_code"] in body
    assert "금요일 성수 모임" in body
    assert "어니언 성수" in body
    assert f"pinmap://party/{party['invite_code']}" in body
    assert 'property="og:title"' in body

    missing = client.get("/party/zzzzzz")
    assert missing.status_code == 404
    assert "초대를 찾을 수 없어요" in missing.text


def test_referral_invite_page(client, login, bearer):
    headers = bearer(login("apple", "ref-page")["access_token"])
    code = client.get("/api/referrals/me", headers=headers).json()["code"]

    page = client.get(f"/join?ref={code}")
    assert page.status_code == 200
    assert code in page.text
    assert f"pinmap://join?ref={code}" in page.text
    # 소문자·PN- 없는 코드도 같은 페이지로.
    assert client.get(f"/join?ref={code[3:].lower()}").status_code == 200

    assert client.get("/join").status_code == 404
    assert client.get("/join?ref=NOPE").status_code == 404


# --------------------------------------------------------------------------- #
# 테마 칩 한 번으로 만들기 + 이름·만나는 날 나중에 고치기
# --------------------------------------------------------------------------- #
def test_theme_chip_creates_party_without_any_input(client, login, bearer):
    headers = bearer(login("apple", "theme-owner")["access_token"])

    # 이름 없이 만들면 만든 날 기준 자동 이름이 붙는다.
    response = client.post("/api/parties", json={}, headers=headers)
    assert response.status_code == 201, response.text
    auto = response.json()
    assert re.match(r"^\d{1,2}월 \d{1,2}일 파티$", auto["title"]), auto["title"]
    assert auto["theme"] is None and auto["meet_date"] is None and auto["end_date"] is None

    # 테마만 고르면 `여행 파티`가 바로 만들어진다.
    travel = client.post("/api/parties", json={"theme": "여행"}, headers=headers)
    assert travel.status_code == 201, travel.text
    body = travel.json()
    assert body["title"] == "여행 파티"
    assert body["theme"] == "여행"

    listing = client.get("/api/parties", headers=headers).json()["items"]
    by_id = {item["id"]: item for item in listing}
    assert set(by_id) == {auto["id"], body["id"]}
    assert by_id[auto["id"]]["theme"] is None
    assert by_id[body["id"]]["theme"] == "여행"
    assert by_id[body["id"]]["title"] == "여행 파티"


def test_party_theme_must_be_one_of_six(client, login, bearer):
    headers = bearer(login("apple", "theme-invalid")["access_token"])
    response = client.post("/api/parties", json={"theme": "커플"}, headers=headers)
    assert response.status_code == 422


def test_default_party_title_uses_theme_or_created_day():
    from datetime import date

    assert db.default_party_title("데이트") == "데이트 파티"
    assert db.default_party_title("기타", date(2026, 12, 2)) == "12월 2일 파티"
    assert db.default_party_title(None, date(2026, 1, 9)) == "1월 9일 파티"


def test_patch_party_name_and_trip_dates(client, login, bearer):
    owner = login("apple", "patch-owner")
    headers = bearer(owner["access_token"])
    party = _create(client, headers, title="여행 파티", theme="여행")

    response = client.patch(
        f"/api/parties/{party['invite_code']}",
        json={"title": "부산 3일 여행", "meet_date": "2026-12-05", "end_date": "2026-12-07"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["updated"] is True
    assert body["title"] == "부산 3일 여행"
    assert body["meet_date"] == "2026-12-05" and body["end_date"] == "2026-12-07"

    # 다시 열어도 남아 있고, 목록에도 기간이 함께 온다(멤버로 열 때).
    reopened = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()
    assert reopened["title"] == "부산 3일 여행" and reopened["end_date"] == "2026-12-07"
    listed = client.get("/api/parties", headers=headers).json()["items"][0]
    assert listed["end_date"] == "2026-12-07"

    # 날짜를 비우면 기간도 함께 지워진다.
    cleared = client.patch(f"/api/parties/{party['invite_code']}", json={"end_date": None}, headers=headers)
    assert cleared.status_code == 200
    assert cleared.json()["end_date"] is None and cleared.json()["meet_date"] == "2026-12-05"


def test_patch_party_rejects_bad_date_range(client, login, bearer):
    headers = bearer(login("apple", "range-owner")["access_token"])
    party = _create(client, headers)

    end_only = client.patch(
        f"/api/parties/{party['invite_code']}", json={"end_date": "2026-12-07"}, headers=headers
    )
    assert end_only.status_code == 400
    assert end_only.json()["error"]["code"] == "invalid_date_range"

    reversed_range = client.patch(
        f"/api/parties/{party['invite_code']}",
        json={"meet_date": "2026-12-07", "end_date": "2026-12-05"},
        headers=headers,
    )
    assert reversed_range.status_code == 400

    created = client.post(
        "/api/parties",
        json={"theme": "여행", "meet_date": "2026-12-07", "end_date": "2026-12-05"},
        headers=headers,
    )
    assert created.status_code == 400


def test_patch_party_only_owner_and_title_cannot_be_empty(client, login, bearer):
    owner = login("apple", "patch-owner-2")
    friend = login("google", "patch-friend-2")
    owner_headers = bearer(owner["access_token"])
    party = _create(client, owner_headers)

    outsider = client.patch(
        f"/api/parties/{party['invite_code']}", json={"title": "내가 바꿈"}, headers=bearer(friend["access_token"])
    )
    assert outsider.status_code == 403
    assert outsider.json()["error"]["code"] == "not_owner"

    blank = client.patch(f"/api/parties/{party['invite_code']}", json={"title": "   "}, headers=owner_headers)
    assert blank.status_code == 400
    assert blank.json()["error"]["code"] == "empty_title"

    # 만나는 날 하루만 고르면 하루짜리(end_date 없이)로 남는다.
    one_day = client.patch(
        f"/api/parties/{party['invite_code']}", json={"meet_date": "2026-12-05"}, headers=owner_headers
    )
    assert one_day.status_code == 200
    assert one_day.json()["meet_date"] == "2026-12-05" and one_day.json()["end_date"] is None


# --------------------------------------------------------------------------- #
# 추억: 파티에 올린 후보 장소의 사진을 모아 보여 주기(새 업로드 없음)
# --------------------------------------------------------------------------- #
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


def _photo(client, place_id, headers):
    response = client.post(
        f"/api/places/{place_id}/photos",
        json={"data_base64": PNG_B64, "mime": "image/png", "caption": "우리 추억"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["photo"]


def test_party_memories_collect_place_photos(client, login, bearer):
    owner = login("apple", "memory-owner")
    headers = bearer(owner["access_token"])
    with_photo = _save(client, headers, name="어니언 성수")
    photo = _photo(client, with_photo["id"], headers)
    party = _create(client, headers, title="성수 추억", theme="친구")
    client.post(f"/api/parties/{party['invite_code']}/places", json={"place_id": with_photo["id"]}, headers=headers)
    # 사진 없는 후보도 한 곳 올린다(추억에는 사진만 모인다).
    client.post(
        f"/api/parties/{party['invite_code']}/places", json={"name": "사진 없는 집"}, headers=headers
    )

    detail = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()
    assert [item["id"] for item in detail["photos"]] == [photo["id"]]
    # 파티 갤러리 사진 주소는 공개 티켓(만료 있음)이라 내 사진 주소와 값이 다르다 — id 로 비교한다.
    assert detail["cover_photo"]["id"] == photo["id"]
    assert detail["photo_count"] == 1

    # 사진이 있는 후보에 투표하면 추억 카드의 '득표 1등'이 그 곳이 된다.
    item = next(row for row in detail["items"] if row["name"] == "어니언 성수")
    voted = client.post(
        f"/api/parties/{party['invite_code']}/places/{item['id']}/vote",
        json={"liked": True},
        headers=headers,
    )
    assert voted.status_code == 200, voted.text

    detail = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()
    assert detail["top_place"]["name"] == "어니언 성수"
    assert detail["top_place"]["vote_count"] == 1

    listed = client.get("/api/parties", headers=headers).json()["items"][0]
    assert listed["cover_photo"]["id"] == photo["id"]
    assert listed["photo_count"] == 1
    assert listed["top_place"]["name"] == "어니언 성수"
    assert listed["top_place"]["vote_count"] == 1


def test_party_cover_photo_is_none_without_photos(client, login, bearer):
    headers = bearer(login("apple", "no-photo")["access_token"])
    party = _create(client, headers)
    assert party["photos"] == [] and party["cover_photo"] is None and party["photo_count"] == 0
    assert party["top_place"] is None


def test_party_list_theme_filter(client, login, bearer):
    headers = bearer(login("apple", "filter-owner")["access_token"])
    for theme in ("데이트", "친구", "친구", "여행"):
        assert client.post("/api/parties", json={"theme": theme}, headers=headers).status_code == 201

    only_friends = client.get("/api/parties?theme=친구", headers=headers).json()
    assert only_friends["total"] == 2
    assert {item["theme"] for item in only_friends["items"]} == {"친구"}
    assert all(item["title"] == "친구 파티" for item in only_friends["items"])

    all_items = client.get("/api/parties", headers=headers).json()
    assert all_items["total"] == 4

    bad = client.get("/api/parties?theme=커플", headers=headers)
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "invalid_theme"
