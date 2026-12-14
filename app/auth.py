"""인증: HMAC-SHA256 액세스 토큰 + Apple/Google identity token + 카카오/네이버 OAuth 검증.

- 앱(모바일)은 Sign in with Apple / Google 로 identity token을 받아 서버에 보내고,
  카카오·네이버는 인가 코드(또는 액세스 토큰)를 보낸다. 서버가 그것을 검증한 뒤
  **자체 액세스 토큰**(JWT, HS256)을 발급한다.
- 이후 모든 API는 `Authorization: Bearer <access_token>` 하나로 인증한다.
- 토큰 서명 키는 `PINMAP_AUTH_SECRET`. `PINMAP_AUTH_REQUIRED=true`인데 키가 없으면
  서버가 뜨지 않는다(개발 기본값으로 운영을 돌리는 사고를 막는다).
- Apple/Google 토큰 검증은 공개 JWKS(RS256)로 한다. 카카오·네이버는 각사 API
  (`kauth.kakao.com`, `kapi.kakao.com`, `nid.naver.com`, `openapi.naver.com`)로 확인한다.
  외부 호출은 `app/http_retry.py`의 정책을 그대로 쓴다(4xx 재시도 없음, 5xx·전송 오류만).
- 테스트·로컬에서는 `PINMAP_ALLOW_DEV_TOKENS=true` + `make_dev_identity_token()` 또는
  `set_identity_verifier()` / `set_oauth_transport()` 훅으로 네트워크 없이 검증할 수 있다.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import threading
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
# 계정 삭제(5.1.1(v)) 때 authorizationCode → refresh_token 교환과 회수(/auth/revoke).
APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token"
APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}

# 카카오: 인가 코드는 kauth, 액세스 토큰으로 사용자 조회는 kapi.
KAKAO_TOKEN_URL = "https://kauth.kakao.com/oauth/token"
KAKAO_USERINFO_URL = "https://kapi.kakao.com/v2/user/me"
# 네이버: nid(토큰) → openapi(프로필).
NAVER_TOKEN_URL = "https://nid.naver.com/oauth2.0/token"
NAVER_USERINFO_URL = "https://openapi.naver.com/v1/nid/me"

# 소셜 로그인 설정 키(비밀키는 절대 응답에 내보내지 않는다 — `auth_provider_status()`는 bool만 준다).
APPLE_CLIENT_ID_ENV = "PINMAP_APPLE_CLIENT_ID"
APPLE_TEAM_ID_ENV = "PINMAP_APPLE_TEAM_ID"
APPLE_KEY_ID_ENV = "PINMAP_APPLE_KEY_ID"
# .p8 파일 내용(PKCS8 PEM). 개행은 \n 으로 넣어도 읽는다.
APPLE_PRIVATE_KEY_ENV = "PINMAP_APPLE_PRIVATE_KEY"
GOOGLE_CLIENT_ID_ENV = "GOOGLE_CLIENT_ID"
GOOGLE_LEGACY_CLIENT_ID_ENV = "PINMAP_GOOGLE_CLIENT_ID"
GOOGLE_CLIENT_SECRET_ENV = "GOOGLE_CLIENT_SECRET"
KAKAO_CLIENT_ID_ENV = "KAKAO_REST_API_KEY"
KAKAO_CLIENT_SECRET_ENV = "KAKAO_CLIENT_SECRET"
NAVER_CLIENT_ID_ENV = "NAVER_CLIENT_ID"
NAVER_CLIENT_SECRET_ENV = "NAVER_CLIENT_SECRET"

_DEV_SECRET = b"pinmap-local-dev-secret-change-me"
_TRUTHY = {"1", "true", "yes", "on"}


class AuthError(Exception):
    """인증 오류. `code`는 API 오류 형식의 code로 그대로 쓰인다(기본 401).

    `status_code`를 주면 그 상태로 응답한다(설정 누락 503, 잘못된 요청 400).
    """

    def __init__(self, code: str, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        if status_code is not None:
            self.status_code = status_code

    status_code = 401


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
    """로그인 액세스 토큰만 받는다.

    `typ` 이 없거나 `access` 인 토큰만 통과한다. 파티 캘린더 티켓(`typ: party_calendar`)처럼
    다른 용도로 서명한 토큰을 `Authorization: Bearer` 에 넣어 계정 전체 권한을 얻는 우회를
    막는다(2차 보안 점검 C2).
    """
    claims = decode_hs256_jwt(token, issuer=ISSUER, now=now)
    if claims.get("typ") not in (None, "access"):
        raise AuthError("invalid_token", "로그인 토큰이 아니에요.")
    if not claims.get("sub"):
        raise AuthError("invalid_token", "로그인 토큰에 사용자 정보가 없어요.")
    return claims


# 파티 캘린더(.ics)를 브라우저에서 바로 받기 위한 짧은 서명 티켓.
# 브라우저 주소는 헤더를 못 붙이므로, 멤버에게만 이 티켓이 붙은 주소를 준다(1시간).
CALENDAR_TICKET_TTL = 3600


def create_calendar_ticket(
    party_id: str, user_id: str, *, ttl: int = CALENDAR_TICKET_TTL, now: datetime | None = None,
) -> str:
    """파티 멤버 한 명에게만 쓸 수 있는 1시간짜리 캘린더 티켓."""
    issued = now or datetime.now(UTC)
    return encode_jwt(
        {
            "sub": user_id,
            "iss": ISSUER,
            "typ": "party_calendar",
            "pid": party_id,
            "iat": int(issued.timestamp()),
            "exp": int((issued + timedelta(seconds=ttl)).timestamp()),
        }
    )


def read_calendar_ticket(token: str, *, now: datetime | None = None) -> dict[str, Any] | None:
    if not token:
        return None
    try:
        claims = decode_hs256_jwt(token, issuer=ISSUER, now=now)
    except AuthError:
        return None
    if claims.get("typ") != "party_calendar" or not claims.get("pid") or not claims.get("sub"):
        return None
    return {"party_id": str(claims["pid"]), "user_id": str(claims["sub"])}


# 사진 주소 서명 — 사진 id만으로는 열리지 않게 하고, 서명에 **만료**를 넣는다.
# 앱은 이미지 요청에 헤더를 못 붙이므로 우리 API가 사진을 돌려줄 때 붙여 주는 값이라,
# 볼 수 있는 사람만 받는다. 만료가 지나면 링크를 새로 받아야 해서, 공유를 끄거나
# 폴더·파티에서 나간 뒤 오래된 사진 주소가 계속 열리는 문제를 줄인다(2차 보안 점검 H4).
PHOTO_URL_TTL = 3600


def photo_signature(photo_id: str, expires: int) -> str:
    return hmac.new(secret(), f"photo:{photo_id}:{int(expires)}".encode(), hashlib.sha256).hexdigest()[:32]


def photo_signature_valid(
    photo_id: str, value: str | None, expires: int | None, *, now: datetime | None = None,
) -> bool:
    if not value or not expires:
        return False
    current = int((now or datetime.now(UTC)).timestamp())
    if int(expires) < current:
        return False
    return hmac.compare_digest(photo_signature(photo_id, int(expires)), value)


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
    audience = _google_client_id()
    if audience and claims.get("aud") != audience:
        raise AuthError("invalid_token", "이 앱의 Google 로그인 토큰이 아니에요.")
    if not claims.get("sub"):
        raise AuthError("invalid_token", "Google 로그인 토큰에 사용자 정보가 없어요.")
    return claims


# --------------------------------------------------------------------------- #
# 소셜 로그인 설정 상태 (앱이 미설정 환경에서도 안내할 수 있게 bool만 공개)
# --------------------------------------------------------------------------- #
def _env_value(*names: str) -> str:
    """여러 env 이름 중 처음으로 비어 있지 않은 값. (비밀값 자체를 돌려주므로 응답에 쓰지 않는다)"""
    for name in names:
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return ""


def apple_configured() -> bool:
    return bool(_env_value(APPLE_CLIENT_ID_ENV))


def _google_client_id() -> str:
    return _env_value(GOOGLE_CLIENT_ID_ENV, GOOGLE_LEGACY_CLIENT_ID_ENV)


def google_configured() -> bool:
    return bool(_google_client_id())


def kakao_configured() -> bool:
    return bool(_env_value(KAKAO_CLIENT_ID_ENV))


def naver_configured() -> bool:
    return bool(_env_value(NAVER_CLIENT_ID_ENV) and _env_value(NAVER_CLIENT_SECRET_ENV))


def auth_provider_status() -> dict[str, bool]:
    """현재 서버에 키가 설정된 로그인 방식(`GET /api/meta.auth_providers`).

    **비밀값은 절대 담지 않는다.** 앱은 이 bool로 "아직 설정되지 않았어요"를 안내한다.
    Apple·Google은 클라이언트 id가 없어도 identity token 검증은 동작하지만(aud 미검사),
    운영에서는 둘 다 설정해 두는 것이 맞다.
    """
    return {
        "apple": apple_configured(),
        "google": google_configured(),
        "kakao": kakao_configured(),
        "naver": naver_configured(),
    }


def public_oauth_client_ids() -> dict[str, str | None]:
    """브라우저 인가 URL에 들어가는 공개 식별자만 명시적으로 반환한다."""
    return {
        "kakao": _env_value("PINMAP_PUBLIC_KAKAO_CLIENT_ID") or None,
        "naver": (_env_value(NAVER_CLIENT_ID_ENV) or None) if naver_configured() else None,
        "google": _google_client_id() or None,
    }


def _json_object(response: Any) -> dict[str, Any] | None:
    try:
        body = response.json()
    except Exception:  # 잘못된 JSON·빈 본문은 "확인 실패"로 처리한다
        return None
    return body if isinstance(body, dict) else None


def _call(provider_label: str, method: str, url: str, **kwargs: Any) -> Any:
    """외부 인증 API 호출. 재시도 정책은 `app/http_retry.py`와 같다.

    전송 오류·5xx가 끝까지 이어지면 401(invalid_token)로 감싼다(서버 설정 문제를
    사용자에게 그대로 보여 주지 않는다). 4xx는 재시도 없이 그대로 응답이 온다.
    """
    from . import http_retry

    try:
        if method == "POST":
            return http_retry.post_with_retry(url, timeout=5.0, **kwargs)
        return http_retry.get_with_retry(url, timeout=5.0, **kwargs)
    except Exception as exc:
        raise AuthError(
            "invalid_token", f"{provider_label} 로그인 서버와 통신하지 못했어요. 잠시 뒤 다시 시도해 주세요."
        ) from exc


def _require_config(provider: str, provider_label: str, configured: bool) -> None:
    if not configured:
        raise AuthError(
            "provider_not_configured",
            f"{provider_label} 로그인이 아직 준비되지 않았어요. 다른 방법으로 로그인해 주세요.",
            status_code=503,
        )


def _oauth_input(code: str | None, redirect_uri: str | None, access_token: str | None, provider_label: str) -> str | None:
    """`access_token`이 있으면 그대로, 아니면 `code`+`redirect_uri` 조합을 확인하고 None을 돌려준다."""
    if (access_token or "").strip():
        return access_token.strip()
    if (code or "").strip():
        if not (redirect_uri or "").strip():
            raise AuthError(
                "invalid_request",
                f"{provider_label} 로그인에는 redirect_uri가 함께 필요해요.",
                status_code=400,
            )
        return None
    raise AuthError(
        "invalid_request",
        f"{provider_label} 로그인에는 인가 코드(code)나 액세스 토큰(access_token)이 필요해요.",
        status_code=400,
    )


def exchange_google_code(code: str, redirect_uri: str, code_verifier: str | None = None) -> str:
    """구글 인가 코드를 ID 토큰으로 교환한다."""
    client_id = _google_client_id()
    secret = _env_value(GOOGLE_CLIENT_SECRET_ENV)
    _require_config("google", "구글", bool(client_id and secret))
    data = {
        "grant_type": "authorization_code",
        "client_id": client_id,
        "client_secret": secret,
        "redirect_uri": redirect_uri,
        "code": code,
    }
    if code_verifier:
        data["code_verifier"] = code_verifier
    response = _call("구글", "POST", GOOGLE_TOKEN_URL, data=data)
    token = (_json_object(response) or {}).get("id_token")
    if response.status_code >= 400 or not isinstance(token, str) or not token.strip():
        raise AuthError("invalid_token", "구글 로그인 인가 코드를 확인할 수 없어요. 다시 로그인해 주세요.")
    return token.strip()


def exchange_kakao_code(code: str, redirect_uri: str) -> str:
    """카카오 인가 코드 → 액세스 토큰(`https://kauth.kakao.com/oauth/token`)."""
    data: dict[str, str] = {
        "grant_type": "authorization_code",
        "client_id": _env_value(KAKAO_CLIENT_ID_ENV),
        "redirect_uri": redirect_uri.strip(),
        "code": code.strip(),
    }
    secret = _env_value(KAKAO_CLIENT_SECRET_ENV)
    if secret:
        data["client_secret"] = secret
    response = _call("카카오", "POST", KAKAO_TOKEN_URL, data=data)
    body = _json_object(response)
    token = (body or {}).get("access_token")
    if response.status_code >= 400 or not isinstance(token, str) or not token.strip():
        raise AuthError("invalid_token", "카카오 로그인 인가 코드를 확인할 수 없어요. 다시 로그인해 주세요.")
    return token.strip()


def fetch_kakao_user(access_token: str) -> dict[str, Any]:
    """카카오 액세스 토큰 → `{sub, email, name}` (`https://kapi.kakao.com/v2/user/me`)."""
    response = _call("카카오", "GET", KAKAO_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
    body = _json_object(response)
    if response.status_code >= 400 or body is None:
        raise AuthError("invalid_token", "카카오 로그인이 만료됐어요. 다시 로그인해 주세요.")
    kakao_id = body.get("id")
    if kakao_id is None or str(kakao_id).strip() == "":
        raise AuthError("invalid_token", "카카오 계정 정보를 읽지 못했어요. 다시 로그인해 주세요.")
    account = body.get("kakao_account")
    account = account if isinstance(account, dict) else {}
    profile = account.get("profile")
    profile = profile if isinstance(profile, dict) else {}
    email = account.get("email")
    nickname = profile.get("nickname") or account.get("name")
    return {
        "sub": str(kakao_id).strip(),
        "email": email.strip() if isinstance(email, str) and email.strip() else None,
        "name": nickname.strip() if isinstance(nickname, str) and nickname.strip() else None,
    }


def resolve_kakao_identity(
    *, code: str | None = None, redirect_uri: str | None = None, access_token: str | None = None
) -> dict[str, Any]:
    """카카오 로그인 요청 하나를 사용자 신원으로 바꾼다(인가 코드 우선 또는 액세스 토큰)."""
    _require_config("kakao", "카카오", kakao_configured())
    token = _oauth_input(code, redirect_uri, access_token, "카카오")
    if token is None:
        token = exchange_kakao_code(code or "", redirect_uri or "")
    return fetch_kakao_user(token)


def exchange_naver_code(code: str, state: str, redirect_uri: str) -> str:
    """네이버 인가 코드 → 액세스 토큰(`https://nid.naver.com/oauth2.0/token`).

    네이버는 오류도 HTTP 200 + `error` 필드로 돌려주는 경우가 있어 본문까지 확인한다.
    """
    params = {
        "grant_type": "authorization_code",
        "client_id": _env_value(NAVER_CLIENT_ID_ENV),
        "client_secret": _env_value(NAVER_CLIENT_SECRET_ENV),
        "code": code.strip(),
        "state": state.strip(),
    }
    response = _call("네이버", "GET", NAVER_TOKEN_URL, params=params)
    body = _json_object(response)
    error = (body or {}).get("error")
    token = (body or {}).get("access_token")
    if response.status_code >= 400 or error or not isinstance(token, str) or not token.strip():
        raise AuthError("invalid_token", "네이버 로그인 인가 코드를 확인할 수 없어요. 다시 로그인해 주세요.")
    return token.strip()


def fetch_naver_user(access_token: str) -> dict[str, Any]:
    """네이버 액세스 토큰 → `{sub, email, name}` (`https://openapi.naver.com/v1/nid/me`)."""
    response = _call("네이버", "GET", NAVER_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
    body = _json_object(response)
    result = (body or {}).get("response")
    if response.status_code >= 400 or body is None or body.get("resultcode") not in (None, "00") or not isinstance(result, dict):
        raise AuthError("invalid_token", "네이버 로그인이 만료됐어요. 다시 로그인해 주세요.")
    naver_id = result.get("id")
    if naver_id is None or str(naver_id).strip() == "":
        raise AuthError("invalid_token", "네이버 계정 정보를 읽지 못했어요. 다시 로그인해 주세요.")

    def _text(key: str) -> str | None:
        value = result.get(key)
        return value.strip() if isinstance(value, str) and value.strip() else None

    return {"sub": str(naver_id).strip(), "email": _text("email"), "name": _text("name") or _text("nickname")}


def resolve_naver_identity(
    *,
    code: str | None = None,
    state: str | None = None,
    redirect_uri: str | None = None,
    access_token: str | None = None,
) -> dict[str, Any]:
    """네이버 로그인 요청 하나를 사용자 신원으로 바꾼다(인가 코드+state 또는 액세스 토큰)."""
    _require_config("naver", "네이버", naver_configured())
    token = _oauth_input(code, redirect_uri, access_token, "네이버")
    if token is None:
        if not (state or "").strip():
            raise AuthError("invalid_request", "네이버 로그인에는 state가 함께 필요해요.", status_code=400)
        token = exchange_naver_code(code or "", state or "", redirect_uri or "")
    return fetch_naver_user(token)


# --------------------------------------------------------------------------- #
# Apple 계정 삭제용 서버 인증 (client secret · 코드 교환 · 회수 · S2S 알림)
# --------------------------------------------------------------------------- #
# Sign in with Apple 은 앱에서 받은 authorizationCode 를 Apple /auth/token 에서
# refresh_token 으로 바꿔야 나중에 계정을 지울 때 /auth/revoke 로 회수할 수 있다.
# 그 교환에는 .p8 키로 서명한 client secret(ES256 JWT)이 필요하다.
# 설정이 없으면 교환·회수를 건너뛰고 삭제는 그대로 성공한다(앱은 안내만 다르게 보여 준다).
_APPLE_SECRET_CACHE: tuple[float, str] | None = None
_APPLE_SECRET_TTL = 30 * 24 * 3600  # Apple 최대 6개월. 한 달마다 새로 만든다.


def _b64url_to_bytes(text: str) -> bytes:
    return _b64url_decode(text)


def _apple_private_key_pem() -> str:
    raw = (os.environ.get(APPLE_PRIVATE_KEY_ENV) or "").strip()
    return raw.replace("\\n", "\n") if raw else ""


def apple_server_configured() -> bool:
    """팀 id·키 id·.p8 키·클라이언트 id 가 모두 있어야 코드 교환·회수를 할 수 있다."""
    return bool(
        (os.environ.get(APPLE_CLIENT_ID_ENV) or "").strip()
        and (os.environ.get(APPLE_TEAM_ID_ENV) or "").strip()
        and (os.environ.get(APPLE_KEY_ID_ENV) or "").strip()
        and _apple_private_key_pem()
    )


def apple_client_secret(*, now: datetime | None = None) -> str:
    """Apple /auth/token·/auth/revoke 에 보낼 client secret(ES256 JWT).

    .p8 키로 서명하고 `kid` 헤더에 키 id를 넣는다. 만든 값은 만료 전까지 재사용한다.
    설정이 없으면 `AuthError(apple_not_configured)` — 호출부는 삭제를 계속 진행한다.
    """
    global _APPLE_SECRET_CACHE
    if not apple_server_configured():
        raise AuthError(
            "apple_not_configured",
            "Apple 로그인 연동 설정이 없어 연결을 해제하지 못했어요.",
            status_code=503,
        )
    stamps = _now_ts(now)
    if _APPLE_SECRET_CACHE and _APPLE_SECRET_CACHE[0] - 60 > stamps:
        return _APPLE_SECRET_CACHE[1]

    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

    key = serialization.load_pem_private_key(_apple_private_key_pem().encode("utf-8"), password=None)
    if not isinstance(key, ec.EllipticCurvePrivateKey):
        raise AuthError("apple_not_configured", "Apple 로그인 키(.p8)를 읽지 못했어요.", status_code=503)
    header = {"alg": "ES256", "kid": (os.environ.get(APPLE_KEY_ID_ENV) or "").strip()}
    payload = {
        "iss": (os.environ.get(APPLE_TEAM_ID_ENV) or "").strip(),
        "iat": stamps,
        "exp": stamps + _APPLE_SECRET_TTL,
        "aud": APPLE_ISSUER,
        "sub": (os.environ.get(APPLE_CLIENT_ID_ENV) or "").strip(),
    }
    signing_input = f"{_json_segment(header)}.{_json_segment(payload)}"
    der = key.sign(signing_input.encode("ascii"), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    secret_jwt = f"{signing_input}.{_b64url_encode(signature)}"
    _APPLE_SECRET_CACHE = (payload["exp"], secret_jwt)
    return secret_jwt


def reset_apple_secret_cache() -> None:
    """테스트·키 교체 시 client secret 캐시를 비운다."""
    global _APPLE_SECRET_CACHE
    _APPLE_SECRET_CACHE = None


def exchange_apple_authorization_code(code: str, *, now: datetime | None = None) -> str:
    """앱이 준 authorizationCode 를 refresh_token 으로 바꾼다(Apple /auth/token).

    실패는 `AuthError`로 올리지만, 로그인 자체를 막지 않는다(호출부가 저장만 건너뛴다).
    """
    text = (code or "").strip()
    if not text:
        raise AuthError("invalid_request", "Apple 인가 코드가 없어요.", status_code=400)
    data = {
        "grant_type": "authorization_code",
        "code": text,
        "client_id": (os.environ.get(APPLE_CLIENT_ID_ENV) or "").strip(),
        "client_secret": apple_client_secret(now=now),
    }
    response = _call("Apple", "POST", APPLE_TOKEN_URL, data=data)
    body = _json_object(response) or {}
    token = body.get("refresh_token")
    if response.status_code >= 400 or not isinstance(token, str) or not token.strip():
        raise AuthError(
            "apple_token_exchange_failed",
            "Apple 로그인 연결 정보를 받지 못했어요. 잠시 뒤 다시 시도해 주세요.",
        )
    return token.strip()


def revoke_apple_token(token: str, *, now: datetime | None = None) -> bool:
    """저장한 Apple refresh_token 을 회수한다(Apple /auth/revoke). 성공하면 True."""
    text = (token or "").strip()
    if not text:
        return False
    data = {
        "token": text,
        "token_type_hint": "refresh_token",
        "client_id": (os.environ.get(APPLE_CLIENT_ID_ENV) or "").strip(),
        "client_secret": apple_client_secret(now=now),
    }
    response = _call("Apple", "POST", APPLE_REVOKE_URL, data=data)
    # Apple 은 이미 만료·회수된 토큰도 200으로 답한다. 4xx만 실패로 본다.
    return response.status_code < 400


def _apple_certificates(x5c: Any) -> list[Any]:
    """S2S 알림 JWS 헤더의 x5c(인증서 체인)를 x509 로 읽는다."""
    from cryptography import x509

    if not isinstance(x5c, list) or not x5c:
        raise AuthError("invalid_request", "Apple 알림 서명 인증서가 없어요.", status_code=400)
    certs = []
    for item in x5c:
        try:
            certs.append(x509.load_der_x509_certificate(_b64url_to_bytes(str(item))))
        except Exception as exc:  # 잘못된 인증서는 400
            raise AuthError("invalid_request", "Apple 알림 서명 인증서를 읽지 못했어요.", status_code=400) from exc
    return certs


def verify_apple_notification(payload: str, *, now: datetime | None = None) -> dict[str, Any]:
    """Apple 서버 알림(JWS)을 검증하고 이벤트 본문을 돌려준다.

    - 서명: 헤더 `x5c` 체인의 잎 인증서로 서명을 확인하고, 잎→중간→루트 서명 연결과
      유효기간을 확인한다. 루트 이름에 `Apple Root CA` 가 있어야 한다.
    - 클레임: `iss`=https://appleid.apple.com, `aud`=우리 클라이언트 id(설정 시).
    """
    header, claims, signing_input, signature = _split_jwt(payload or "")
    if header.get("alg") != "ES256":
        raise AuthError("invalid_request", "Apple 알림 서명 방식이 올바르지 않아요.", status_code=400)
    certs = _apple_certificates(header.get("x5c"))
    leaf = certs[0]
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

    if len(signature) == 64:  # JWS ES256 서명은 r||s 원시값이다.
        r = int.from_bytes(signature[:32], "big")
        s = int.from_bytes(signature[32:], "big")
        der = encode_dss_signature(r, s)
    else:
        der = signature
    try:
        leaf.public_key().verify(der, signing_input, ec.ECDSA(hashes.SHA256()))
    except (InvalidSignature, ValueError) as exc:
        raise AuthError("invalid_request", "Apple 알림 서명이 올바르지 않아요.", status_code=400) from exc

    # 잎 → 중간 → 루트로 서명이 이어지는지, 루트가 Apple 인지 확인한다.
    for parent, child in zip(certs[1:], certs, strict=False):
        if child.issuer != parent.subject:
            raise AuthError("invalid_request", "Apple 알림 인증서 체인이 끊겼어요.", status_code=400)
        try:
            child.verify_directly_issued_by(parent)
        except Exception as exc:
            raise AuthError("invalid_request", "Apple 알림 인증서 체인을 확인하지 못했어요.", status_code=400) from exc
    root_name = certs[-1].subject.rfc4514_string()
    if "Apple Root CA" not in root_name:
        raise AuthError("invalid_request", "Apple 알림 인증서 루트가 올바르지 않아요.", status_code=400)
    stamps = _now_ts(now)
    for cert in certs:
        if cert.not_valid_before.timestamp() > stamps or cert.not_valid_after.timestamp() < stamps:
            raise AuthError("invalid_request", "Apple 알림 인증서 유효기간이 지났어요.", status_code=400)

    _check_claims(claims, issuer=APPLE_ISSUER, now=now)
    audience = (os.environ.get(APPLE_CLIENT_ID_ENV) or "").strip()
    if audience and claims.get("aud") != audience:
        raise AuthError("invalid_request", "이 앱의 Apple 알림이 아니에요.", status_code=400)
    events = claims.get("events")
    if not isinstance(events, dict):
        raise AuthError("invalid_request", "Apple 알림 본문이 비어 있어요.", status_code=400)
    return events


# --------------------------------------------------------------------------- #
# 요청 인증
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class AuthContext:
    """요청 하나의 인증 결과. 로그인 전이면 `user`가 None이고 소유자 범위도 None(로컬 체험)."""

    user: dict[str, Any] | None = None
    # 내부 전용: 추천 패스(7일) 만료값. 응답 뷰(`user`)에는 넣지 않고, `/api/auth/me` 같은
    # 곳에서 같은 값을 두 번 다시 조회하지 않게 요청에 실어 둔다.
    referral_reward_until: str | None = None

    @property
    def owner_id(self) -> str | None:
        return self.user["id"] if self.user else None

    @property
    def authenticated(self) -> bool:
        return self.user is not None

    def user_with_internal(self) -> dict[str, Any] | None:
        """내부 계산용 사용자(추천 패스 값 포함). 응답에 그대로 쓰지 않는다."""
        if self.user is None:
            return None
        return {**self.user, "referral_reward_until": self.referral_reward_until}


# --------------------------------------------------------------------------- #
# 요청마다 한 번씩 계정을 DB에서 읽던 비용을 줄이는 짧은 메모리 캐시(2026-12-13)
# --------------------------------------------------------------------------- #
# 서버(싱가포르)와 DB(서울)가 멀어 계정 조회 한 번이 0.2초 안팎이다. 상세 화면은 사진·
# 메뉴·영업시간을 세 번 부르고, 지도는 목록·프리페치를 여러 번 부르므로 같은 계정을
# 요청마다 다시 읽는 비용이 화면 지연의 큰 부분이었다.
#
# 캐시는 **토큰 문자열 기준**으로 아주 짧게(기본 15초)만 둔다.
# - 계정 삭제·이름 변경은 `invalidate_user_cache()`로 즉시 지운다(삭제 뒤 401 확인이 늦지 않게).
# - 만료된 토큰은 `decode_access_token`이 먼저 거절하므로 캐시에 남은 값이 만료를 늘리지 않는다.
# - `PINMAP_AUTH_CACHE_SECONDS=0`(테스트 기본)이면 캐시를 쓰지 않는다.
AUTH_CACHE_SECONDS = 15.0
_AUTH_CACHE_MAX = 4096
_AUTH_CACHE: dict[str, tuple[float, dict[str, Any], str | None]] = {}
_AUTH_CACHE_LOCK = threading.Lock()


def _auth_cache_seconds() -> float:
    raw = os.environ.get("PINMAP_AUTH_CACHE_SECONDS")
    if raw is None or not raw.strip():
        return AUTH_CACHE_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return AUTH_CACHE_SECONDS


def _auth_cache_get(token: str) -> tuple[dict[str, Any], str | None] | None:
    ttl = _auth_cache_seconds()
    if ttl <= 0:
        return None
    with _AUTH_CACHE_LOCK:
        item = _AUTH_CACHE.get(token)
        if item is None:
            return None
        stored_at, user, referral_until = item
        if time.monotonic() - stored_at > ttl:
            _AUTH_CACHE.pop(token, None)
            return None
        return user, referral_until


def _auth_cache_put(token: str, user: dict[str, Any], referral_until: str | None) -> None:
    if _auth_cache_seconds() <= 0:
        return
    with _AUTH_CACHE_LOCK:
        if len(_AUTH_CACHE) >= _AUTH_CACHE_MAX and token not in _AUTH_CACHE:
            for name in list(_AUTH_CACHE)[: _AUTH_CACHE_MAX // 4]:
                _AUTH_CACHE.pop(name, None)
        _AUTH_CACHE[token] = (time.monotonic(), user, referral_until)


# --------------------------------------------------------------------------- #
# 계정 행 메모(2026-12-14)
# --------------------------------------------------------------------------- #
# 토큰 캐시와 별개로 **계정 id 기준**으로 계정 행을 아주 짧게 담는다.
#
# 왜 필요한가: 실서버 실측(2026-12-14)에서 토큰이 같아도 요청마다 계정 조회(`users`)를 다시
# 하면 요청마다 약 0.29초가 붙었다(`/api/auth/me` 0.50초, 계정이 지워진 토큰도 0.50초 —
# 계정 조회 한 번이 그대로 값). 토큰 캐시(`PINMAP_AUTH_CACHE_SECONDS`)가 꺼진 환경에서도
# 같은 계정의 연속 요청(지도 → 상세 → 폴더)이 이득을 보도록 계정 id 로도 담는다.
#
# - 만료는 15초(토큰 캐시와 같다). 계정 삭제·이름 변경은 `invalidate_user_cache()`가 지운다.
# - `PINMAP_USER_MEMO_SECONDS=0` 이면 끈다(테스트 기본값).
USER_MEMO_SECONDS = 15.0
_USER_MEMO_MAX = 4096
_USER_MEMO: dict[str, tuple[float, dict[str, Any], str | None]] = {}


def _user_memo_seconds() -> float:
    raw = os.environ.get("PINMAP_USER_MEMO_SECONDS")
    if raw is None or not raw.strip():
        return USER_MEMO_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return USER_MEMO_SECONDS


def _user_memo_get(user_id: str) -> tuple[dict[str, Any], str | None] | None:
    ttl = _user_memo_seconds()
    if ttl <= 0:
        return None
    with _AUTH_CACHE_LOCK:
        item = _USER_MEMO.get(user_id)
        if item is None:
            return None
        stored_at, user, referral_until = item
        if time.monotonic() - stored_at > ttl:
            _USER_MEMO.pop(user_id, None)
            return None
        return user, referral_until


def _user_memo_put(user_id: str, user: dict[str, Any], referral_until: str | None) -> None:
    if _user_memo_seconds() <= 0:
        return
    with _AUTH_CACHE_LOCK:
        if len(_USER_MEMO) >= _USER_MEMO_MAX and user_id not in _USER_MEMO:
            for name in list(_USER_MEMO)[: _USER_MEMO_MAX // 4]:
                _USER_MEMO.pop(name, None)
        _USER_MEMO[user_id] = (time.monotonic(), user, referral_until)


def invalidate_user_cache(user_id: str | None = None) -> None:
    """계정 정보를 바꾼 직후 캐시를 비운다(계정 삭제·이름 변경·차단).

    `user_id`를 주면 그 계정의 토큰·계정 메모만 지우고, 없으면 전부 지운다.
    """
    with _AUTH_CACHE_LOCK:
        if not user_id:
            _AUTH_CACHE.clear()
            _USER_MEMO.clear()
            return
        _USER_MEMO.pop(user_id, None)
        for name in [name for name, item in _AUTH_CACHE.items() if item[1].get("id") == user_id]:
            _AUTH_CACHE.pop(name, None)


def authenticate(token: str | None) -> AuthContext:
    token = (token or "").strip()
    if not token:
        if auth_required():
            raise AuthError("unauthorized", "로그인이 필요해요. 먼저 로그인해 주세요.")
        return AuthContext()
    claims = decode_access_token(token)
    cached = _auth_cache_get(token)
    if cached is not None and cached[0].get("id") == claims["sub"]:
        return AuthContext(user=cached[0], referral_reward_until=cached[1])
    memo = _user_memo_get(claims["sub"])
    if memo is not None:
        # 토큰 캐시가 꺼진 환경에서도 계정 조회 왕복을 건너뛴다.
        _auth_cache_put(token, memo[0], memo[1])
        return AuthContext(user=memo[0], referral_reward_until=memo[1])
    user, referral_until = db.get_user_with_referral(claims["sub"])
    if not user:
        raise AuthError("unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    _auth_cache_put(token, user, referral_until)
    _user_memo_put(user["id"], user, referral_until)
    return AuthContext(user=user, referral_reward_until=referral_until)
