"""Google Play 인앱결제 검증('평생 광고 제거' 1회 구매).

앱(Play Billing)은 구매 결과의 **구매 토큰**(`purchaseToken`)을 보낸다. 서버는 서비스 계정으로
OAuth 토큰을 받아 Google Play Developer API(`purchases.products.get`)로 그 구매를 조회하고,
`purchaseState`가 구매 완료(0)일 때만 인정한다.

**누구의 결제인가(7차 점검)**: 앱은 결제를 시작할 때 그 계정의 `app_account_token`(UUID)을
`obfuscatedAccountId`로 함께 넘긴다. Play는 조회 결과의 `obfuscatedExternalAccountId`로 그것을
돌려주므로, 서버는 그 값이 지금 요청한 계정의 값과 같을 때만 광고 제거를 적용한다. 값이 없는
예전 결제는 자동 적용하지 않고 사용자가 직접 '구매 복원'을 누른 경로에서만 적용한다.

**승인(acknowledge)**: 이 모듈의 `verify_purchase`는 조회만 한다. 승인은 계정에 적용한 **뒤**
결제 API가 부른다(`billing.acknowledge_purchase`). 적용하지 못한 결제(다른 계정 것)는 승인하지
않아 그 계정으로 로그인했을 때 다시 받을 수 있다(3일 안에 적용·승인되지 않은 결제는 Google이
자동 환불한다).

환경변수(서버에만 둔다 — 앱에 넣지 않는다):
- `PINMAP_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`  서비스 계정 키 JSON 문자열(전체)
- `PINMAP_GOOGLE_PLAY_PACKAGE_NAME`          기본 `com.seowoo.pinmap`
- `PINMAP_GOOGLE_PLAY_ACKNOWLEDGE`           기본 `true`(적용한 결제를 승인)

키가 없으면 `configured()`가 False이고 `install()`은 아무 것도 하지 않는다 →
`billing.verify_receipt`가 `503 receipt_verifier_unavailable`로 답한다(결제가 켜지지 않는다).
"""

from __future__ import annotations

import json
import os
import time
from typing import Any
from urllib.parse import quote

import httpx

from . import billing

DEFAULT_PACKAGE_NAME = "com.seowoo.pinmap"
TOKEN_URL = "https://oauth2.googleapis.com/token"
API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications"
SCOPE = "https://www.googleapis.com/auth/androidpublisher"
TIMEOUT_SECONDS = 10.0


def _env(name: str) -> str | None:
    value = (os.environ.get(name) or "").strip()
    return value or None


def package_name() -> str:
    return _env("PINMAP_GOOGLE_PLAY_PACKAGE_NAME") or DEFAULT_PACKAGE_NAME


def acknowledge_enabled() -> bool:
    raw = _env("PINMAP_GOOGLE_PLAY_ACKNOWLEDGE")
    if raw is None:
        return True
    return raw.lower() in {"1", "true", "yes", "on"}


def service_account() -> dict[str, Any] | None:
    raw = _env("PINMAP_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON")
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def configured() -> bool:
    account = service_account()
    return bool(account and account.get("client_email") and account.get("private_key"))


