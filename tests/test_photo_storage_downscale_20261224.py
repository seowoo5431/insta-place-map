"""2026-12-24 원가 방어 Phase 1 — 업로드 사진 서버 축소(저장 전).

- 긴 변 1200px 초과 사진은 비율을 지켜 줄이고 JPEG 품질 80으로 다시 인코딩한다.
- 이미 긴 변이 1200px 이하이고 가벼운 사진은 원본 그대로 둔다.
- EXIF 방향(Orientation)을 먼저 펴므로 세로 사진이 눕지 않는다.
- 투명한 PNG는 투명도를 살려 PNG로, 전부 불투명한 PNG(아이폰 캡처 등)는 JPEG로 바꾼다.
- `POST /api/places/batch`로 캡처 사진을 붙일 때도 같은 축소를 거친다.
"""

from __future__ import annotations

import base64
import io

from PIL import Image

from app.services import photo_thumbs


def _place(client, headers=None):
    response = client.post(
        "/api/places",
        json={"name": "사진 축소 카페", "region": "성수동", "category": "카페"},
        headers=headers or {},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _upload(client, place_id, raw: bytes, mime: str, **extra):
    body = {"data_base64": base64.b64encode(raw).decode("ascii"), "mime": mime, **extra}
    return client.post(f"/api/places/{place_id}/photos", json=body)


def _gradient(size: tuple[int, int]) -> Image.Image:
    return Image.linear_gradient("L").resize(size).convert("RGB")


def _jpeg_bytes(size: tuple[int, int], *, quality: int = 90, exif: Image.Exif | None = None) -> bytes:
    out = io.BytesIO()
    kwargs = {"quality": quality}
    if exif is not None:
        kwargs["exif"] = exif
    _gradient(size).save(out, format="JPEG", **kwargs)
    return out.getvalue()


def _noise_jpeg_bytes(size: tuple[int, int], *, quality: int = 95) -> bytes:
    out = io.BytesIO()
    Image.effect_noise(size, 60).convert("RGB").save(out, format="JPEG", quality=quality)
    return out.getvalue()


def test_large_edge_photo_is_shrunk_to_1200_jpeg(client):
    raw = _jpeg_bytes((3000, 2000), quality=90)
    assert len(raw) < 2_000_000
    place = _place(client)
    response = _upload(client, place["id"], raw, "image/jpeg", width=3000, height=2000)
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]

    # 저장 크기·가로·세로가 새로 인코딩한 값으로 바뀐다.
    assert photo["width"] == 1200
    assert photo["height"] == 800
    assert photo["byte_size"] < len(raw)
    assert photo["byte_size"] <= 200_000

    fetched = client.get(photo["url"])
    assert fetched.status_code == 200
    assert fetched.headers["content-type"].startswith("image/jpeg")
    assert len(fetched.content) == photo["byte_size"]
    with Image.open(io.BytesIO(fetched.content)) as stored:
        assert stored.format == "JPEG"
        assert stored.size == (1200, 800)


def test_low_edge_heavy_photo_is_recompressed_smaller(client):
    raw = _noise_jpeg_bytes((1000, 800), quality=95)
    assert len(raw) > photo_thumbs.STORAGE_ALREADY_SMALL_BYTES
    place = _place(client)
    response = _upload(client, place["id"], raw, "image/jpeg", width=1000, height=800)
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]

    assert photo["width"] == 1000
    assert photo["height"] == 800
    assert photo["byte_size"] < len(raw)
    fetched = client.get(photo["url"])
    assert fetched.headers["content-type"].startswith("image/jpeg")
    with Image.open(io.BytesIO(fetched.content)) as stored:
        assert stored.format == "JPEG"
        assert stored.size == (1000, 800)


