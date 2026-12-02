"""소셜 로그인 콜백 브릿지."""

import pytest


@pytest.mark.parametrize(("provider", "query"), [
    ("kakao", "code=abc%2B123&state=a+b&scope=one&scope=two"),
    ("naver", "error=access_denied&error_description=not%20allowed"),
    ("google", "id_token=a.b.c&state=s&access_token=t"),
    ("google", ""),
])
def test_callback_preserves_query(client, provider, query):
    suffix = f"?{query}" if query else ""
    result = client.get(f"/api/auth/{provider}/callback{suffix}", follow_redirects=False)
    assert result.status_code == 302
    assert result.headers["Location"] == f"pinmap://auth/{provider}{suffix}"
    assert result.headers["Cache-Control"] == "no-store"


def test_unknown_callback_provider(client):
    result = client.get("/api/auth/apple/callback", follow_redirects=False)
    assert result.status_code == 404
    assert result.json()["error"]["code"] == "unknown_provider"


@pytest.fixture
def google_credentials(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "google-test-client")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "google-test-secret")
    monkeypatch.delenv("GOOGLE_REDIRECT_URI", raising=False)


def test_google_callback_exchanges_code(client, monkeypatch, google_credentials):
    import httpx

    def exchange(url, *, data, timeout):
        assert url == "https://oauth2.googleapis.com/token"
        assert timeout > 0
        assert data == {
            "grant_type": "authorization_code",
            "client_id": "google-test-client",
            "client_secret": "google-test-secret",
            "redirect_uri": "http://testserver/api/auth/google/callback",
            "code": "a+b",
        }
        return httpx.Response(200, json={"id_token": "one.two.three", "access_token": "private"})

    monkeypatch.setattr(httpx, "post", exchange)
    result = client.get("/api/auth/google/callback?code=a%2Bb&state=x%2By", follow_redirects=False)
    assert result.status_code == 302
    assert result.headers["Location"] == "pinmap://auth/google?id_token=one.two.three&state=x%2By"
    assert result.headers["Cache-Control"] == "no-store"


def test_google_callback_exchange_failure(client, monkeypatch, google_credentials):
    from urllib.parse import parse_qs, urlsplit

    import httpx

    calls = []

    def exchange(url, *, data, timeout):
        calls.append(data)
        return httpx.Response(400, json={"error": "invalid_grant", "error_description": "민감한 원문"})

    monkeypatch.setattr(httpx, "post", exchange)
    monkeypatch.setenv("GOOGLE_REDIRECT_URI", "https://example.com/api/auth/google/callback")
    result = client.get("/api/auth/google/callback?code=expired&state=keep", follow_redirects=False)
    assert result.status_code == 302
    assert result.headers["Cache-Control"] == "no-store"
    assert len(calls) == 1 and calls[0]["redirect_uri"] == "https://example.com/api/auth/google/callback"
    target = urlsplit(result.headers["Location"])
    assert (target.scheme, target.netloc, target.path) == ("pinmap", "auth", "/google")
    assert parse_qs(target.query) == {
        "error": ["invalid_token"],
        "error_description": ["구글 로그인 인가 코드를 확인할 수 없어요. 다시 로그인해 주세요."],
        "state": ["keep"],
    }


def test_google_post_code_exchanges_then_verifies(client, monkeypatch, google_credentials):
    import httpx

    from app import auth

    token = "google.test.id-token"
    redirect = "https://example.com/api/auth/google/callback"
    verifier = "p" * 43

    def exchange(url, *, data, timeout):
        assert url == auth.GOOGLE_TOKEN_URL
        assert data["redirect_uri"] == redirect
        assert data["code"] == "post-code"
        assert data["code_verifier"] == verifier
        return httpx.Response(200, json={"id_token": token})

    def verify(received):
        assert received == token
        return {"sub": "google-code-exchange", "name": "구글 사용자"}

    monkeypatch.setattr(httpx, "post", exchange)
    monkeypatch.setattr(auth, "verify_google_identity_token", verify)
    result = client.post("/api/auth/google", json={
        "code": "post-code", "redirect_uri": redirect, "code_verifier": verifier,
    })
    assert result.status_code == 200
    assert result.json()["user"]["provider"] == "google"
    assert result.json()["access_token"]
    assert client.post("/api/auth/google", json={"code": "missing-uri"}).status_code == 422
