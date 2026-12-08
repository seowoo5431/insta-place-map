"""매장 사진 이미지 프록시(#32): 웹뷰 위젯 대신 사진 바이트를 바로 준다.

- 서명 토큰이 없거나 만료되면 404.
- 제공처가 실패해도 404 — 앱은 기존 웹뷰로 한 번 더 시도한다(사진이 없으면 그 자리는 비운다).
- 같은 사진은 메모리 캐시를 써서 제공처를 두 번 부르지 않는다.
"""

from __future__ import annotations

import time

import httpx

from app.services import venue_photos


class _Response:
    def __init__(self, status_code: int, *, json_body=None, content: bytes = b"", headers: dict | None = None):
        self.status_code = status_code
        self._json = json_body
        self.content = content
        self.headers = headers or {}

    def json(self):
        return self._json


def _photo_token(place_id: str = "ChIJ_image") -> str:
    expires = str(int(time.time()) + 600)
    signature = venue_photos._link_signature(place_id, expires)
    return f"{place_id}_{expires}_{signature}"


def _client(monkeypatch, calls: list[tuple[str, dict]] | None = None, *, details_status=200, media_status=200):
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "test-server-key")
    monkeypatch.setattr(venue_photos, "browser_key", lambda: "test-browser-key")

    def fake_get(url, **kwargs):
        if calls is not None:
            calls.append((url, kwargs))
        if url == venue_photos.MEDIA_URL.format(name="places/ChIJ_image/photos/one"):
            if media_status != 200:
                return _Response(media_status)
            # 구글은 사진 미디어를 302 로 실제 주소로 넘긴다 — 리디렉션을 따라가지 않으면
            # 앱은 늘 404 를 본다(실서버에서 확인). 따라갈 때만 이미지 바이트를 준다.
            if not kwargs.get("follow_redirects"):
                return _Response(302, headers={"location": "https://lh3.googleusercontent.com/x"})
            return _Response(200, content=b"\xff\xd8\xffJPEGDATA", headers={"content-type": "image/jpeg; charset=binary"})
        if url == venue_photos.DETAILS_URL.format(place_id="ChIJ_image"):
            if details_status != 200:
                return _Response(details_status)
            return _Response(200, json_body={"photos": [{"name": "places/ChIJ_image/photos/one"}]})
        raise AssertionError(f"예상하지 못한 주소: {url}")

    monkeypatch.setattr(httpx, "get", fake_get)


def test_image_proxy_returns_bytes_and_caches(client, monkeypatch):
    venue_photos.clear_image_cache()
    calls: list[tuple[str, dict]] = []
    _client(monkeypatch, calls)

    response = client.get(f"/venue-photos/{_photo_token()}/image", params={"w": "600"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/jpeg")
    assert response.content == b"\xff\xd8\xffJPEGDATA"
    assert response.headers["cache-control"].startswith("private")
    assert calls[1][1]["params"]["maxWidthPx"] == 600
    assert calls[1][1]["params"]["key"] == "test-server-key"

    again = client.get(f"/venue-photos/{_photo_token()}/image", params={"w": "600"})
    assert again.status_code == 200
    assert len(calls) == 2, "두 번째 요청은 캐시를 써야 한다"


def test_image_proxy_rejects_bad_or_expired_token(client, monkeypatch):
    _client(monkeypatch)
    assert client.get("/venue-photos/not-a-token/image").status_code == 404
    assert client.get(f"/venue-photos/{_photo_token()}_extra/image").status_code == 404

    token = _photo_token()
    expires = int(token.rsplit("_", 2)[1])
    monkeypatch.setattr(venue_photos.time, "time", lambda: expires + 1)
    assert client.get(f"/venue-photos/{token}/image").status_code == 404


def test_image_proxy_404_when_provider_has_no_photo(client, monkeypatch):
    venue_photos.clear_image_cache()
    _client(monkeypatch, details_status=403)
    assert client.get(f"/venue-photos/{_photo_token()}/image").status_code == 404


def test_image_proxy_404_when_media_fails(client, monkeypatch):
    venue_photos.clear_image_cache()
    _client(monkeypatch, media_status=404)
    assert client.get(f"/venue-photos/{_photo_token()}/image").status_code == 404


def test_image_proxy_without_server_key_is_404(client, monkeypatch):
    monkeypatch.setattr(venue_photos, "lookup_key", lambda: "")
    assert client.get(f"/venue-photos/{_photo_token()}/image").status_code == 404


def test_webview_gallery_page_still_renders(client, monkeypatch):
    """웹뷰 폴백용 HTML 은 그대로 둔다(이미지 프록시가 실패할 때 앱이 쓴다)."""
    monkeypatch.setattr(venue_photos, "browser_key", lambda: "test-browser-key")
    response = client.get(f"/venue-photos/{_photo_token()}")
    assert response.status_code == 200
    assert 'place="ChIJ_image"' in response.text
