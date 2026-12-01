"""광고 제거(1회 결제) 영수증 검증 훅 (issue #13).

앱은 App Store/Google Play에서 결제한 영수증을 서버로 보내고, 서버가 검증한 뒤에만
`users.ad_free`를 켠다. 실제 스토어 검증은 키·시크릿이 필요하므로 여기서는 **훅**만 두고,
운영 배포에서 `set_receipt_verifier()`로 연결한다.

- `PINMAP_BILLING_TEST_MODE`: 개발용 테스트 결제. 값이 없으면 `PINMAP_AUTH_REQUIRED`가
  꺼진 로컬/체험 인스턴스에서만 켜진다(운영은 `true`/`false`를 명시한다).
- 테스트 모드에서도 영수증 문자열은 필수다(빈 값으로 결제된 것처럼 만들 수 없다).

주의: 여기서는 결제 금액을 다시 계산하지 않는다. 상품 ID와 영수증이 스토어에서 확인되면
그 상품의 가격(스토어 설정값)으로 결제된 것이다.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from typing import Any

AD_FREE_PRODUCT_ID = "com.seowoo.pinmap.ad_free"
AD_FREE_PRICE_KRW = 4900
AD_FREE_PRICE_LABEL = "4,900원"

_TRUTHY = {"1", "true", "yes", "on"}

ReceiptVerifier = Callable[[str, str | None], dict[str, Any]]


class BillingError(Exception):
    """결제 검증 오류. `status_code`·`code`는 API 오류 형식으로 그대로 쓰인다."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _env_flag(name: str) -> bool | None:
    raw = os.environ.get(name)
    if raw is None:
        return None
    return raw.strip().lower() in _TRUTHY


def test_mode() -> bool:
    """개발용 테스트 결제 허용 여부. 명시가 없으면 로컬(인증 미강제) 인스턴스에서만 켠다."""
    explicit = _env_flag("PINMAP_BILLING_TEST_MODE")
    if explicit is not None:
        return explicit
    required = _env_flag("PINMAP_AUTH_REQUIRED")
    return not bool(required)


def admob_enabled() -> bool:
    """`PINMAP_ADMOB_ENABLED`(기본 false). false면 앱은 광고 대신 '광고 없는 클린 모드' 안내를 보여 준다."""
    return bool(_env_flag("PINMAP_ADMOB_ENABLED"))


_VERIFIERS: dict[str, ReceiptVerifier] = {}


def set_receipt_verifier(provider: str, verifier: ReceiptVerifier | None) -> None:
    """운영 스토어 검증기 연결(테스트·배포용 훅). `None`이면 해제."""
    if verifier is None:
        _VERIFIERS.pop(provider, None)
    else:
        _VERIFIERS[provider] = verifier


def reset_receipt_verifiers() -> None:
    _VERIFIERS.clear()


def verify_receipt(provider: str, receipt: str, product_id: str | None = None) -> dict[str, Any]:
    """영수증을 검증한다. 실패하면 `BillingError`를 던진다.

    반환: `{"verified": True, "mode": "test"|"store", "provider": ..., "product_id": ..., "transaction_id": ...}`
    """
    code = (receipt or "").strip()
    if not code:
        raise BillingError(400, "empty_receipt", "영수증 정보가 없어요. 결제를 다시 시도해 주세요.")
    if provider not in {"apple", "google", "test"}:
        raise BillingError(400, "invalid_provider", "지원하지 않는 결제 방식이에요.")
    if provider == "test" and not test_mode():
        raise BillingError(403, "test_mode_disabled", "테스트 결제가 꺼져 있어요.")

    if test_mode():
        return {
            "verified": True,
            "mode": "test",
            "provider": provider,
            "product_id": product_id or AD_FREE_PRODUCT_ID,
            "transaction_id": None,
        }

    verifier = _VERIFIERS.get(provider)
    if verifier is None:
        raise BillingError(
            503,
            "receipt_verifier_unavailable",
            "영수증 검증이 아직 연결되지 않았어요. 잠시 뒤 다시 시도해 주세요.",
        )

    result = verifier(code, product_id)
    if not result or not result.get("verified"):
        raise BillingError(400, "invalid_receipt", "결제 영수증을 확인하지 못했어요.")
    verified_product = result.get("product_id")
    if verified_product and verified_product != AD_FREE_PRODUCT_ID:
        raise BillingError(400, "wrong_product", "광고 제거 상품의 영수증이 아니에요.")
    return {
        "verified": True,
        "mode": "store",
        "provider": provider,
        "product_id": verified_product or AD_FREE_PRODUCT_ID,
        "transaction_id": result.get("transaction_id"),
    }


def status() -> dict[str, Any]:
    """메타 응답용 설정 상태(가격·상품 ID는 공개해도 되는 값)."""
    return {
        "product_id": AD_FREE_PRODUCT_ID,
        "price_krw": AD_FREE_PRICE_KRW,
        "price_label": AD_FREE_PRICE_LABEL,
        "test_mode": test_mode(),
        "admob_enabled": admob_enabled(),
    }