def test_small_already_compressed_photo_is_kept_intact(client):
    raw = _jpeg_bytes((800, 600), quality=70)
    assert len(raw) <= photo_thumbs.STORAGE_ALREADY_SMALL_BYTES
    place = _place(client)
    response = _upload(client, place["id"], raw, "image/jpeg", width=800, height=600)
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]
    assert photo["width"] == 800
    assert photo["height"] == 600
    assert photo["byte_size"] == len(raw)
    fetched = client.get(photo["url"])
    assert fetched.headers["content-type"].startswith("image/jpeg")
    assert fetched.content == raw


def test_exif_orientation_is_applied_before_downscale(client):
    exif = Image.Exif()
    exif[0x0112] = 6  # 시계 방향 90도 회전해서 보라는 태그(가로로 저장된 세로 사진)
    raw = _jpeg_bytes((1600, 1200), exif=exif)
    place = _place(client)
    response = _upload(client, place["id"], raw, "image/jpeg")
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]

    # 방향을 편 뒤(1200×1600) 긴 변을 1200으로 줄이면 900×1200 세로 사진이 된다.
    assert photo["width"] == 900
    assert photo["height"] == 1200
    fetched = client.get(photo["url"])
    with Image.open(io.BytesIO(fetched.content)) as stored:
        assert stored.size == (900, 1200)
        orientation = stored.getexif().get(0x0112)
        assert orientation in (None, 1)  # 저장본에는 회전 태그가 남지 않는다


def test_transparent_png_stays_png_when_shrunk(client):
    alpha = Image.linear_gradient("L").resize((1600, 1600))
    rgb = Image.new("RGB", (1600, 1600), (30, 120, 200))
    image = Image.merge("RGBA", (*rgb.split(), alpha))
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    raw = out.getvalue()
    assert len(raw) < 2_000_000

    place = _place(client)
    response = _upload(client, place["id"], raw, "image/png")
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]
    assert photo["width"] == 1200
    assert photo["height"] == 1200
    fetched = client.get(photo["url"])
    assert fetched.headers["content-type"].startswith("image/png")
    with Image.open(io.BytesIO(fetched.content)) as stored:
        assert stored.format == "PNG"
        assert stored.size == (1200, 1200)
        assert stored.mode == "RGBA"
        assert stored.getchannel("A").getextrema()[0] < 255


def test_opaque_rgba_png_is_converted_to_jpeg(client):
    """아이폰 캡처처럼 RGBA지만 전부 불투명한 PNG는 JPEG로 바꿔 더 줄인다."""
    rgb = _gradient((1600, 900))
    image = Image.merge("RGBA", (*rgb.split(), Image.new("L", (1600, 900), 255)))
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    raw = out.getvalue()

    place = _place(client)
    response = _upload(client, place["id"], raw, "image/png")
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]
    assert photo["width"] == 1200
    assert photo["height"] == 675
    fetched = client.get(photo["url"])
    assert fetched.headers["content-type"].startswith("image/jpeg")
    with Image.open(io.BytesIO(fetched.content)) as stored:
        assert stored.format == "JPEG"
        assert stored.size == (1200, 675)


def test_batch_save_capture_photo_is_also_downscaled(client):
    raw = _jpeg_bytes((3000, 2000), quality=90)
    response = client.post(
        "/api/places/batch",
        json={
            "items": [
                {
                    "place": {"name": "캡처 축소 카페", "region": "성수동", "category": "카페"},
                    "photo": {"data_base64": base64.b64encode(raw).decode("ascii"), "mime": "image/jpeg"},
                }
            ]
        },
    )
    assert response.status_code == 201, response.text
    created = response.json()["created"][0]
    assert created["photo_count"] == 1
    photo = created["photos"][0]
    assert photo["width"] == 1200
    assert photo["height"] == 800
    assert photo["byte_size"] < len(raw)
    fetched = client.get(photo["url"])
    assert fetched.headers["content-type"].startswith("image/jpeg")


def test_shrink_for_storage_returns_none_for_unreadable_bytes():
    assert photo_thumbs.shrink_for_storage(b"not-an-image", "image/heic") is None
    assert photo_thumbs.shrink_for_storage(b"not-an-image", "application/octet-stream") is None
