"""인증: HMAC-SHA256 액세스 토큰 + Apple/Google identity token 검증.

- 앱(모바일)은 Sign in with Apple / Google 로 identity token을 받아 서버에 보내고,
  서버가 그것을 검증한 뒤 **자체 액세스 토큰**(JWT, HS256)을 발급한다.
- 이후 모든 API는 `Authorization: Bearer <access_token>` 하나로 인증한다.
- 토큰 서명 키는 `PINMAP_AUTH_SECRET`. `PINMAP_AUTH_REQUIRED=true`인데 키가 없으면
  서버가 뜨지 않는다(개발 기본값으로 운영을 돌리는 사고를 막는다).
- Apple/Google 토큰 검증은 공개 JWKS(RS256)로 한다. 테스트·로컬에서는
  `PINMAP_ALLOW_DEV_TOKENS=true` + `make_dev_identity_token()` 또는
  `set_identity_verifier()` 훅으로 네트워크 없이 검증할 수 있다.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from . import db

ISSUER = "pinmap"
DEV_ISSUER = "pinmap-dev"
ALG = "HS256"
DEFAULT_TOKEN_TTL = 7 * 24 * 3600  # 7일

APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys"
APPLE_ISSUER = "https://appleid.apple.com"
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}

_DEV_SECRET = b"pinmap-local-dev-secret-change-me"
_TRUTHY = {"1", "true", "yes", "on"}


class AuthError(Exception):
    """401로 돌려줄 인증 오류. `code`는 API 오류 형식의 code로 그대로 쓰인다."""

    status_code = 401

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in _TRUTHY


def auth_required() -> bool:
    """`PINMAP_AUTH_REQUIRED=true`면 토큰 없는 요청을 401로 거절한다."""
    return _env_flag("PINMAP_AUTH_REQUIRED", False)


def dev_tokens_allowed() -> bool:
    return _env_flag("PINMAP_ALLOW_DEV_TOKENS", False)


def guest_login_allowed() -> bool:
    """게스트(체험) 로그인 허용 여부. 기본은 켜 두고, 운영에서 끄려면 env로 끈다."""
    return _env_flag("PINMAP_ALLOW_GUEST_LOGIN", True)


def token_ttl() -> int:
    try:
        return max(60, int(os.environ.get("PINMAP_TOKEN_TTL", DEFAULT_TOKEN_TTL)))
    except ValueError:
        return DEFAULT_TOKEN_TTL


def secret() -> bytes:
    raw = (os.environ.get("PINMAP_AUTH_SECRET") or "").strip()
    if raw:
        return raw.encode("utf-8")
    if auth_required():
        raise RuntimeError(
            "PINMAP_AUTH_REQUIRED=true 로 운영하려면 PINMAP_AUTH_SECRET을 설정해야 합니다."
        )
    return _DEV_SECRET


def validate_config() -> None:
    """앱 시작 시 설정을 점검한다(잘못된 설정으로 조용히 뜨는 것을 막는다)."""
    secret()


# --------------------------------------------------------------------------- #
# JWT (HS256) — 외부 라이브러리 없이 RFC 7519 최소 구현
# --------------------------------------------------------------------------- #
def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    try:
        return base64.urlsafe_b64decode(text + padding)
    except (ValueError, TypeError) as exc:
        raise AuthError("invalid_token", "로그인 토큰 형식이 올바르지 않아요.") from exc


def _json_segment(value: dict[str, Any]) -> str:
    return _b64url_encode(json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))


def encode_jwt(payload: dict[str, Any], *, header: dict[str, Any] | None = None, key: bytes | None = None) -> str:
    key = key or secret()
    head = header or {"alg": ALG, "typ": "JWT"}
    signing_input = f"{_json_segment(head)}.{_json_segment(payload)}"
    signature = hmac.new(key, signing_input.encode("ascii"), hashlib.sha256).digest()
    return f"{signing_input}.{_b64url_encode(signature)}"


def _split_jwt(token: str) -> tuple[dict[str, Any], dict[str, Any], bytes, bytes]:
    parts = (token or "").split(".")
    if len(parts) != 3 or not all(parts):
        raise AuthError("invalid_token", "로그인 토큰 형식이 올바르지 않아요.")
    try:
        header = json.loads(_b64url_decode(parts[0]))
        payload = json.loads(_b64url_decode(parts[1]))
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise AuthError("invalid_token", "로그인 토큰 형식이 올바르지 않아요.") from exc
    if not isinstance(header, dict) or not isinstance(payload, dict):
        raise AuthError("invalid_token", "로그인 토큰 형식이 올바르지 않아요.")
    return header, payload, parts[0].encode("ascii") + b"." + parts[1].encode("ascii"), _b64url_decode(parts[2])


def _now_ts(now: datetime | None) -> int:
    return int(now.timestamp()) if now else int(time.time())


def _check_claims(
    payload: dict[str, Any],
    *,
    issuer: str | None = None,
    now: datetime | None = None,
    leeway: int = 0,
) -> None:
    stamps = _now_ts(now)
    if issuer is not None and payload.get("iss") != issuer:
        raise AuthError("invalid_token", "이 서비스의 로그인 토큰이 아니에요.")
    exp = payload.get("exp")
    if exp is not None and stamps >= int(exp) + leeway:
        raise AuthError("token_expired", "로그인 유효 시간이 지났어요. 다시 로그인해 주세요.")
    nbf = payload.get("nbf")
    if nbf is not None and stamps + leeway < int(nbf):
        raise AuthError("invalid_token", "아직 사용할 수 없는 로그인 토큰이에요.")


def decode_hs256_jwt(
    token: str,
    *,
    key: bytes | None = None,
    issuer: str | None = None,
    now: datetime | None = None,
    leeway: int = 0,
) -> dict[str, Any]:
    header, payload, signing_input, signature = _split_jwt(token)
    if header.get("alg") != ALG:
        raise AuthError("invalid_token", "지원하지 않는 로그인 토큰 방식이에요.")
    expected = hmac.new(key or secret(), signing_input, hashlib.sha256).digest()
    if not hmac.compare_digest(expected, signature):
        raise AuthError("invalid_token", "로그인 토큰 서명을 확인할 수 없어요.")
    _check_claims(payload, issuer=issuer, now=now, leeway=leeway)
    return payload


def create_access_token(
    user_id: str,
    *,
    provider: str | None = None,
    ttl: int | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    lifetime = token_ttl() if ttl is None else int(ttl)
    issued = now or datetime.now(UTC)
    claims: dict[str, Any] = {
        "sub": user_id,
        "iss": ISSUER,
        "iat": int(issued.timestamp()),
        "exp": int((issued + timedelta(seconds=lifetime)).timestamp()),
    }
    if provider:
        claims["provider"] = provider
    return {"access_token": encode_jwt(claims), "token_type": "Bearer", "expires_in": lifetime}


def decode_access_token(token: str, *, now: datetime | None = None) -> dict[str, Any]:
    claims = decode_hs256_jwt(token, issuer=ISSUER, now=now)
    if not claims.get("sub"):
        raise AuthError("invalid_token", "로그인 토큰에 사용자 정보가 없어요.")
    return claims


# --------------------------------------------------------------------------- #
# Apple / Google identity token (RS256 + JWKS)
# --------------------------------------------------------------------------- #
_JWKS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_JWKS_TTL = 3600.0
_OVERRIDES: dict[str, Callable[[str], dict[str, Any]]] = {}


def set_identity_verifier(provider: str, verifier: Callable[[str], dict[str, Any]] | None) -> None:
    """테스트·개발용 검증 훅. `None`을 주면 원래 검증으로 돌아간다."""
    if verifier is None:
        _OVERRIDES.pop(provider, None)
    else:
        _OVERRIDES[provider] = verifier


def reset_identity_verifiers() -> None:
    _OVERRIDES.clear()


def clear_jwks_cache() -> None:
    _JWKS_CACHE.clear()


def _fetch_jwks(url: str) -> dict[str, Any]:
    # 지연 임포트: 오프라인 테스트에서 네트워크 의존을 만들지 않는다.
    # 타임아웃·전송 오류·5xx만 짧게 재시도하고, 4xx는 곧바로 실패로 돌린다.
    from .http_retry import get_with_retry

    response = get_with_retry(url, timeout=5.0)
    response.raise_for_status()
    body = response.json()
    if not isinstance(body, dict):
        raise AuthError("invalid_token", "로그인 키를 읽지 못했어요.")
    return body


def _get_jwks(url: str, *, force: bool = False, fetcher: Callable[[str], dict[str, Any]] | None = None) -> dict[str, Any]:
    cached = _JWKS_CACHE.get(url)
    if cached and not force and time.monotonic() - cached[0] < _JWKS_TTL:
        return cached[1]
    try:
        body = (fetcher or _fetch_jwks)(url)
    except AuthError:
        raise
    except Exception as exc:  # 네트워크 오류는 401로 감싼다(설정 문제를 사용자에게 노출하지 않는다)
        if cached:
            return cached[1]
        raise AuthError("invalid_token", "로그인 키를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.") from exc
    _JWKS_CACHE[url] = (time.monotonic(), body)
    return body


def _rsa_public_key(jwk: dict[str, Any]) -> Any:
    from cryptography.hazmat.primitives.asymmetric import rsa

    modulus = int.from_bytes(_b64url_decode(jwk["n"]), "big")
    exponent = int.from_bytes(_b64url_decode(jwk["e"]), "big")
    return rsa.RSAPublicNumbers(exponent, modulus).public_key()


def verify_rs256_jwt(token: str, jwks: dict[str, Any]) -> dict[str, Any]:
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    header, payload, signing_input, signature = _split_jwt(token)
    if header.get("alg") != "RS256":
        raise AuthError("invalid_token", "지원하지 않는 로그인 토큰 방식이에요.")
    keys = [key for key in jwks.get("keys", []) if header.get("kid") in (None, key.get("kid"))]
    if not keys:
        raise AuthError("invalid_token", "로그인 서명 키를 찾지 못했어요.")
    for jwk in keys:
        try:
            _rsa_public_key(jwk).verify(signature, signing_input, padding.PKCS1v15(), hashes.SHA256())
        except (InvalidSignature, ValueError, KeyError):
            continue
        return payload
    raise AuthError("invalid_token", "로그인 토큰 서명이 올바르지 않아요.")


def make_dev_identity_token(
    provider: str,
    sub: str,
    *,
    email: str | None = None,
    name: str | None = None,
    ttl: int = 300,
    now: datetime | None = None,
) -> str:
    """개발·테스트용 identity token(HS256). `PINMAP_ALLOW_DEV_TOKENS=true`일 때만 통과한다."""
    issued = now or datetime.now(UTC)
    claims: dict[str, Any] = {
        "iss": DEV_ISSUER,
        "aud": DEV_ISSUER,
        "sub": sub,
        "provider": provider,
        "iat": int(issued.timestamp()),
        "exp": int((issued + timedelta(seconds=ttl)).timestamp()),
    }
    if email:
        claims["email"] = email
    if name:
        claims["name"] = name
    return encode_jwt(claims)


def _dev_claims(token: str, provider: str, *, now: datetime | None = None) -> dict[str, Any]:
    claims = decode_hs256_jwt(token, issuer=DEV_ISSUER, now=now)
    if claims.get("provider") != provider or not claims.get("sub"):
        raise AuthError("invalid_token", "개발용 로그인 토큰이 올바르지 않아요.")
    return claims


def _header_alg(token: str) -> str | None:
    try:
        header, _, _, _ = _split_jwt(token)
    except AuthError:
        return None
    return str(header.get("alg") or "")


def verify_apple_identity_token(token: str, *, now: datetime | None = None) -> dict[str, Any]:
    override = _OVERRIDES.get("apple")
    if override:
        return override(token)
    if dev_tokens_allowed() and _header_alg(token) == ALG:
        return _dev_claims(token, "apple", now=now)
    jwks = _get_jwks(APPLE_JWKS_URL)
    try:
        claims = verify_rs256_jwt(token, jwks)
    except AuthError:
        # 키가 교체된 경우를 한 번만 다시 시도한다.
        claims = verify_rs256_jwt(token, _get_jwks(APPLE_JWKS_URL, force=True))
    _check_claims(claims, issuer=APPLE_ISSUER, now=now)
    audience = (os.environ.get("PINMAP_APPLE_CLIENT_ID") or "").strip()
    if audience and claims.get("aud") != audience:
        raise AuthError("invalid_token", "이 앱의 Apple 로그인 토큰이 아니에요.")
    if not claims.get("sub"):
        raise AuthError("invalid_token", "Apple 로그인 토큰에 사용자 정보가 없어요.")
    return claims


def verify_google_identity_token(token: str, *, now: datetime | None = None) -> dict[str, Any]:
    override = _OVERRIDES.get("google")
    if override:
        return override(token)
    if dev_tokens_allowed() and _header_alg(token) == ALG:
        return _dev_claims(token, "google", now=now)
    jwks = _get_jwks(GOOGLE_JWKS_URL)
    try:
        claims = verify_rs256_jwt(token, jwks)
    except AuthError:
        claims = verify_rs256_jwt(token, _get_jwks(GOOGLE_JWKS_URL, force=True))
    if claims.get("iss") not in GOOGLE_ISSUERS:
        raise AuthError("invalid_token", "Google 로그인 토큰 발급자가 올바르지 않아요.")
    _check_claims(claims, now=now)
    audience = (os.environ.get("PINMAP_GOOGLE_CLIENT_ID") or "").strip()
    if audience and claims.get("aud") != audience:
        raise AuthError("invalid_token", "이 앱의 Google 로그인 토큰이 아니에요.")
    if not claims.get("sub"):
        raise AuthError("invalid_token", "Google 로그인 토큰에 사용자 정보가 없어요.")
    return claims


# --------------------------------------------------------------------------- #
# 요청 인증
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class AuthContext:
    """요청 하나의 인증 결과. 로그인 전이면 `user`가 None이고 소유자 범위도 None(로컬 체험)."""

    user: dict[str, Any] | None = None

    @property
    def owner_id(self) -> str | None:
        return self.user["id"] if self.user else None

    @property
    def authenticated(self) -> bool:
        return self.user is not None


def authenticate(token: str | None) -> AuthContext:
    token = (token or "").strip()
    if not token:
        if auth_required():
            raise AuthError("unauthorized", "로그인이 필요해요. 먼저 로그인해 주세요.")
        return AuthContext()
    claims = decode_access_token(token)
    user = db.get_user(claims["sub"])
    if not user:
        raise AuthError("unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    return AuthContext(user=user)
