"""출시 전 서버 보안 P1 2건과 웹 SEO 개선(2026-12-24).

- 사진 디컴프레션 폭탄: 40MP 초과 이미지는 썸네일을 만들지 않고 업로드도 413으로 거부한다.
- 요청 본문 상한: Content-Length·청크 누적이 32MiB 를 넘으면 413 JSON 으로 끊는다.
- 웹 SEO: canonical·절대 og:image·h1/noscript·robots.txt·sitemap.xml·support 문의처.
"""

from __future__ import annotations

import base64
import io

import pytest
from PIL import Image

from app import legal, main
from app.services import photo_thumbs


def _png_bytes(size: tuple[int, int], mode: str = "L") -> bytes:
    """단색 PNG. 픽셀 수만 크고 압축하면 2MB 미만이라 업로드 한도를 통과한다."""
    image = Image.new(mode, size, 0)
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    return out.getvalue()


@pytest.fixture(scope="module")
def pixel_bomb_png() -> bytes:
    # 8000×6000 = 48MP (>40MP). 2MB 미만으로 압축되는 거대 PNG.
    raw = _png_bytes((8000, 6000))
    assert len(raw) < 2_000_000
    return raw


def _save_place(client) -> dict:
    response = client.post(
        "/api/places", json={"name": "픽셀 카페", "region": "성수동", "category": "카페"}
    )
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# S-1. 사진 디컴프레션 폭탄
# --------------------------------------------------------------------------- #
def test_thumbnail_skips_oversized_pixel_image(pixel_bomb_png):
    photo_thumbs.clear_cache()
    assert photo_thumbs.image_dimensions(pixel_bomb_png) == (8000, 6000)
    assert photo_thumbs.exceeds_pixel_limit(8000, 6000) is True
    assert photo_thumbs.exceeds_pixel_limit(4000, 3000) is False
    # 헤더 치수만 보고 거른다: 디코딩·리사이즈 없이 None(원본 폴백).
    assert photo_thumbs.thumbnail("ph_bomb", pixel_bomb_png, "image/png", 200) is None
    assert photo_thumbs.thumbnail("ph_bomb2", pixel_bomb_png, "image/png", 300) is None


def test_photo_upload_rejects_pixel_bomb(client, pixel_bomb_png):
    place = _save_place(client)
    response = client.post(
        f"/api/places/{place['id']}/photos",
        json={"data_base64": base64.b64encode(pixel_bomb_png).decode(), "mime": "image/png"},
    )
    assert response.status_code == 413
    error = response.json()["error"]
    assert error["code"] == "photo_too_large"
    assert "40MP" in error["message"]


def test_capture_upload_rejects_pixel_bomb(client, pixel_bomb_png):
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": base64.b64encode(pixel_bomb_png).decode(), "mime": "image/png"}]},
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "photo_too_large"


def test_normal_phone_size_photo_still_uploads_and_thumbnails(client):
    photo_thumbs.clear_cache()
    place = _save_place(client)
    # 4000×3000 = 12MP, 일반 폰 사진 크기(40MP 이하).
    raw = _png_bytes((4000, 3000))
    response = client.post(
        f"/api/places/{place['id']}/photos",
        json={"data_base64": base64.b64encode(raw).decode(), "mime": "image/png", "width": 4000, "height": 3000},
    )
    assert response.status_code == 201, response.text
    photo = response.json()["photo"]
    thumb = client.get(photo["url"], params={"w": "200"})
    assert thumb.status_code == 200
    assert thumb.headers["content-type"].startswith("image/jpeg")
    with Image.open(io.BytesIO(thumb.content)) as image:
        assert image.width == 200


def test_heic_without_pillow_header_support_is_not_blocked(client):
    """Pillow 기본 빌드가 헤더를 못 읽는 HEIC 은 치수 검사를 건너뛰고 기존처럼 받는다."""
    place = _save_place(client)
    raw = b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64
    response = client.post(
        f"/api/places/{place['id']}/photos",
        json={"data_base64": base64.b64encode(raw).decode(), "mime": "image/heic"},
    )
    assert response.status_code == 201, response.text