# --------------------------------------------------------------------------- #
# 서비스 계정 OAuth (JWT bearer)
# --------------------------------------------------------------------------- #
def _rs256_assertion(account: dict[str, Any], now: int | None = None) -> str:
    import base64

    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    issued = int(time.time() if now is None else now)

    def b64(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

    header = {"alg": "RS256", "typ": "JWT"}
    claims = {
        "iss": account["client_email"],
        "scope": SCOPE,
        "aud": TOKEN_URL,
        "iat": issued,
        "exp": issued + 3600,
    }
    signing_input = f"{b64(json.dumps(header, separators=(',', ':')).encode())}." + b64(
        json.dumps(claims, separators=(",", ":")).encode()
    )
    key = serialization.load_pem_private_key(str(account["private_key"]).encode("utf-8"), password=None)
    signature = key.sign(signing_input.encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    return f"{signing_input}.{b64(signature)}"


def access_token(now: int | None = None) -> str | None:
    """서비스 계정으로 받은 OAuth 액세스 토큰. 실패하면 `None`."""
    account = service_account()
    if not account:
        return None
    try:
        assertion = _rs256_assertion(account, now)
        with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
            response = client.post(
                TOKEN_URL,
                data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion},
            )
    except Exception:  # noqa: BLE001 - 키 형식 오류·네트워크 실패는 검증 실패로 본다.
        return None
    if response.status_code != 200:
        return None
    try:
        return (response.json() or {}).get("access_token")
    except ValueError:
        return None


# --------------------------------------------------------------------------- #
# Play Developer API 조회
# --------------------------------------------------------------------------- #
def lookup_product_purchase(product_id: str, token: str) -> dict[str, Any] | None:
    """`purchases.products.get` 결과. 토큰 발급·조회 실패면 `None`."""
    bearer = access_token()
    if not bearer:
        return None
    url = (
        f"{API_BASE}/{quote(package_name(), safe='')}/purchases/products/"
        f"{quote(product_id, safe='')}/tokens/{quote(token, safe='')}"
    )
    try:
        with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
            response = client.get(url, headers={"Authorization": f"Bearer {bearer}"})
    except httpx.HTTPError:
        return None
    if response.status_code != 200:
        return None
    try:
        data = response.json()
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def acknowledge_product_purchase(product_id: str, token: str) -> bool:
    bearer = access_token()
    if not bearer:
        return False
    url = (
        f"{API_BASE}/{quote(package_name(), safe='')}/purchases/products/"
        f"{quote(product_id, safe='')}/tokens/{quote(token, safe='')}:acknowledge"
    )
    try:
        with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
            response = client.post(url, headers={"Authorization": f"Bearer {bearer}"}, json={})
    except httpx.HTTPError:
        return False
    return response.status_code in (200, 204)


def verify_purchase(receipt: str, product_id: str | None = None) -> dict[str, Any]:
    """`billing.set_receipt_verifier("google", ...)`에 연결하는 검증기.

    `receipt`는 Play 구매 토큰이다. `purchaseState`가 0(구매 완료)일 때만 인정한다.
    반환에는 결제를 시작한 계정의 식별값(`external_account_id` — Play가 돌려준
    `obfuscatedExternalAccountId`)과 승인이 필요한지(`acknowledge_required`)가 담긴다.
    **여기서는 승인하지 않는다** — 계정에 적용한 뒤 결제 API가 승인한다(7차 점검).
    """
    token = (receipt or "").strip()
    purchased_id = product_id or billing.AD_FREE_PRODUCT_ID
    if not token:
        return {"verified": False}
    data = lookup_product_purchase(purchased_id, token)
    if not data:
        return {"verified": False}
    state = int(data.get("purchaseState", -1))
    if state == 1:  # 취소·환불된 주문에는 혜택을 주지 않는다.
        return {
            "verified": False,
            "revoked": True,
            "product_id": data.get("productId") or purchased_id,
            "transaction_id": data.get("orderId"),
        }
    if state != 0:
        return {"verified": False}
    if data.get("productId") and data["productId"] != purchased_id:
        return {"verified": False}
    # 값이 없으면 필드를 넣지 않은 예전 결제다(자동 적용 금지 → 직접 복원만).
    account_id = str(data.get("obfuscatedExternalAccountId") or "").strip().lower() or None
    return {
        "verified": True,
        "product_id": data.get("productId") or purchased_id,
        "transaction_id": data.get("orderId"),
        "environment": "play",
        "external_account_id": account_id,
        # 필드가 없으면 승인 상태를 모르므로 승인하지 않는다(이미 끝난 결제를 다시 승인하지 않는다).
        "acknowledge_required": int(data.get("acknowledgementState", 1)) == 0,
    }


def acknowledge_purchase(receipt: str, product_id: str | None = None) -> bool:
    """Play 구매를 승인한다(계정에 적용한 뒤 결제 API가 부른다)."""
    return acknowledge_product_purchase(product_id or billing.AD_FREE_PRODUCT_ID, (receipt or "").strip())


def install() -> bool:
    """서비스 계정 키가 있으면 Google 검증기를 연결한다. 연결했으면 True."""
    if not configured():
        return False
    billing.set_receipt_verifier("google", verify_purchase)
    # 승인은 검증과 분리한다: 적용하지 못한 결제를 승인하면 다른 계정이 영영 받지 못한다.
    billing.set_purchase_acknowledger("google", acknowledge_purchase if acknowledge_enabled() else None)
    return True
