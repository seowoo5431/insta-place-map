"""공유 핀별 좋아요·한줄 코멘트(핀맵 보완): 토글·집계·개인정보 경계·지도 단위 경계."""

from __future__ import annotations


def _save(client, headers, **payload):
    body = {"name": "공유 핀 카페", "region": "성수동", "category": "카페", "lat": 37.5445, "lng": 127.0557, **payload}
    response = client.post("/api/places", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _share(client, login, bearer, names=("공유 핀 카페", "공유 핀 식당")):
    headers = bearer(login("apple", f"sharer-{names[0]}")["access_token"])
    places = [_save(client, headers, name=name, category="맛집" if "식당" in name else "카페") for name in names]
    shared = client.post("/api/collections", json={"title": "핀 반응 테스트"}, headers=headers).json()
    return shared, places


def test_like_toggle_counts_once_per_viewer(client, login, bearer):
    shared, places = _share(client, login, bearer)
    url = f"/api/collections/{shared['slug']}/places/{places[0]['id']}/like"

    first = client.post(url, json={"viewer_key": "device-a"})
    assert first.status_code == 200
    assert first.json()["like_count"] == 1
    assert first.json()["liked_by_me"] is True

    # 같은 사람이 다시 눌러도 하나로 센다(토글).
    second = client.post(url, json={"viewer_key": "device-a"})
    assert second.json()["like_count"] == 0
    assert second.json()["liked_by_me"] is False

    # 다른 기기에서 누르면 둘.
    assert client.post(url, json={"viewer_key": "device-b", "liked": True}).json()["like_count"] == 1
    assert client.post(url, json={"viewer_key": "device-a", "liked": True}).json()["like_count"] == 2

    # `liked`를 명시하면 멱등이다.
    again = client.post(url, json={"viewer_key": "device-a", "liked": True})
    assert again.json()["like_count"] == 2


def test_like_requires_viewer_key_for_anonymous(client, login, bearer):
    shared, places = _share(client, login, bearer)
    resp = client.post(f"/api/collections/{shared['slug']}/places/{places[0]['id']}/like", json={})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "viewer_key_required"


def test_like_and_comment_show_in_collection_view(client, login, bearer):
    shared, places = _share(client, login, bearer)
    pin = places[1]
    client.post(
        f"/api/collections/{shared['slug']}/places/{pin['id']}/like",
        json={"viewer_key": "device-view"},
    )
    commented = client.post(
        f"/api/collections/{shared['slug']}/places/{pin['id']}/comments",
        json={"body": "여기 웨이팅 20분이에요", "author_name": "민지"},
    )
    assert commented.status_code == 201, commented.text
    assert commented.json()["comment"]["author_name"] == "민지"

    opened = client.get(f"/api/collections/{shared['slug']}", params={"viewer_key": "device-view"}).json()
    item = next(entry for entry in opened["items"] if entry["id"] == pin["id"])
    assert item["like_count"] == 1
    assert item["liked_by_me"] is True
    assert item["comments"][0]["body"] == "여기 웨이팅 20분이에요"
    assert item["comments"][0]["author_name"] == "민지"
    # 다른 사람이 열면 '내가 누른 것'이 아니다.
    other_view = client.get(f"/api/collections/{shared['slug']}", params={"viewer_key": "device-other"}).json()
    other_item = next(entry for entry in other_view["items"] if entry["id"] == pin["id"])
    assert other_item["like_count"] == 1
    assert other_item["liked_by_me"] is False


def test_logged_in_like_is_scoped_to_account(client, login, bearer):
    shared, places = _share(client, login, bearer)
    viewer = bearer(login("apple", "pin-viewer")["access_token"])
    place_id = places[0]["id"]
    collection_url = f"/api/collections/{shared['slug']}"
    url = f"{collection_url}/places/{place_id}/like"
    assert client.post(url, json={"liked": True}, headers=viewer).json()["like_count"] == 1
    # 같은 계정이 다시 열어도 목록 순서와 무관하게 누른 장소의 좋아요로 보인다.
    for _ in range(2):
        opened = client.get(collection_url, headers=viewer).json()
        assert {item["id"] for item in opened["items"] if item["liked_by_me"]} == {place_id}


def test_comment_validation_and_place_scope(client, login, bearer):
    shared, places = _share(client, login, bearer)
    base = f"/api/collections/{shared['slug']}/places/{places[0]['id']}/comments"
    assert client.post(base, json={"body": "   "}).status_code == 422
    assert client.post(base, json={"body": "가" * 121}).status_code == 422

    unknown_slug = f"/api/collections/nosuchslug/places/{places[0]['id']}/comments"
    assert client.post(unknown_slug, json={"body": "안녕"}).status_code == 404

    outside = f"/api/collections/{shared['slug']}/places/pl_not_in_map/comments"
    assert client.post(outside, json={"body": "안녕"}).json()["error"]["code"] == "place_not_in_share"


def test_comment_does_not_expose_account_identity(client, login, bearer):
    shared, places = _share(client, login, bearer)
    viewer = bearer(login("apple", "commenter", email="secret@example.com", name="비밀 이름")["access_token"])
    resp = client.post(
        f"/api/collections/{shared['slug']}/places/{places[0]['id']}/comments",
        json={"body": "조용해서 좋아요"},
        headers=viewer,
    )
    assert resp.status_code == 201
    comment = resp.json()["comment"]
    assert comment["author_name"] == "익명"  # 계정 이름을 자동으로 쓰지 않는다
    assert "secret@example.com" not in str(comment)
    assert "user_id" not in str(comment)


def test_collection_owner_can_delete_comment(client, login, bearer):
    shared, places = _share(client, login, bearer)
    owner_headers = bearer(login("apple", "sharer-공유 핀 카페")["access_token"])
    created = client.post(
        f"/api/collections/{shared['slug']}/places/{places[0]['id']}/comments",
        json={"body": "지울 코멘트"},
    ).json()
    comment_id = created["comment"]["id"]

    # 로그인하지 않은 요청자는 지울 수 없다.
    assert client.delete(f"/api/collections/{shared['slug']}/comments/{comment_id}").status_code == 401
    deleted = client.delete(f"/api/collections/{shared['slug']}/comments/{comment_id}", headers=owner_headers)
    assert deleted.status_code == 200
    assert client.get(f"/api/collections/{shared['slug']}").json()["items"][0]["comments"] == []


def test_reactions_are_removed_with_collection(client, login, bearer):
    shared, places = _share(client, login, bearer)
    owner_headers = bearer(login("apple", "sharer-공유 핀 카페")["access_token"])
    client.post(
        f"/api/collections/{shared['slug']}/places/{places[0]['id']}/comments", json={"body": "반응 남기기"}
    )
    client.post(
        f"/api/collections/{shared['slug']}/places/{places[0]['id']}/like", json={"viewer_key": "device-x"}
    )
    assert client.delete(f"/api/collections/{shared['slug']}", headers=owner_headers).status_code == 200
    assert client.get(f"/api/collections/{shared['slug']}").status_code == 404
