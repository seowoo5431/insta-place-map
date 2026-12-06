"""Apple App Store 영수증 검증(App Store Server API) — '평생 광고 제거' 1회 결제.

앱(StoreKit 2)이 보내는 값은 구매 결과의 **서명된 트랜잭션(JWS)** 이다. 서버는

1) JWS payload를 읽어 거래 id·상품·번들·환경을 확인하고,
2) App Store Server API(`GET /inApps/v1/transactions/{transactionId}`)로 그 거래를 다시 조회해
   Apple이 서명한 트랜잭션 정보를 받아 같은 값을 확인한다.

JWS 서명 체인(x5c)을 직접 검증하는 대신 App Store Server API 조회 결과를 근거로 삼는다
(조회 응답은 Apple이 직접 만든 값이고, 조회에는 우리 팀 전용 키가 필요하다).
`.p8` 키·키 ID·발급자 ID가 없으면 `configured()`가 False이고 `install()`은 아무 것도 하지 않는다.
그때는 `billing.verify_receipt`가 `503 receipt_verifier_unavailable`로 답한다(결제가 켜지지 않는다).

환경변수(서버에만 둔다 — 앱에 넣지 않는다):
- `PINMAP_APPLE_IAP_KEY_ID`      App Store Connect > 사용자 및 액세스 > 키의 키 ID
- `PINMAP_APPLE_IAP_ISSUER_ID`   발급자 ID(같은 화면 상단)
- `PINMAP_APPLE_IAP_PRIVATE_KEY` 내려받은 `.p8` 파일 내용(PEM)
- `PINMAP_APPLE_IAP_BUNDLE_ID`   기본 `com.seowoo.pinmap`
- `PINMAP_APPLE_IAP_ENV`         `production`(기본) | `sandbox` — 앞쪽을 먼저 보고, 거래가 없으면
  자동으로 반대쪽도 확인한다(TestFlight·심사용 Sandbox 결제가 그대로 검증된다).
"""

from __future__ import annotations

import base64
import json
import os
import time
from typing import Any
from urllib.parse import quote

import httpx

from . import billing

DEFAULT_BUNDLE_ID = "com.seowoo.pinmap"
API_HOSTS = {
    "production": "https://api.storekit.itunes.apple.com",
    "sandbox": "https://api.storekit-sandbox.itunes.apple.com",
}
TOKEN_TTL_SECONDS = 300
TIMEOUT_SECONDS = 10.0


def _env(name: str) -> str | None:
    value = (os.environ.get(name) or "").strip()
    return value or None


def bundle_id() -> str:
    return _env("PINMAP_APPLE_IAP_BUNDLE_ID") or DEFAULT_BUNDLE_ID


def environment() -> str:
    value = (_env("PINMAP_APPLE_IAP_ENV") or "production").lower()
    return "sandbox" if value.startswith("sandbox") else "production"


def _private_key_pem() -> str | None:
    raw = _env("PINMAP_APPLE_IAP_PRIVATE_KEY")
    if not raw:
        return None
    # 환경변수에 한 줄로 넣은 경우(`\n` 이스케이프)도 받아 준다.
    return raw.replace("\\n", "\n")


def configured() -> bool:
    return bool(_env("PINMAP_APPLE_IAP_KEY_ID") and _env("PINMAP_APPLE_IAP_ISSUER_ID") and _private_key_pem())


# --------------------------------------------------------------------------- #
# JWS / JWT 유틸
# --------------------------------------------------------------------------- #
def _b64url_decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def _b64url_encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def decode_jws_payload(jws: str) -> dict[str, Any]:
    """서명된 트랜잭션(JWS)의 payload(JSON). 형식이 아니면 `ValueError`.

    서명 확인은 하지 않는다 — 실제 신뢰는 App Store Server API 조회로 얻는다.
    """
    parts = (jws or "").strip().split(".")
    if len(parts) != 3:
        raise ValueError("JWS 형식이 아니에요.")
    try:
        payload = json.loads(_b64url_decode(parts[1]))
    except (ValueError, json.JSONDecodeError) as exc:  # 잘못된 base64·JSON
        raise ValueError("JWS payload를 읽지 못했어요.") from exc
    if not isinstance(payload, dict):
        raise ValueError("JWS payload가 객체가 아니에요.")
    return payload


