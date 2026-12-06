"""계정 삭제 Apple 토큰 회수(5.1.1(v))와 Apple 서버 알림."""

from __future__ import annotations

from types import SimpleNamespace

from app import auth, db


def _configure_apple(monkeypatch, key):
    from cryptography.hazmat.primitives import serialization

    pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    monkeypatch.setenv("PINMAP_APPLE_CLIENT_ID", "com.seowoo.pinmap")
    monkeypatch.setenv("PINMAP_APPLE_TEAM_ID", "TEAM123456")
    monkeypatch.setenv("PINMAP_APPLE_KEY_ID", "KEY1234567")
    monkeypatch.setenv("PINMAP_APPLE_PRIVATE_KEY", pem)
    auth.reset_apple_secret_cache()


def _ec_key():
    from cryptography.hazmat.primitives.asymmetric import ec

    return ec.generate_private_key(ec.SECP256R1())


def _ok(body):
    return SimpleNamespace(status_code=200, json=lambda: body)


# --------------------------------------------------------------------------- #
# client secret (ES256 JWT)
# --------------------------------------------------------------------------- #
def test_apple_client_secret_is_es256_jwt(monkeypatch):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

    key = _ec_key()
    _configure_apple(monkeypatch, key)
    token = auth.apple_client_secret()
    header, claims, signing_input, signature = auth._split_jwt(token)
    assert header == {"alg": "ES256", "kid": "KEY1234567"}
    assert claims["iss"] == "TEAM123456"
    assert claims["aud"] == auth.APPLE_ISSUER
    assert claims["sub"] == "com.seowoo.pinmap"
    assert claims["exp"] - claims["iat"] > 3600
    r = int.from_bytes(signature[:32], "big")
    s = int.from_bytes(signature[32:], "big")
    key.public_key().verify(encode_dss_signature(r, s), signing_input, ec.ECDSA(hashes.SHA256()))


def test_apple_client_secret_requires_config(monkeypatch):
    monkeypatch.delenv("PINMAP_APPLE_TEAM_ID", raising=False)
    auth.reset_apple_secret_cache()
    assert auth.apple_server_configured() is False
    try:
        auth.apple_client_secret()
    except auth.AuthError as exc:
        assert exc.code == "apple_not_configured"
    else:  # pragma: no cover
        raise AssertionError("설정이 없는데 client secret 이 만들어졌다")


# --------------------------------------------------------------------------- #
# 로그인에서 코드 교환 → 계정 삭제에서 회수
# --------------------------------------------------------------------------- #
def test_apple_login_stores_refresh_token_and_delete_revokes(client, monkeypatch, bearer):
    _configure_apple(monkeypatch, _ec_key())
    calls: list[tuple[str, dict]] = []

    def fake_call(label, method, url, **kwargs):
        calls.append((url, kwargs.get("data") or {}))
        if url == auth.APPLE_TOKEN_URL:
            return _ok({"refresh_token": "rt-abc", "access_token": "at-abc"})
        return _ok({})

    monkeypatch.setattr(auth, "_call", fake_call)
    identity = auth.make_dev_identity_token("apple", "apple-sub-1")
    login = client.post(
        "/api/auth/apple",
        json={"identity_token": identity, "authorization_code": "auth-code-1"},
    )
    assert login.status_code == 200, login.text
    user_id = login.json()["user"]["id"]
    assert calls[0][0] == auth.APPLE_TOKEN_URL
    assert calls[0][1]["grant_type"] == "authorization_code"
    assert calls[0][1]["code"] == "auth-code-1"
    assert db.apple_refresh_token(user_id) == "rt-abc"

    deleted = client.delete("/api/auth/me", headers=bearer(login.json()["access_token"]))
    assert deleted.status_code == 200, deleted.text
    body = deleted.json()
    assert body["deleted"] is True
    assert body["apple_revoked"] is True
    assert body["apple_revoke_skipped"] is False
    assert calls[-1][0] == auth.APPLE_REVOKE_URL
    assert calls[-1][1]["token"] == "rt-abc"
    assert calls[-1][1]["token_type_hint"] == "refresh_token"
    assert db.get_user(user_id) is None


