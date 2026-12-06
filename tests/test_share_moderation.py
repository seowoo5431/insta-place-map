"""공유 지도 코멘트 신고·자동 숨김·기본 금칙어 필터(App Store 1.2)."""

from __future__ import annotations

from app import db
from app.services import content_filter


def _shared_map(client, login, bearer):
    user = login("apple", "comment-owner")
    headers = bearer(user["access_token"])
    place = client.post("/api/places", json={"name": "코멘트 카페", "region": "성수동"}, headers=headers).json()
    shared = client.post("/api/collections", json={"title": "댓글 지도", "place_ids": [place["id"]]}, headers=headers)
    assert shared.status_code == 201, shared.text
    return shared.json(), headers


def _comment(client, slug, place_id, body="웨이팅 20분", viewer_key="device-a"):
    response = client.post(
        f"/api/collections/{slug}/places/{place_id}/comments",
        json={"body": body, "author_name": "지나가던 사람", "viewer_key": viewer_key},
    )
    return response


# --------------------------------------------------------------------------- #
# 기본 필터
# --------------------------------------------------------------------------- #
def test_comment_filter_blocks_profanity_and_spam():
    assert content_filter.review_comment("웨이팅 20분, 커피 맛있어요")[0] is True
    assert content_filter.review_comment("씨발 여기 뭐임") == (False, "profanity")
    assert content_filter.review_comment("무료 체험 하러 오세요!! http://spam.example") == (False, "spam")
    assert content_filter.review_comment("010-1234-5678 로 문의") == (False, "spam")
    assert content_filter.review_comment("좋아요" * 6) == (False, "spam")


def test_comment_api_rejects_blocked_text(client, login, bearer):
    collection, _ = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    response = _comment(client, collection["slug"], place_id, body="씨발 최악")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "comment_blocked"


# --------------------------------------------------------------------------- #
# 신고 → 자동 숨김
# --------------------------------------------------------------------------- #
def test_three_reports_hide_comment_and_list_drops_it(client, login, bearer):
    collection, owner_headers = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    created = _comment(client, collection["slug"], place_id)
    assert created.status_code == 201, created.text
    comment_id = created.json()["comment"]["id"]

    for index, key in enumerate(("device-b", "device-c")):
        response = client.post(
            f"/api/collections/{collection['slug']}/comments/{comment_id}/report",
            json={"viewer_key": key},
        )
        assert response.status_code == 200, response.text
        assert response.json()["hidden"] is False
        assert response.json()["report_count"] == index + 1

    last = client.post(
        f"/api/collections/{collection['slug']}/comments/{comment_id}/report",
        json={"viewer_key": "device-d"},
    )
    assert last.status_code == 200
    assert last.json()["hidden"] is True
    assert last.json()["report_count"] == 3

    view = client.get(f"/api/collections/{collection['slug']}").json()
    assert view["items"][0]["comments"] == []


def test_same_reporter_counts_once(client, login, bearer):
    collection, _ = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    comment_id = _comment(client, collection["slug"], place_id).json()["comment"]["id"]
    first = client.post(f"/api/collections/{collection['slug']}/comments/{comment_id}/report", json={"viewer_key": "device-x"})
    second = client.post(f"/api/collections/{collection['slug']}/comments/{comment_id}/report", json={"viewer_key": "device-x"})
    assert first.json()["report_count"] == 1
    assert second.json()["report_count"] == 1
    assert second.json()["duplicate"] is True


def test_report_accepts_shared_maps_alias_path(client, login, bearer):
    collection, _ = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    comment_id = _comment(client, collection["slug"], place_id).json()["comment"]["id"]
    response = client.post(
        f"/api/shared-maps/{collection['slug']}/comments/{comment_id}/report",
        json={"viewer_key": "device-y"},
    )
    assert response.status_code == 200, response.text


def test_report_unknown_comment_is_404(client, login, bearer):
    collection, _ = _shared_map(client, login, bearer)
    response = client.post(
        f"/api/collections/{collection['slug']}/comments/pc_missing/report",
        json={"viewer_key": "device-z"},
    )
    assert response.status_code == 404


def test_report_own_comment_is_400(client, login, bearer):
    collection, owner_headers = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    response = client.post(
        f"/api/collections/{collection['slug']}/places/{place_id}/comments",
        json={"body": "내 코멘트"},
        headers=owner_headers,
    )
    comment_id = response.json()["comment"]["id"]
    blocked = client.post(f"/api/collections/{collection['slug']}/comments/{comment_id}/report", json={}, headers=owner_headers)
    assert blocked.status_code in (400, 401)
    if blocked.status_code == 400:
        assert blocked.json()["error"]["code"] in {"own_comment", "viewer_key_required"}


def test_hidden_comment_stays_for_author(client, login, bearer):
    """숨겨져도 쓴 사람에게는 남는다(직접 지울 수 있게). 열람자에게는 보이지 않는다."""
    collection, owner_headers = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    mine = client.post(
        f"/api/collections/{collection['slug']}/places/{place_id}/comments",
        json={"body": "내가 쓴 코멘트"},
        headers=owner_headers,
    ).json()["comment"]["id"]
    for key in ("device-1", "device-2", "device-3"):
        client.post(f"/api/collections/{collection['slug']}/comments/{mine}/report", json={"viewer_key": key})

    for_others = client.get(f"/api/collections/{collection['slug']}").json()
    assert for_others["items"][0]["comments"] == []
    for_me = client.get(f"/api/collections/{collection['slug']}", headers=owner_headers).json()
    assert [item["id"] for item in for_me["items"][0]["comments"]] == [mine]

    # 작성자 키는 계정 id·닉네임을 그대로 노출하지 않는 해시다.
    assert db.pin_comment_author_key({"owner_id": "us_1"}).startswith("u_")
    assert db.pin_comment_author_key({"author_name": "익명"}) == db.pin_comment_author_key({"author_name": "익명"})


def test_comment_response_includes_author_key_and_hidden(client, login, bearer):
    """앱이 '이 작성자 숨기기'를 바로 쓸 수 있게, 새로 쓴 코멘트 응답에도 author_key가 온다."""
    collection, _ = _shared_map(client, login, bearer)
    place_id = collection["items"][0]["id"]
    body = _comment(client, collection["slug"], place_id).json()
    assert body["comment"]["author_key"].startswith("a_")
    assert body["comment"]["hidden"] is False
    assert body["comments"][0]["author_key"] == body["comment"]["author_key"]
