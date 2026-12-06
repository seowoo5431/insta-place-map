"""광고 제거 결제를 계정에 묶는다(StoreKit `appAccountToken`).

시나리오: A가 결제를 시작한 뒤 B로 계정을 바꿨다가 다시 A로 돌아온다.
- B가 그 결제를 서버에 보내도 혜택(`ad_free`)이 붙지 않고, 그 거래도 B에 묶이지 않는다.
- A로 돌아오면 그 결제는 A에 한 번만 적용된다.
- `appAccountToken`이 없는 예전 결제는 사용자가 직접 '구매 복원'을 누른 경로에서만 적용된다.
"""

from __future__ import annotations

import uuid

from app import db
from app.services import app_store, billing


def _headers(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


def _token(client, session) -> str:
    response = client.get("/api/billing/app-account-token", headers=_headers(session))
    assert response.status_code == 200, response.text
    return response.json()["app_account_token"]


def _ad_free(client, session) -> bool:
    return client.get("/api/auth/me", headers=_headers(session)).json()["user"]["ad_free"]


def _verify(client, session, receipt: str = "store-receipt", provider: str = "apple"):
    return client.post(
        "/api/billing/ad-free/verify",
        json={"provider": provider, "receipt": receipt, "product_id": billing.AD_FREE_PRODUCT_ID},
        headers=_headers(session),
    )


# --------------------------------------------------------------------------- #
# 계정별 appAccountToken
# --------------------------------------------------------------------------- #
def test_app_account_token_is_a_stable_uuid_per_account(client, login):
    buyer = login()
    first = _token(client, buyer)
    uuid.UUID(first)  # StoreKit이 받는 UUID 형식이다.
    assert _token(client, buyer) == first  # 다시 불러도 같은 값(결제를 계정에 묶는 열쇠)

    other = login()
    assert _token(client, other) != first
    assert db.app_account_token(buyer["user"]["id"]) == first


def test_app_account_token_requires_login(client):
    assert client.get("/api/billing/app-account-token").status_code == 401


# --------------------------------------------------------------------------- #
# 계정 전환 뒤 늦게 끝난 결제
# --------------------------------------------------------------------------- #
def test_purchase_started_by_a_is_not_applied_to_b(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    buyer = login()
    other = login()
    buyer_token = _token(client, buyer)

    def verifier(receipt: str, product_id: str | None) -> dict:
        return {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "tx_buyer_1",
            "app_account_token": buyer_token,
        }

    billing.set_receipt_verifier("apple", verifier)

    # B로 로그인한 채 A의 결제 영수증이 도착했다(계정 전환 뒤 늦게 끝난 결제).
    blocked = _verify(client, other)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "account_token_mismatch"
    assert _ad_free(client, other) is False
    # B에 거래가 묶이지 않았어야 A가 나중에 같은 거래로 혜택을 받을 수 있다.
    with db.get_conn() as conn:
        assert conn.execute(
            "SELECT COUNT(*) AS n FROM ad_free_purchases WHERE transaction_id = ?", ("tx_buyer_1",)
        ).fetchone()["n"] == 0

    # A로 돌아오면 한 번 적용되고, 다시 보내도 그대로다(멱등).
    applied = _verify(client, buyer)
    assert applied.status_code == 200, applied.text
    assert applied.json()["ad_free"] is True
    assert _ad_free(client, buyer) is True
    assert _verify(client, buyer).status_code == 200

    # B는 끝까지 광고 제거를 받지 않는다.
    assert _ad_free(client, other) is False


def test_receipt_without_account_token_still_restores_on_explicit_request(client, login, monkeypatch):
    """예전 결제(appAccountToken 없음)는 '구매 복원'으로 직접 요청하면 적용된다."""
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    session = login()
    _token(client, session)
    billing.set_receipt_verifier(
        "apple",
        lambda receipt, product_id: {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "tx_legacy_1",
        },
    )
    response = _verify(client, session)
    assert response.status_code == 200, response.text
    assert _ad_free(client, session) is True


def test_receipt_of_an_account_without_token_is_rejected(client, login, monkeypatch):
    """서버가 발급한 적 없는 토큰이 붙은 영수증은 혜택을 주지 않는다."""
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    session = login()
    billing.set_receipt_verifier(
        "apple",
        lambda receipt, product_id: {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "tx_stranger_1",
            "app_account_token": str(uuid.uuid4()),
        },
    )
    response = _verify(client, session)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "account_token_mismatch"
    assert _ad_free(client, session) is False


# --------------------------------------------------------------------------- #
# Apple 서명 거래에서 appAccountToken 꺼내기
# --------------------------------------------------------------------------- #
def test_verify_transaction_returns_app_account_token(monkeypatch):
    seen: list[str] = []

    def lookup(transaction_id: str, *, env: str | None = None):
        seen.append(transaction_id)
        return {
            "productId": billing.AD_FREE_PRODUCT_ID,
            "transactionId": transaction_id,
            "bundleId": app_store.bundle_id(),
            "inAppOwnershipType": "PURCHASED",
            "environment": "Sandbox",
            "appAccountToken": "0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0",
        }

    monkeypatch.setattr(app_store, "lookup_transaction", lookup)
    result = app_store.verify_transaction("123456789")
    assert result["verified"] is True
    assert result["app_account_token"] == "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"


def test_verify_transaction_without_token_keeps_it_none(monkeypatch):
    monkeypatch.setattr(
        app_store,
        "lookup_transaction",
        lambda transaction_id, *, env=None: {
            "productId": billing.AD_FREE_PRODUCT_ID,
            "transactionId": transaction_id,
            "bundleId": app_store.bundle_id(),
            "inAppOwnershipType": "PURCHASED",
            "environment": "Production",
        },
    )
    assert app_store.verify_transaction("987654321")["app_account_token"] is None


def test_billing_verify_receipt_passes_token_through(monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    billing.set_receipt_verifier(
        "apple",
        lambda receipt, product_id: {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "tx_x",
            "app_account_token": "ABCDEF01-2345-6789-ABCD-EF0123456789",
        },
    )
    verified = billing.verify_receipt("apple", "jws", billing.AD_FREE_PRODUCT_ID)
    assert verified["app_account_token"] == "abcdef01-2345-6789-abcd-ef0123456789"
