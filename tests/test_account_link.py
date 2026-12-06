"""게스트 → 로그인 계정 이어가기(POST /api/auth/link) 데이터 이관."""

from __future__ import annotations

from app import auth, db


def _save(client, headers, **payload):
    response = client.post("/api/places", json={"name": "어니언 성수", "region": "성수동", "category": "카페", **payload}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _guest(client):
    response = client.post("/api/auth/guest", json={})
    assert response.status_code == 200, response.text
    return response.json()


def _identity(sub: str = "link-apple-sub") -> str:
    return auth.make_dev_identity_token("apple", sub)


# --------------------------------------------------------------------------- #
# 기본 이관
# --------------------------------------------------------------------------- #
def test_link_moves_places_folders_and_visits(client, bearer):
    guest = _guest(client)
    guest_headers = bearer(guest["access_token"])
    place = _save(client, guest_headers, name="게스트 카페", note="여기 좋아요")
    visited = client.patch(f"/api/places/{place['id']}", json={"visited": True, "visited_at": "2026-12-01"}, headers=guest_headers)
    assert visited.status_code == 200, visited.text
    folder = client.post("/api/folders", json={"title": "게스트 폴더", "place_ids": [place["id"]]}, headers=guest_headers)
    assert folder.status_code == 201, folder.text

    linked = client.post(
        "/api/auth/link",
        json={"provider": "apple", "identity_token": _identity(), "guest_token": guest["access_token"]},
        headers=guest_headers,
    )
    assert linked.status_code == 200, linked.text
    body = linked.json()
    assert body["user"]["provider"] == "apple"
    assert body["linked"]["places_moved"] == 1
    assert body["linked"]["folders_moved"] == 1
    assert body["guest_user_id"] == guest["user"]["id"]
    new_headers = bearer(body["access_token"])

    places = client.get("/api/places", headers=new_headers).json()
    assert places["total"] == 1
    assert places["items"][0]["name"] == "게스트 카페"
    assert places["items"][0]["visited"] is True
    folders = client.get("/api/folders", headers=new_headers).json()
    assert folders["total"] == 1
    assert folders["items"][0]["title"] == "게스트 폴더"

    # 게스트 계정·토큰은 끝난다(같은 열쇠로 다시 못 들어간다).
    assert client.get("/api/places", headers=guest_headers).status_code == 401
    assert db.get_user(guest["user"]["id"]) is None


def test_link_merges_duplicate_place_into_existing_record(client, login, bearer):
    owner = login("apple", "existing-owner")
    owner_headers = bearer(owner["access_token"])
    existing = _save(client, owner_headers, name="같은 카페")

    guest = _guest(client)
    guest_headers = bearer(guest["access_token"])
    guest_place = _save(client, guest_headers, name="같은 카페", note="게스트가 남긴 메모", rating=5)
    client.patch(f"/api/places/{guest_place['id']}", json={"visited": True}, headers=guest_headers)

    linked = client.post(
        "/api/auth/link",
        json={"provider": "apple", "identity_token": auth.make_dev_identity_token("apple", "existing-owner")},
        headers=guest_headers,
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["linked"]["places_merged"] == 1
    assert linked.json()["linked"]["places_moved"] == 0

    places = client.get("/api/places", headers=owner_headers).json()
    assert places["total"] == 1
    merged = places["items"][0]
    assert merged["id"] == existing["id"]
    assert merged["note"] == "게스트가 남긴 메모"
    assert merged["rating"] == 5
    assert merged["visited"] is True
    # 기존 기록은 덮어쓰지 않는다.
    assert merged["name"] == "같은 카페"


def test_link_requires_guest_session(client, login, bearer):
    user = login("apple", "not-guest")
    response = client.post(
        "/api/auth/link",
        json={"provider": "apple", "identity_token": _identity("other-sub")},
        headers=bearer(user["access_token"]),
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "not_guest"


def test_link_without_token_is_401(client):
    response = client.post("/api/auth/link", json={"provider": "apple", "identity_token": _identity()})
    assert response.status_code == 401


def test_link_keeps_comments_and_parties(client, bearer):
    guest = _guest(client)
    guest_headers = bearer(guest["access_token"])
    party = client.post("/api/parties", json={"title": "게스트 파티"}, headers=guest_headers)
    assert party.status_code == 201, party.text
    party_code = party.json()["invite_code"]

    linked = client.post(
        "/api/auth/link",
        json={"provider": "apple", "identity_token": _identity("party-sub")},
        headers=guest_headers,
    )
    assert linked.status_code == 200, linked.text
    new_headers = bearer(linked.json()["access_token"])
    assert linked.json()["linked"]["parties_moved"] == 1
    assert client.get("/api/parties", headers=new_headers).json()["total"] == 1
    assert client.get(f"/api/parties/{party_code}", headers=new_headers).status_code == 200
