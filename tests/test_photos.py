"""장소 사진(핀맵 보완): 업로드·조회·장수 제한·소유자 경계·공유 지도 노출."""

from __future__ import annotations

import base64

from app import db

# 1×1 투명 PNG. 실제 이미지 형식(시그니처)을 갖춘 가장 작은 픽스처.
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _save(client, headers=None, **payload):
    body = {"name": "사진 붙일 카페", "region": "성수동", "category": "카페", **payload}
    response = client.post("/api/places", json=body, headers=headers or {})
    assert response.status_code == 201, response.text
    return response.json()


def _upload(client, place_id, headers=None, **payload):
    body = {"data_base64": PNG_B64, "mime": "image/png", "caption": "시그니처 팡도르", **payload}
    return client.post(f"/api/places/{place_id}/photos", json=body, headers=headers or {})


def test_upload_list_and_fetch_photo(client):
    place = _save(client)
    uploaded = _upload(client, place["id"])
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["photo_count"] == 1
    photo = body["photo"]
    assert photo["id"].startswith("ph_")
    assert photo["url"].startswith(f"/api/photos/{photo['id']}?e=")
    assert "&s=" in photo["url"]
    assert photo["caption"] == "시그니처 팡도르"

    fetched = client.get(photo["url"])
    assert fetched.status_code == 200
    # 개인 사진은 기기·프록시 캐시에 남기지 않는다(계정 전환 뒤 이전 사진이 보이면 안 된다).
    assert fetched.headers["cache-control"] == "private, no-store"
    thumb = client.get(photo["url"], params={"w": "300"})
    assert thumb.status_code == 200
    assert thumb.headers["cache-control"] == "private, no-store"
    assert fetched.headers["content-type"].startswith("image/png")
    assert fetched.content == base64.b64decode(PNG_B64)

    # 목록·상세에도 사진이 붙는다(카드 썸네일용).
    listed = {item["id"]: item for item in client.get("/api/places").json()["items"]}
    assert listed[place["id"]]["photo_count"] == 1
    assert listed[place["id"]]["photos"][0]["id"] == photo["id"]
    detail = client.get(f"/api/places/{place['id']}").json()
    assert detail["photos"][0]["caption"] == "시그니처 팡도르"


def test_photo_limit_is_five(client):
    place = _save(client)
    for index in range(db.PHOTO_MAX_PER_PLACE):
        assert _upload(client, place["id"], caption=f"{index}").status_code == 201
    blocked = _upload(client, place["id"])
    assert blocked.status_code == 400
    assert blocked.json()["error"]["code"] == "photo_limit"


def test_photo_rejects_non_image_and_broken_base64(client):
    place = _save(client)
    broken = _upload(client, place["id"], data_base64="!" * 40)
    assert broken.status_code == 400
    assert broken.json()["error"]["code"] == "invalid_photo"

    text = base64.b64encode(b"hello, this is not an image").decode()
    not_image = _upload(client, place["id"], data_base64=text)
    assert not_image.status_code == 400
    assert not_image.json()["error"]["code"] == "unsupported_photo"


def test_photo_too_large_is_rejected(client, monkeypatch):
    place = _save(client)
    monkeypatch.setattr(db, "PHOTO_MAX_BYTES", 20)
    resp = client.post(
        f"/api/places/{place['id']}/photos",
        json={"data_base64": PNG_B64, "mime": "image/png"},
    )
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "photo_too_large"


def test_photo_too_large_message_shows_real_limit(client):
    """2,000,000B 한도를 "1MB"로 내림해 안내하던 문구를 실제 2MB로 고친다."""
    place = _save(client)
    over = b"\x89PNG\r\n\x1a\n" + b"0" * (db.PHOTO_MAX_BYTES + 1 - 8)
    resp = client.post(
        f"/api/places/{place['id']}/photos",
        json={"data_base64": base64.b64encode(over).decode(), "mime": "image/png"},
    )
    assert resp.status_code == 413
    message = resp.json()["error"]["message"]
    assert message == "사진은 한 장에 2MB까지 올릴 수 있어요. 더 작은 사진을 골라 주세요."


def test_capture_too_large_message_keeps_particle(client):
    """캡처 일괄 담기도 같은 한도 문구를 쓰되 조사는 받침에 맞춘다."""
    over = b"\x89PNG\r\n\x1a\n" + b"0" * (db.PHOTO_MAX_BYTES + 1 - 8)
    resp = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": base64.b64encode(over).decode(), "mime": "image/png"}]},
    )
    assert resp.status_code == 413
    assert resp.json()["error"]["message"].startswith("캡처는 한 장에 2MB까지")


def test_photo_data_url_prefix_is_accepted(client):
    place = _save(client)
    resp = _upload(client, place["id"], data_base64=f"data:image/png;base64,{PNG_B64}")
    assert resp.status_code == 201, resp.text


def test_photo_is_scoped_to_place_owner(client, login, bearer):
    place = _save(client)
    other = bearer(login("apple", "photo-other")["access_token"])
    assert _upload(client, place["id"], other).status_code == 404
    photo = _upload(client, place["id"]).json()["photo"]
    assert client.delete(f"/api/places/{place['id']}/photos/{photo['id']}", headers=other).status_code == 404


def test_delete_photo_and_deleting_place_removes_photo(client):
    place = _save(client)
    photo = _upload(client, place["id"]).json()["photo"]
    removed = client.delete(f"/api/places/{place['id']}/photos/{photo['id']}")
    assert removed.status_code == 200
    assert removed.json()["photo_count"] == 0
    assert client.get(photo["url"]).status_code == 404

    second = _upload(client, place["id"]).json()["photo"]
    assert client.delete(f"/api/places/{place['id']}").status_code == 200
    assert client.get(second["url"]).status_code == 404


def test_shared_collection_exposes_photos(client, login, bearer):
    headers = bearer(login("apple", "photo-sharer")["access_token"])
    place = _save(client, headers)
    photo = _upload(client, place["id"], headers).json()["photo"]
    shared = client.post("/api/collections", json={"title": "사진 있는 코스"}, headers=headers).json()

    opened = client.get(f"/api/collections/{shared['slug']}").json()
    assert opened["items"][0]["photo_count"] == 1
    # 공유 지도 사진은 공개 티켓(만료 10분)이라 주소 문자열 대신 id 로 비교한다.
    assert opened["items"][0]["photos"][0]["id"] == photo["id"]
    # 받은 사람도 사진 원본을 열 수 있다(사진 id를 아는 경우).
    assert client.get(photo["url"]).status_code == 200
