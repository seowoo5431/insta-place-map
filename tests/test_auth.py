"""인증·계정 삭제·사용자 격리·랭킹 집계 테스트 (네트워크 없이)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app import auth, db

KAKAO_URL = "http://place.map.kakao.com/1234567"


# --------------------------------------------------------------------------- #
# 액세스 토큰 (JWT)
# --------------------------------------------------------------------------- #
def test_access_token_roundtrip():
    issued = auth.create_access_token("us_abc", provider="apple")
    claims = auth.decode_access_token(issued["access_token"])
    assert claims["sub"] == "us_abc"
    assert claims["iss"] == auth.ISSUER
    assert claims["provider"] == "apple"
    assert issued["token_type"] == "Bearer"
    assert issued["expires_in"] == auth.token_ttl()


def test_expired_access_token_is_rejected():
    past = datetime.now(UTC) - timedelta(hours=2)
    token = auth.create_access_token("us_abc", ttl=60, now=past)["access_token"]
    with pytest.raises(auth.AuthError) as exc:
        auth.decode_access_token(token)
    assert exc.value.code == "token_expired"


def test_token_with_wrong_secret_is_rejected(monkeypatch):
    token = auth.encode_jwt({"sub": "us_abc", "iss": auth.ISSUER, "exp": 9_999_999_999}, key=b"other-secret")
    with pytest.raises(auth.AuthError) as exc:
        auth.decode_access_token(token)
    assert exc.value.code == "invalid_token"


def test_alg_none_token_is_rejected():
    import base64
    import json

    def segment(value: dict) -> str:
        return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()

    token = f"{segment({'alg': 'none', 'typ': 'JWT'})}.{segment({'sub': 'us_abc'})}."
    with pytest.raises(auth.AuthError) as exc:
        auth.decode_access_token(token)
    assert exc.value.code == "invalid_token"

    # 서명 없이 헤더만 'none'으로 바꾼 토큰도 통과하지 않는다.
    none_with_signature = f"{segment({'alg': 'none', 'typ': 'JWT'})}.{segment({'sub': 'us_abc'})}.{segment({'x': 1})}"
    with pytest.raises(auth.AuthError):
        auth.decode_access_token(none_with_signature)


def test_malformed_token_is_rejected():
    with pytest.raises(auth.AuthError):
        auth.decode_access_token("not-a-jwt")


# --------------------------------------------------------------------------- #
# 로그인 API
# --------------------------------------------------------------------------- #
def test_guest_login_returns_token_and_user(client):
    response = client.post("/api/auth/guest", json={"display_name": "체험 계정"})
    assert response.status_code == 200
    body = response.json()
    assert body["access_token"]
    assert body["token_type"] == "Bearer"
    assert body["user"]["provider"] == "guest"
    assert body["user"]["display_name"] == "체험 계정"
    assert "provider_sub" not in body["user"]

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200
    assert me.json()["user"]["id"] == body["user"]["id"]
    assert me.json()["stats"]["total"] == 0


def test_guest_login_can_be_disabled(client, monkeypatch):
    monkeypatch.setenv("PINMAP_ALLOW_GUEST_LOGIN", "false")
    response = client.post("/api/auth/guest", json={})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "guest_login_disabled"


def test_apple_login_creates_user_and_returns_me(client, login, bearer):
    first = login("apple", "apple-sub-1", email="seo@example.com", name="서우")
    assert first["user"]["provider"] == "apple"
    assert first["user"]["display_name"] == "서우"

    me = client.get("/api/auth/me", headers=bearer(first["access_token"]))
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "seo@example.com"

    # 같은 sub로 다시 로그인하면 같은 사용자다.
    second = login("apple", "apple-sub-1")
    assert second["user"]["id"] == first["user"]["id"]
    assert second["user"]["display_name"] == "서우"  # 이름이 없는 재로그인은 기존 값을 덮지 않는다


def test_google_login_with_verifier_hook(client):
    auth.set_identity_verifier(
        "google", lambda token: {"sub": "google-1", "email": "g@example.com", "name": "지민"}
    )
    response = client.post("/api/auth/google", json={"id_token": "x" * 20})
    assert response.status_code == 200
    assert response.json()["user"]["provider"] == "google"
    assert response.json()["user"]["display_name"] == "지민"


def test_tampered_identity_token_is_401(client):
    token = auth.make_dev_identity_token("apple", "apple-sub-2")
    head, payload, signature = token.split(".")
    tampered = f"{head}.{payload}.{'A' * len(signature)}"
    response = client.post("/api/auth/apple", json={"identity_token": tampered})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_apple_login_requires_identity_token(client):
    response = client.post("/api/auth/apple", json={})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


def test_me_without_token_is_401(client):
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_expired_token_gets_token_expired_code(client, login):
    body = login()
    user_id = body["user"]["id"]
    past = datetime.now(UTC) - timedelta(days=60)
    expired = auth.create_access_token(user_id, ttl=60, now=past)["access_token"]
    response = client.get("/api/places", headers={"Authorization": f"Bearer {expired}"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "token_expired"


def test_non_bearer_authorization_header_is_401(client):
    response = client.get("/api/places", headers={"Authorization": "Basic dXNlcjpwYXNz"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_token_of_unknown_user_is_401(client):
    token = auth.create_access_token("us_missing")["access_token"]
    response = client.get("/api/places", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


# --------------------------------------------------------------------------- #
# 사용자 격리
# --------------------------------------------------------------------------- #
def test_places_are_isolated_between_users(client, login, bearer):
    a = login("apple", "user-a")
    b = login("apple", "user-b")

    created = client.post(
        "/api/places",
        json={"name": "A의 카페", "region": "성수동", "category": "카페"},
        headers=bearer(a["access_token"]),
    )
    assert created.status_code == 201
    place = created.json()
    assert "owner_id" not in place  # 소유자 id는 응답에 노출하지 않는다
    assert place["canonical_place_key"]

    # A는 자기 장소를 본다.
    a_list = client.get("/api/places", headers=bearer(a["access_token"])).json()
    assert [item["name"] for item in a_list["items"]] == ["A의 카페"]

    # B에게는 목록·상세·수정·삭제가 모두 보이지 않는다.
    b_list = client.get("/api/places", headers=bearer(b["access_token"])).json()
    assert b_list["items"] == []
    assert client.get(f"/api/places/{place['id']}", headers=bearer(b["access_token"])).status_code == 404
    assert client.patch(f"/api/places/{place['id']}", json={"rating": 5}, headers=bearer(b["access_token"])).status_code == 404
    assert client.delete(f"/api/places/{place['id']}", headers=bearer(b["access_token"])).status_code == 404

    # B의 수정·삭제 시도 뒤에도 A의 장소는 그대로다.
    still = client.get(f"/api/places/{place['id']}", headers=bearer(a["access_token"]))
    assert still.status_code == 200
    assert still.json()["rating"] == 0


def test_anonymous_scope_is_separate_from_logged_in_users(client, login, bearer):
    seeded = client.get("/api/places").json()["items"]
    assert seeded and all(item["is_sample"] for item in seeded)

    user = login()
    mine = client.get("/api/places", headers=bearer(user["access_token"])).json()
    assert mine["items"] == []  # 로그인하면 내 장소만 본다(샘플은 로컬 체험 범위)


def test_extract_save_uses_owner_scope(client, login, bearer):
    user = login()
    saved = client.post(
        "/api/places/extract",
        json={"text": "📍성수동 어니언 성수\n팡도르 7,000원 #데이트", "save": True},
        headers=bearer(user["access_token"]),
    )
    assert saved.status_code == 200
    place_id = saved.json()["saved"]["id"]
    assert client.get(f"/api/places/{place_id}").status_code == 404  # 익명 범위에서는 안 보인다

    mine = client.get("/api/places", headers=bearer(user["access_token"])).json()
    assert [item["id"] for item in mine["items"]] == [place_id]


def test_recommendations_are_scoped_to_owner(client, login, bearer):
    a = login()
    b = login()
    client.post("/api/places", json={"name": "A 단골", "tags": ["혼밥"]}, headers=bearer(a["access_token"]))
    result = client.get("/api/recommendations", headers=bearer(b["access_token"])).json()
    assert result["items"] == []


def test_auth_required_blocks_anonymous_requests(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    blocked = client.get("/api/places")
    assert blocked.status_code == 401
    assert blocked.json()["error"]["code"] == "unauthorized"

    user = login()
    ok = client.get("/api/places", headers=bearer(user["access_token"]))
    assert ok.status_code == 200

    # 상태 조회는 토큰 없이도 열려 있어야 앱이 시작 시 서버 상태를 확인할 수 있다.
    assert client.get("/api/health").status_code == 200


def test_meta_reports_auth_state(client):
    assert client.get("/api/meta").json()["auth"] == {"required": False, "authenticated": False}


# --------------------------------------------------------------------------- #
# 계정 삭제
# --------------------------------------------------------------------------- #
def test_delete_account_removes_places_and_invalidates_token(client, login, bearer):
    user = login()
    headers = bearer(user["access_token"])
    place = client.post("/api/places", json={"name": "지울 카페"}, headers=headers).json()
    assert client.get("/api/places", headers=headers).json()["total"] == 1

    deleted = client.delete("/api/auth/me", headers=headers)
    assert deleted.status_code == 200
    assert deleted.json() == {
        "deleted": True,
        "user_id": user["user"]["id"],
        # 개발용 identity token 으로 로그인해 Apple refresh_token 이 없다 → 회수는 건너뛴다.
        "apple_revoked": False,
        "apple_revoke_skipped": True,
        "places_deleted": 1,
        "collections_deleted": 0,
        "folders_deleted": 0,
        "parties_deleted": 0,
        "users_deleted": 1,
    }

    # 같은 토큰으로는 더 이상 아무것도 할 수 없다.
    for method, path in [("get", "/api/places"), ("get", "/api/auth/me"), ("get", f"/api/places/{place['id']}")]:
        response = getattr(client, method)(path, headers=headers)
        assert response.status_code == 401, path
    assert db.get_user(user["user"]["id"]) is None
    assert db.get_place(place["id"]) is None


def test_delete_account_requires_token(client):
    assert client.delete("/api/auth/me").status_code == 401


# --------------------------------------------------------------------------- #
# 랭킹
# --------------------------------------------------------------------------- #
def _save(client, headers, **payload):
    response = client.post("/api/places", json={"name": "같은 가게", "region": "성수동", "category": "카페", **payload}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def test_rankings_aggregate_by_canonical_key(client, login, bearer):
    users = [login("apple", f"ranker-{index}") for index in range(3)]
    for user in users:
        _save(client, bearer(user["access_token"]), source_url=KAKAO_URL)
    # 익명 저장은 save_count에는 들어가지만 user_count에는 들어가지 않는다.
    _save(client, {}, source_url=KAKAO_URL)
    # 다른 가게
    _save(client, bearer(users[0]["access_token"]), name="다른 가게", source_url="http://place.map.kakao.com/999")

    body = client.get("/api/rankings").json()
    top = body["items"][0]
    assert top["key"] == "kakao:1234567"
    assert top["save_count"] == 4
    assert top["user_count"] == 3
    assert top["rank"] == 1
    assert top["has_coords"] in (True, False)
    assert "owner_id" not in top
    assert "user_id" not in top and "email" not in top

    second = body["items"][1]
    assert second["key"] == "kakao:999"
    assert second["save_count"] == 1
    # 샘플 시드는 순위에 없어야 한다.
    assert all(item["key"].startswith(("kakao:", "naver:", "norm:")) for item in body["items"])
    assert "어니언 성수" not in {item["name"] for item in body["items"]}


def test_rankings_period_region_category_filters(client, login, bearer):
    user = login()
    headers = bearer(user["access_token"])
    old = _save(client, headers, name="성수 카페", source_url=KAKAO_URL)
    _save(client, headers, name="연남 식당", region="연남동", category="맛집", source_url="http://place.map.kakao.com/555")

    with db.get_conn() as conn:
        conn.execute("UPDATE places SET created_at = ? WHERE id = ?", ("2026-01-01T10:00:00+09:00", old["id"]))

    week = client.get("/api/rankings", params={"period": "week"}).json()
    assert {item["name"] for item in week["items"]} == {"연남 식당"}

    by_region = client.get("/api/rankings", params={"region": "성수동"}).json()
    assert {item["name"] for item in by_region["items"]} == {"성수 카페"}

    by_category = client.get("/api/rankings", params={"category": "맛집"}).json()
    assert {item["name"] for item in by_category["items"]} == {"연남 식당"}

    everything = client.get("/api/rankings", params={"period": "all"}).json()
    assert len(everything["items"]) == 2


def test_rankings_rejects_invalid_category_and_period(client):
    assert client.get("/api/rankings", params={"category": "한식"}).status_code == 400
    assert client.get("/api/rankings", params={"period": "year"}).status_code == 422


def test_rankings_empty_when_only_samples(client):
    body = client.get("/api/rankings").json()
    assert body["items"] == []
    assert body["total"] == 0


# --------------------------------------------------------------------------- #
# Apple/Google identity token (RS256 + JWKS) — 네트워크 없이 로컬 키로 검증
# --------------------------------------------------------------------------- #
def _b64(data: bytes) -> str:
    import base64

    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _segment(value: dict) -> str:
    import json

    return _b64(json.dumps(value).encode())


def _rsa_key():
    from cryptography.hazmat.primitives.asymmetric import rsa

    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _jwk(key, kid: str = "test-kid") -> dict:
    numbers = key.public_key().public_numbers()

    def encode(value: int) -> str:
        length = (value.bit_length() + 7) // 8
        return _b64(value.to_bytes(length, "big"))

    return {"kty": "RSA", "use": "sig", "alg": "RS256", "kid": kid, "n": encode(numbers.n), "e": encode(numbers.e)}


def _sign_rs256(key, claims: dict, kid: str = "test-kid") -> str:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    signing_input = f"{_segment({'alg': 'RS256', 'kid': kid, 'typ': 'JWT'})}.{_segment(claims)}"
    signature = key.sign(signing_input.encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{signing_input}.{_b64(signature)}"


def _apple_claims(**overrides):
    import time as _time

    claims = {
        "iss": auth.APPLE_ISSUER,
        "aud": "com.seowoo.pinmap",
        "sub": "apple-sub-rs256",
        "email": "me@privaterelay.appleid.com",
        "iat": int(_time.time()),
        "exp": int(_time.time()) + 300,
    }
    claims.update(overrides)
    return claims


def test_apple_identity_token_is_verified_with_jwks(monkeypatch):
    key = _rsa_key()
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": [_jwk(key)]})
    monkeypatch.setenv("PINMAP_APPLE_CLIENT_ID", "com.seowoo.pinmap")

    claims = auth.verify_apple_identity_token(_sign_rs256(key, _apple_claims()))
    assert claims["sub"] == "apple-sub-rs256"
    assert claims["email"] == "me@privaterelay.appleid.com"


def test_apple_identity_token_rejects_wrong_audience(monkeypatch):
    key = _rsa_key()
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": [_jwk(key)]})
    monkeypatch.setenv("PINMAP_APPLE_CLIENT_ID", "com.other.app")

    with pytest.raises(auth.AuthError) as exc:
        auth.verify_apple_identity_token(_sign_rs256(key, _apple_claims()))
    assert exc.value.code == "invalid_token"


def test_apple_identity_token_rejects_expired(monkeypatch):
    key = _rsa_key()
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": [_jwk(key)]})
    monkeypatch.setenv("PINMAP_APPLE_CLIENT_ID", "com.seowoo.pinmap")
    expired = _apple_claims(exp=1_600_000_000)

    with pytest.raises(auth.AuthError) as exc:
        auth.verify_apple_identity_token(_sign_rs256(key, expired))
    assert exc.value.code == "token_expired"


def test_apple_identity_token_rejects_other_signing_key(monkeypatch):
    key = _rsa_key()
    attacker = _rsa_key()
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": [_jwk(key)]})

    with pytest.raises(auth.AuthError) as exc:
        auth.verify_apple_identity_token(_sign_rs256(attacker, _apple_claims()))
    assert exc.value.code == "invalid_token"


def test_dev_identity_token_is_rejected_when_dev_tokens_disabled(monkeypatch):
    monkeypatch.delenv("PINMAP_ALLOW_DEV_TOKENS", raising=False)
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": []})
    token = auth.make_dev_identity_token("apple", "sub-dev")

    with pytest.raises(auth.AuthError) as exc:
        auth.verify_apple_identity_token(token)
    assert exc.value.code == "invalid_token"


def test_google_identity_token_checks_issuer(monkeypatch):
    key = _rsa_key()
    monkeypatch.setattr(auth, "_get_jwks", lambda url, **kwargs: {"keys": [_jwk(key)]})
    monkeypatch.delenv("PINMAP_GOOGLE_CLIENT_ID", raising=False)

    import time as _time

    good = _sign_rs256(key, {"iss": "https://accounts.google.com", "sub": "g-1", "exp": int(_time.time()) + 300})
    assert auth.verify_google_identity_token(good)["sub"] == "g-1"

    bad = _sign_rs256(key, {"iss": "https://evil.example.com", "sub": "g-1", "exp": int(_time.time()) + 300})
    with pytest.raises(auth.AuthError):
        auth.verify_google_identity_token(bad)


def test_auth_required_without_secret_fails_fast(monkeypatch):
    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    monkeypatch.delenv("PINMAP_AUTH_SECRET", raising=False)
    with pytest.raises(RuntimeError):
        auth.validate_config()