# --------------------------------------------------------------------------- #
# S-2. 요청 본문 크기 상한
# --------------------------------------------------------------------------- #
def test_default_body_limit_covers_max_capture_batch():
    """앱의 정상 최대 요청(캡처 10장 × 2MB 원본의 base64)은 통과해야 한다."""
    one_photo_base64 = ((2_000_000 + 2) // 3) * 4
    assert main.MAX_REQUEST_BODY_BYTES >= 10 * one_photo_base64
    # 모델 필드 상한(4,000,000자 × 10)보단 작게 조여 100MB 급 본문을 막는다.
    assert main.MAX_REQUEST_BODY_BYTES < 40_000_000


def test_request_body_limit_rejects_declared_content_length(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BODY_BYTES", 1024)
    response = client.post("/api/places/extract", json={"text": "가" * 2000})
    assert response.status_code == 413
    assert response.headers["content-type"].startswith("application/json")
    assert response.json() == {"error": {"code": "payload_too_large", "message": "요청이 너무 커요."}}


def test_request_body_limit_rejects_chunked_stream(client, monkeypatch):
    """Content-Length 없는 청크 전송도 누적 바이트가 상한을 넘으면 413."""
    monkeypatch.setattr(main, "MAX_REQUEST_BODY_BYTES", 1024)

    def chunks():
        yield b'{"text":"'
        for _ in range(20):
            yield b"x" * 100
        yield b'"}'

    response = client.post(
        "/api/places/extract", content=chunks(), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"


def test_request_body_limit_allows_normal_request(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BODY_BYTES", 4096)
    response = client.post("/api/places/extract", json={"text": "📍성수동 어니언 성수"})
    assert response.status_code == 200
    assert "어니언" in response.text


def test_request_body_limit_does_not_block_get(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_REQUEST_BODY_BYTES", 1)
    assert client.get("/api/health").status_code == 200


# --------------------------------------------------------------------------- #
# 웹 SEO
# --------------------------------------------------------------------------- #
def test_home_has_canonical_absolute_og_and_crawlable_summary(client):
    body = client.get("/").text
    assert "<title>땅콩 – 링크로 맛집·카페 저장하는 내 지도</title>" in body
    assert '<link rel="canonical" href="http://testserver/" />' in body
    assert '<meta property="og:image" content="http://testserver/static/og-share.png" />' in body
    assert '<meta property="og:url" content="http://testserver/" />' in body
    assert '<meta name="twitter:card" content="summary_large_image" />' in body
    assert '<h1 class="sr-only">' in body
    assert "<noscript>" in body and "맛집과 카페" in body
    assert "__PUBLIC_BASE_URL__" not in body
    assert client.get("/static/og-share.png").status_code == 200


def test_legal_pages_have_canonical_and_open_graph(client):
    for path in ("/privacy", "/terms", "/support"):
        body = client.get(path).text
        assert f'<link rel="canonical" href="http://testserver{path}" />' in body, path
        assert f'<meta property="og:url" content="http://testserver{path}" />' in body, path
        assert '<meta property="og:title"' in body, path
        assert '<meta property="og:image" content="http://testserver/static/og-share.png" />' in body, path
        assert '<meta name="twitter:card" content="summary_large_image" />' in body, path


def test_support_page_has_contact_heading_and_keeps_update_date(client):
    body = client.get("/support").text
    assert "<h2>4. 문의처</h2>" in body
    assert "최종 수정 2026-12-23" in body
    assert legal.CONTACT_EMAIL in body


def test_robots_txt_and_sitemap(client):
    robots = client.get("/robots.txt")
    assert robots.status_code == 200
    assert robots.headers["content-type"].startswith("text/plain")
    assert "User-agent: *" in robots.text
    assert "Disallow: /api/" in robots.text
    assert "Sitemap: http://testserver/sitemap.xml" in robots.text

    sitemap = client.get("/sitemap.xml")
    assert sitemap.status_code == 200
    assert sitemap.headers["content-type"].startswith("application/xml")
    for path in ("/", "/privacy", "/terms", "/support"):
        assert f"<loc>http://testserver{path}</loc>" in sitemap.text

    schema = client.get("/openapi.json").json()
    assert not {"/robots.txt", "/sitemap.xml"} & set(schema["paths"])


def test_seo_urls_use_public_base_url_env(client, monkeypatch):
    """운영(Render)에서는 PINMAP_PUBLIC_BASE_URL 기준 절대 URL로 나간다."""
    monkeypatch.setenv("PINMAP_PUBLIC_BASE_URL", "https://pinmap-api.onrender.com")
    home = client.get("/").text
    assert '<link rel="canonical" href="https://pinmap-api.onrender.com/" />' in home
    assert '<meta property="og:image" content="https://pinmap-api.onrender.com/static/og-share.png" />' in home
    privacy = client.get("/privacy").text
    assert '<link rel="canonical" href="https://pinmap-api.onrender.com/privacy" />' in privacy
    assert "Sitemap: https://pinmap-api.onrender.com/sitemap.xml" in client.get("/robots.txt").text
    assert "<loc>https://pinmap-api.onrender.com/support</loc>" in client.get("/sitemap.xml").text
