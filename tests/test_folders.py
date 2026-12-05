"""사용자 지도 폴더와 공개 공유 계약."""

import re

import pytest

from app import db


@pytest.fixture
def people(login, bearer):
    return tuple(bearer(login("apple", subject)["access_token"]) for subject in ("폴더 주인", "열람자"))


def _place(client, headers, name):
    return client.post("/api/places", headers=headers, json={"name": name, "note": "개인 메모"}).json()


def _folder(client, headers, **fields):
    response = client.post("/api/folders", headers=headers, json={"title": " 카페 ", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def test_folder_crud_and_membership(client, people):
    owner, other = people
    ids = [_place(client, owner, f"카페 {i}")["id"] for i in range(4)]
    foreign = _place(client, other, "남의 카페")["id"]
    folder = _folder(client, owner, emoji="☕", place_ids=[ids[0], foreign])
    url = f"/api/folders/{folder['id']}"
    assert folder["title"] == "카페" and folder["emoji"] == "☕"
    assert folder["place_ids"] == ids[:1]
    assert folder["items"][0]["note"] == "개인 메모"
    assert client.get(url, headers=other).status_code == 404
    assert client.patch(url, headers=other, json={"title": "변경"}).status_code == 404
    assert client.delete(url, headers=other).status_code == 404
    assert client.post(f"{url}/places", headers=other, json={"place_id": foreign}).status_code == 404

    for _ in range(2):
        assert client.post(f"{url}/places", headers=owner, json={"place_ids": ids}).json()["place_ids"] == ids
    assert client.post(f"{url}/places", headers=owner, json={"place_id": ids[0]}).status_code == 200
    assert client.post(f"{url}/places", headers=owner, json={"place_id": foreign}).json()["error"]["code"] == "no_places"
    preview = client.get("/api/folders", headers=owner).json()["items"][0]
    assert preview["place_ids"] == ids and preview["place_count"] == 4 and len(preview["items"]) == 3
    assert "note" not in preview["items"][0]
    assert len(client.get(url, headers=owner).json()["items"]) == 4

    renamed = client.patch(url, headers=owner, json={"title": " 새 이름 ", "emoji": None}).json()
    assert (renamed["title"], renamed["emoji"]) == ("새 이름", None)
    for _ in range(2):
        assert client.delete(f"{url}/places/{ids[0]}", headers=owner).json()["place_ids"] == ids[1:]
    assert client.get(f"/api/places/{ids[0]}", headers=owner).status_code == 200
    assert client.delete(url, headers=owner).json() == {"deleted": True, "id": folder["id"]}
    assert db.collection_place_ids(folder["id"]) == []


@pytest.mark.parametrize(("payload", "status"), [
    ({"title": "  "}, 400), ({"title": ""}, 400), ({"title": "가" * 41}, 422),
    ({"title": "카페", "emoji": ""}, 422), ({"title": "카페", "emoji": "☕" * 9}, 422),
])
def test_folder_validation(client, people, payload, status):
    resp = client.post("/api/folders", headers=people[0], json=payload)
    assert resp.status_code == status
    if status == 400:
        assert resp.json()["error"]["code"] == "empty_title"


def test_folder_share_web_and_import(client, people, monkeypatch):
    owner, other = people
    first = _place(client, owner, "첫 카페")
    second = _place(client, owner, "둘째 카페")
    _place(client, other, "첫 카페")
    client.patch(f"/api/places/{second['id']}", headers=owner, json={
        "visited": True, "visit_note": "비공개 한줄평", "visit_verdict": "love",
    })
    folder = _folder(client, owner, place_ids=[first["id"], second["id"]], emoji="☕")
    url = f"/api/folders/{folder['id']}/share"
    share = client.post(url, headers=owner).json()
    assert client.post(url, headers=owner).json() == share
    code = share["share_code"]
    assert re.fullmatch(r"[23456789abcdefghjkmnpqrstuvwxyz]{8}", code)
    assert share["deep_link"] == f"pinmap://f/{code}"
    assert share["share_text"] == f"땅콩 · ☕카페 폴더 (2곳)\nhttp://testserver/f/{code}"
    named = _folder(client, owner, title="주말 폴더", place_ids=[first["id"]])
    named_share = client.post(f"/api/folders/{named['id']}/share", headers=owner).json()
    assert named_share["share_text"].splitlines()[0] == "땅콩 · 주말 폴더 (1곳)"

    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    public = f"/api/shared-folders/{code}"
    anonymous = client.get(public).json()
    assert anonymous["shared_by"] is None and anonymous["place_count"] == 2
    assert set(anonymous["items"][0]) == {
        "name", "region", "address", "category", "menu", "summary", "ai_summary",
        "tags", "lat", "lng", "coord", "photos", "route_links", "affiliate",
    }
    assert "비공개 한줄평" not in str(anonymous)
    assert [item["already_saved"] for item in client.get(public, headers=other).json()["items"]] == [True, False]
    assert client.post(f"{public}/import").status_code == 401
    imported = client.post(f"{public}/import", headers=other).json()
    assert (imported["created_count"], imported["skipped_count"], imported["total"]) == (1, 1, 2)
    copy = imported["places"][0]
    assert copy["visited"] is False and copy["visit_note"] is None and copy["note"] is None
    again = client.post(f"{public}/import", headers=other).json()
    assert (again["created_count"], again["skipped_count"]) == (0, 2)

    page = client.get(f"/f/{code}")
    assert page.status_code == 200 and "text/html" in page.headers["content-type"]
    assert all(text in page.text for text in ("og:title", "첫 카페", "둘째 카페", f"pinmap://f/{code}"))
    assert "개인 메모" not in page.text and "비공개 한줄평" not in page.text
    assert client.delete(url, headers=owner).json()["share_code"] is None
    assert client.get(public).json()["error"]["code"] == "folder_not_found"
    missing = client.get(f"/f/{code}")
    assert missing.status_code == 404 and "text/html" in missing.headers["content-type"]


def test_folder_cleanup_on_place_and_account_delete(client, people):
    owner, _ = people
    ids = [_place(client, owner, f"장소 {i}")["id"] for i in range(2)]
    folder = _folder(client, owner, place_ids=ids)
    client.delete(f"/api/places/{ids[0]}", headers=owner)
    assert db.collection_place_ids(folder["id"]) == ids[1:]
    share = client.post(f"/api/folders/{folder['id']}/share", headers=owner).json()
    assert client.delete("/api/auth/me", headers=owner).json()["folders_deleted"] == 1
    assert db.collection_place_ids(folder["id"]) == []
    assert db.get_collection_by_share_code(share["share_code"]) is None


PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def test_folder_preview_photos_for_board(client, people):
    """폴더 목록 카드 콜라주: 장소마다 첫 사진을 우선해 최대 3장, 사진이 없으면 빈 배열."""
    owner, _ = people
    first = _place(client, owner, "사진 카페 1")
    second = _place(client, owner, "사진 카페 2")
    for place, caption in ((first, "첫"), (second, "둘")):
        uploaded = client.post(
            f"/api/places/{place['id']}/photos",
            headers=owner,
            json={"data_base64": PNG_B64, "mime": "image/png", "caption": caption},
        )
        assert uploaded.status_code == 201, uploaded.text

    folder = _folder(client, owner, place_ids=[first["id"], second["id"]])
    assert [photo["caption"] for photo in folder["preview_photos"]] == ["첫", "둘"]
    listed = client.get("/api/folders", headers=owner).json()["items"][0]
    assert listed["id"] == folder["id"]
    assert [photo["caption"] for photo in listed["preview_photos"]] == ["첫", "둘"]
    assert all(photo["url"].startswith("/api/photos/") for photo in listed["preview_photos"])

    empty = _folder(client, owner, title="사진 없는 폴더")
    assert empty["preview_photos"] == []