def _es256_jwt(claims: dict[str, Any]) -> str:
    """App Store Server API 호출용 ES256 JWT(키는 `.p8`). `cryptography`가 없으면 오류."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

    pem = _private_key_pem()
    if not pem:
        raise RuntimeError("App Store 키가 설정되지 않았어요.")
    key = serialization.load_pem_private_key(pem.encode("utf-8"), password=None)
    if not isinstance(key, ec.EllipticCurvePrivateKey):
        raise RuntimeError("App Store 키가 EC 개인 키가 아니에요.")
    header = {"alg": "ES256", "kid": _env("PINMAP_APPLE_IAP_KEY_ID"), "typ": "JWT"}
    signing_input = ".".join(
        _b64url_encode(json.dumps(part, separators=(",", ":")).encode("utf-8")) for part in (header, claims)
    )
    der = key.sign(signing_input.encode("ascii"), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return f"{signing_input}.{_b64url_encode(signature)}"


def client_token(now: int | None = None) -> str:
    """App Store Server API 인증 토큰(최대 5분 유효)."""
    issued = int(time.time() if now is None else now)
    return _es256_jwt(
        {
            "iss": _env("PINMAP_APPLE_IAP_ISSUER_ID"),
            "iat": issued,
            "exp": issued + TOKEN_TTL_SECONDS,
            "aud": "appstoreconnect-v1",
            "bid": bundle_id(),
        }
    )


# --------------------------------------------------------------------------- #
# App Store Server API 조회
# --------------------------------------------------------------------------- #
class TransientStoreError(Exception):
    """Apple 조회가 일시적으로 실패했다(인증·5xx·네트워크·JSON). 영수증이 틀린 것이 아니다."""


def _parse_apple_error(response: Any) -> str | None:
    """404 본문의 `errorCode`·`errorMessage`(있으면). 실패해도 예외를 내지 않는다."""
    try:
        body = response.json()
    except Exception:
        return None
    if not isinstance(body, dict):
        return None
    return " ".join(str(part) for part in (body.get("errorCode"), body.get("errorMessage")) if part) or None


def _fetch_transaction(transaction_id: str, env: str) -> dict[str, Any] | None:
    """한 환경(production 또는 sandbox)의 App Store Server API 에서 거래를 조회한다.

    거래가 없으면(404) `None`, Apple 쪽 일시 오류(401/403·5xx·네트워크·JSON)면
    `TransientStoreError`를 던진다. "영수증이 아니다"와 "지금 확인할 수 없다"를 섞지 않는다(F8).
    """
    host = API_HOSTS.get(env, API_HOSTS["production"])
    url = f"{host}/inApps/v1/transactions/{quote(str(transaction_id), safe='')}"
    try:
        headers = {"Authorization": f"Bearer {client_token()}", "Accept": "application/json"}
        with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
            response = client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise TransientStoreError("store server unreachable") from exc
    except Exception as exc:  # 키 서명 오류 등 우리 쪽 설정 문제도 400이 아니라 503으로 알린다.
        raise TransientStoreError("store request failed") from exc
    if response.status_code == 404:
        return None
    if response.status_code != 200:
        raise TransientStoreError(f"store error {response.status_code} {_parse_apple_error(response) or ''}".strip())
    try:
        body = response.json()
    except ValueError as exc:
        raise TransientStoreError("store response is not json") from exc
    signed = body.get("signedTransactionInfo") if isinstance(body, dict) else None
    if not signed:
        raise TransientStoreError("store response has no transaction")
    try:
        info = decode_jws_payload(signed)
    except ValueError as exc:
        raise TransientStoreError("store transaction is malformed") from exc
    # Apple 이 넣어 주는 environment 가 없으면 어느 호스트가 답했는지로 채운다.
    if not str(info.get("environment") or "").strip():
        info["environment"] = "Sandbox" if env == "sandbox" else "Production"
    return info


def lookup_transaction(transaction_id: str, *, env: str | None = None) -> dict[str, Any] | None:
    """거래 id로 서명된 트랜잭션 정보를 조회한다. 없으면 `None`, 일시 오류면 `TransientStoreError`.

    production 을 먼저 보고, 거래가 없으면(404 `transaction id not found`) 샌드박스로 한 번 더
    찾는다. TestFlight·App Store 심사(Sandbox) 결제는 production 호스트에 존재하지 않아
    예전에는 `invalid_receipt` 로 실패했다. `PINMAP_APPLE_IAP_ENV=sandbox` 를 명시하면
    샌드박스를 먼저 본다(그때도 반대쪽을 한 번 더 확인해 심사용·운영용 결제를 모두 받는다).

    한쪽이 "없음"이고 다른 한쪽이 "확인 불가"면 확인 불가 쪽이 우선이다(거래가 저쪽에 있을 수 있다).
    """
    preferred = (env or environment()).lower()
    order = ["sandbox", "production"] if preferred.startswith("sandbox") else ["production", "sandbox"]
    transient: TransientStoreError | None = None
    for name in order:
        try:
            info = _fetch_transaction(transaction_id, name)
        except TransientStoreError as exc:
            transient = exc
            continue
        if info:
            return info
    if transient is not None:
        raise transient
    return None


def _transaction_id_from(receipt: str) -> str | None:
    """앱이 보낸 값이 JWS면 payload의 transactionId, 숫자 문자열이면 그 값."""
    text = (receipt or "").strip()
    if not text:
        return None
    if text.count(".") == 2:
        try:
            payload = decode_jws_payload(text)
        except ValueError:
            return None
        transaction_id = payload.get("transactionId")
        return str(transaction_id) if transaction_id is not None else None
    return text if text.isdigit() else None


def verify_transaction(receipt: str, product_id: str | None = None) -> dict[str, Any]:
    """`billing.set_receipt_verifier("apple", ...)`에 연결하는 검증기.

    반환: `{"verified": bool, "product_id": ..., "transaction_id": ..., "environment": ...,
    "app_account_token": ...}`
    - 환불·회수된 거래는 `{"verified": False, "revoked": True, ...}` (F7).
    - Apple 쪽 일시 오류는 `{"verified": False, "transient": True}` → 결제 API가 503으로 안내한다(F8).
    - `app_account_token`은 Apple이 서명한 거래의 `appAccountToken`(결제를 시작한 계정의 UUID)이다.
      예전에 산 결제처럼 값이 없으면 `None`이다.
    """
    transaction_id = _transaction_id_from(receipt)
    if not transaction_id:
        return {"verified": False}
    try:
        info = lookup_transaction(transaction_id)
    except TransientStoreError:
        return {"verified": False, "transient": True, "reason": "store_unavailable"}
    if not info:
        return {"verified": False}
    account_token = str(info.get("appAccountToken") or "").strip().lower() or None
    # 환불·회수된 비소모품은 혜택을 유지하지 않는다.
    if info.get("revocationDate") not in (None, "", 0):
        return {
            "verified": False,
            "revoked": True,
            "product_id": info.get("productId"),
            "transaction_id": str(info.get("transactionId") or transaction_id),
            "environment": str(info.get("environment") or environment()),
            "app_account_token": account_token,
        }
    if info.get("bundleId") and info["bundleId"] != bundle_id():
        return {"verified": False}
    if product_id and info.get("productId") and info["productId"] != product_id:
        return {"verified": False}
    # 소모성·구독이 아니라 1회 구매(NON_CONSUMABLE)여야 한다.
    ownership = (info.get("inAppOwnershipType") or "").upper()
    if ownership and ownership != "PURCHASED":
        return {"verified": False}
    return {
        "verified": True,
        "product_id": info.get("productId"),
        "transaction_id": str(info.get("transactionId") or transaction_id),
        "environment": str(info.get("environment") or environment()),
        "app_account_token": account_token,
    }


def install() -> bool:
    """키가 설정돼 있으면 Apple 검증기를 연결한다. 연결했으면 True."""
    if not configured():
        return False
    billing.set_receipt_verifier("apple", verify_transaction)
    return True
