"""사진 썸네일(#30): 카드용으로 줄여 내려보내고, 원본은 상세에서 그대로.

- `?w=200` 은 원본보다 작은 JPEG(투명 PNG는 PNG)를 준다.
- 잘못된 폭·원본보다 큰 폭은 422 없이 원본을 준다(오래 캐시된 주소도 사진은 보여야 한다).
- 두 번째 요청은 메모리 캐시를 쓴다.
"""

from __future__ import annotations

import base64
import io

from PIL import Image

from app.services import photo_thumbs


def _photo_place(client, headers=None):
    response = client.post(
        "/api/places", json={"name": "썸네일 카페", "region": "성수동", "category": "카페"}, headers=headers or {}
    )
    assert response.status_code == 201, response.text
    return response.json()


def _image_b64(size: tuple[int, int], mode: str = "RGB") -> str:
    image = Image.new(mode, size, (120, 160, 90) if mode == "RGB" else (120, 160, 90, 128))
    out = io.BytesIO()
    image.save(out, format="PNG")
    return base64.b64encode(out.getvalue()).decode()


def _upload(client, place_id, size=(400, 300), mode="RGB"):
    body = {
        "data_base64": _image_b64(size, mode),
        "mime": "image/png",
        "width": size[0],
        "height": size[1],
    }
    response = client.post(f"/api/places/{place_id}/photos", json=body)
    assert response.status_code == 201, response.text
    return response.json()["photo"]


def test_photo_view_has_thumb_url(client):
    place = _photo_place(client)
    photo = _upload(client, place["id"])
    # 주소에는 사진별 서명이 붙는다(사진 id만으로는 열리지 않게).
    assert photo["thumb_url"].startswith(f"/api/photos/{photo['id']}?w=200&e=")
    assert "&s=" in photo["thumb_url"]
    assert photo["url"].startswith(f"/api/photos/{photo['id']}?e=")
    assert "&s=" in photo["url"]


def test_thumbnail_is_smaller_and_keeps_ratio(client):
    photo_thumbs.clear_cache()
    place = _photo_place(client)
    photo = _upload(client, place["id"])

    original = client.get(photo["url"])
    assert original.status_code == 200
    thumb = client.get(photo["url"], params={"w": "100"})
    assert thumb.status_code == 200
    assert thumb.headers["content-type"].startswith("image/jpeg")
    assert len(thumb.content) < len(original.content)
    assert thumb.headers["cache-control"].startswith("private")
    with Image.open(io.BytesIO(thumb.content)) as image:
        assert image.width == 100
        assert image.height == 75


def test_bad_or_large_width_returns_original(client):
    photo_thumbs.clear_cache()
    place = _photo_place(client)
    photo = _upload(client, place["id"])
    original = client.get(photo["url"]).content

    for value in ("abc", "0", "-5", "99999", ""):
        response = client.get(photo["url"], params={"w": value})
        assert response.status_code == 200, value
        assert response.content == original, value


def test_transparent_png_stays_png(client):
    photo_thumbs.clear_cache()
    place = _photo_place(client)
    photo = _upload(client, place["id"], size=(300, 300), mode="RGBA")

    thumb = client.get(photo["url"], params={"w": "120"})
    assert thumb.status_code == 200
    assert thumb.headers["content-type"].startswith("image/png")
    with Image.open(io.BytesIO(thumb.content)) as image:
        assert image.width == 120


def test_thumbnail_is_cached(client, monkeypatch):
    photo_thumbs.clear_cache()
    place = _photo_place(client)
    photo = _upload(client, place["id"])
    first = client.get(photo["url"], params={"w": "90"})
    assert first.status_code == 200

    resized: list[tuple] = []

    def fail(*args, **kwargs):
        resized.append(args)
        raise AssertionError("두 번째 요청은 캐시를 써야 한다")

    monkeypatch.setattr(photo_thumbs, "_resize", fail)
    second = client.get(photo["url"], params={"w": "90"})
    assert second.status_code == 200
    assert second.content == first.content


def test_unknown_photo(client):
    assert client.get("/api/photos/ph_missing").status_code == 404