def test_apple_login_survives_exchange_failure(client, monkeypatch):
    _configure_apple(monkeypatch, _ec_key())
    monkeypatch.setattr(auth, "_call", lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("boom")))
    identity = auth.make_dev_identity_token("apple", "apple-sub-2")
    login = client.post(
        "/api/auth/apple",
        json={"identity_token": identity, "authorization_code": "auth-code-2"},
    )
    assert login.status_code == 200, login.text
    assert db.apple_refresh_token(login.json()["user"]["id"]) is None


def test_delete_without_apple_config_still_deletes(client, login, bearer):
    user = login("apple", "apple-sub-3")
    deleted = client.delete("/api/auth/me", headers=bearer(user["access_token"]))
    assert deleted.status_code == 200
    body = deleted.json()
    assert body["apple_revoked"] is False
    assert body["apple_revoke_skipped"] is True


def test_delete_continues_when_revoke_call_fails(client, monkeypatch, bearer):
    from cryptography.hazmat.primitives import serialization

    key = _ec_key()
    _configure_apple(monkeypatch, key)
    identity = auth.make_dev_identity_token("apple", "apple-sub-4")
    login = client.post("/api/auth/apple", json={"identity_token": identity}).json()
    db.set_apple_refresh_token(login["user"]["id"], "rt-fail")
    monkeypatch.setattr(auth, "_call", lambda *args, **kwargs: (_ for _ in ()).throw(RuntimeError("down")))

    deleted = client.delete("/api/auth/me", headers=bearer(login["access_token"]))
    assert deleted.status_code == 200
    assert deleted.json()["apple_revoked"] is False
    assert db.get_user(login["user"]["id"]) is None
    _ = serialization  # import 유지(테스트 환경 확인)


# --------------------------------------------------------------------------- #
# Apple 서버 알림(S2S)
# --------------------------------------------------------------------------- #
def test_apple_notification_credential_revoked_clears_token(client, monkeypatch):
    identity = auth.make_dev_identity_token("apple", "apple-sub-5")
    login = client.post("/api/auth/apple", json={"identity_token": identity}).json()
    db.set_apple_refresh_token(login["user"]["id"], "rt-s2s")
    monkeypatch.setattr(
        auth,
        "verify_apple_notification",
        lambda payload: {"type": "credential-revoked", "sub": "apple-sub-5"},
    )
    response = client.post("/api/auth/apple/notifications", json={"payload": "signed.jws.value"})
    assert response.status_code == 200, response.text
    assert response.json() == {"received": True, "type": "credential-revoked", "handled": True}
    assert db.apple_refresh_token(login["user"]["id"]) is None


def test_apple_notification_account_deleted_removes_user(client, monkeypatch, bearer):
    identity = auth.make_dev_identity_token("apple", "apple-sub-6")
    login = client.post("/api/auth/apple", json={"identity_token": identity}).json()
    client.post("/api/places", json={"name": "지울 곳"}, headers=bearer(login["access_token"]))
    monkeypatch.setattr(
        auth,
        "verify_apple_notification",
        lambda payload: {"type": "account-deleted", "sub": "apple-sub-6"},
    )
    response = client.post("/api/auth/apple/notifications", json={"payload": "signed.jws.value"})
    assert response.status_code == 200
    assert response.json()["handled"] is True
    assert db.get_user(login["user"]["id"]) is None


def test_apple_notification_requires_payload(client):
    assert client.post("/api/auth/apple/notifications", json={}).status_code == 400


def test_apple_notification_rejects_bad_signature(client, monkeypatch):
    def reject(payload):
        raise auth.AuthError("invalid_request", "bad", status_code=400)

    monkeypatch.setattr(auth, "verify_apple_notification", reject)
    response = client.post("/api/auth/apple/notifications", json={"payload": "x.y.z"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"
