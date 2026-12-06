"""출시 전 QA 보완 — Apple 샌드박스 폴백 · 결제 영수증 재사용 방지 · 영업시간 배치 한도.

- TestFlight·App Store 심사 결제는 Sandbox 거래다. production 조회가 404면 sandbox를
  자동으로 한 번 더 확인해야 `invalid_receipt`로 막히지 않는다.
- 같은 JWS·transaction_id 가 여러 계정에 붙으면 4,900원 한 번으로 여러 계정이 혜택을 받는다.
- `POST /api/places/hours` 는 장소 수와 무관하게 요청 1회만 한도에 세야 한다(21곳부터 429).
"""

from __future__ import annotations

import base64
import json

import httpx
import pytest

from app import db
from app.services import app_store, billing, venue_hours

ADDRESS = "대전 대덕구 계족로489번길 84"


def _jws(payload: dict) -> str:
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b"=").decode()
    return f"header.{encoded}.signature"


class _Response:
    def __init__(self, status_code: int, body: dict | None = None) -> None:
        self.status_code = status_code
        self._body = body

    def json(self) -> dict:
        if self._body is None:
            raise ValueError("no json")
        return self._body


class _FakeClient:
    """App Store Server API 대역. 호스트별 응답을 정해 호출 순서까지 기록한다."""

    def __init__(self, handler, seen: list[str]) -> None:
        self._handler = handler
        self._seen = seen

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> bool:
        return False

    def get(self, url: str, headers: dict | None = None) -> _Response:
        self._seen.append(url)
        return self._handler(url, headers)


def _patch_store_api(monkeypatch, handler) -> list[str]:
    seen: list[str] = []
    monkeypatch.setattr(app_store, "client_token", lambda now=None: "test-token")
    monkeypatch.setattr(
        httpx, "Client", lambda *_args, **_kwargs: _FakeClient(handler, seen)
    )
    return seen


# --------------------------------------------------------------------------- #
# 1) Apple Sandbox 폴백
# --------------------------------------------------------------------------- #
def test_lookup_transaction_falls_back_to_sandbox_when_production_has_no_receipt(monkeypatch):
    payload = {
        "transactionId": "2000000123",
        "productId": billing.AD_FREE_PRODUCT_ID,
        "bundleId": "com.seowoo.pinmap",
        "inAppOwnershipType": "PURCHASED",
        "environment": "Sandbox",
    }
    signed = _jws(payload)

    def handler(url: str, _headers):
        if "storekit-sandbox" in url:
            return _Response(200, {"signedTransactionInfo": signed})
        return _Response(404, {"errorCode": 4040010, "errorMessage": "Transaction id not found."})

    seen = _patch_store_api(monkeypatch, handler)
    info = app_store.lookup_transaction("2000000123")

    assert info is not None
    assert info["environment"] == "Sandbox"
    # production 을 먼저 보고, 없으면 sandbox 를 한 번 더 본다.
    assert len(seen) == 2
    assert "api.storekit.itunes.apple.com" in seen[0]
    assert "api.storekit-sandbox.itunes.apple.com" in seen[1]


def test_lookup_transaction_prefers_sandbox_when_environment_is_explicit(monkeypatch):
    monkeypatch.setenv("PINMAP_APPLE_IAP_ENV", "sandbox")
    signed = _jws({"transactionId": "t-1", "environment": "Sandbox"})
    seen = _patch_store_api(monkeypatch, lambda url, _headers: _Response(200, {"signedTransactionInfo": signed}))

    app_store.lookup_transaction("t-1")
    assert "storekit-sandbox" in seen[0]


def test_verify_transaction_accepts_sandbox_purchase(monkeypatch):
    monkeypatch.setenv("PINMAP_APPLE_IAP_BUNDLE_ID", "com.seowoo.pinmap")
    payload = {
        "transactionId": "2000000999",
        "productId": billing.AD_FREE_PRODUCT_ID,
        "bundleId": "com.seowoo.pinmap",
        "inAppOwnershipType": "PURCHASED",
        "environment": "Sandbox",
    }
    signed = _jws(payload)

    def handler(url: str, _headers):
        if "storekit-sandbox" in url:
            return _Response(200, {"signedTransactionInfo": signed})
        return _Response(404, {})

    _patch_store_api(monkeypatch, handler)
    verified = app_store.verify_transaction(signed, billing.AD_FREE_PRODUCT_ID)

    assert verified["verified"] is True
    assert verified["environment"] == "Sandbox"
    assert verified["transaction_id"] == "2000000999"


def test_lookup_transaction_returns_none_when_both_environments_miss(monkeypatch):
    seen = _patch_store_api(monkeypatch, lambda url, _headers: _Response(404, {"errorCode": 4040010}))
    assert app_store.lookup_transaction("nope") is None
    assert len(seen) == 2


# --------------------------------------------------------------------------- #
# 2) 영수증 재사용 방지
# --------------------------------------------------------------------------- #
def _auth(login_result) -> dict[str, str]:
    return {"Authorization": f"Bearer {login_result['access_token']}"}


def test_same_transaction_cannot_be_applied_to_a_second_account(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    billing.set_receipt_verifier(
        "apple",
        lambda receipt, product_id: {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "2000000123",
        },
    )
    first = login()
    second = login()

    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "signed-jws", "product_id": billing.AD_FREE_PRODUCT_ID},
        headers=_auth(first),
    )
    assert response.status_code == 200, response.text
    assert response.json()["ad_free"] is True

    reuse = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "signed-jws", "product_id": billing.AD_FREE_PRODUCT_ID},
        headers=_auth(second),
    )
    assert reuse.status_code == 409
    assert reuse.json()["error"]["code"] == "receipt_already_used"
    assert client.get("/api/auth/me", headers=_auth(second)).json()["user"]["ad_free"] is False

    # 결제한 계정이 다시 보내는 것은 멱등하게 받아 준다.
    again = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "signed-jws", "product_id": billing.AD_FREE_PRODUCT_ID},
        headers=_auth(first),
    )
    assert again.status_code == 200
    assert again.json()["ad_free"] is True


def test_claim_ad_free_transaction_reports_owner(client, login):
    first = login()
    second = login()
    assert db.claim_ad_free_transaction(first["user"]["id"], "tx-1")["newly"] is True
    same = db.claim_ad_free_transaction(first["user"]["id"], "tx-1")
    assert same["newly"] is False and same["owned_by_other"] is False
    other = db.claim_ad_free_transaction(second["user"]["id"], "tx-1")
    assert other["owned_by_other"] is True and other["owner_id"] == first["user"]["id"]


# --------------------------------------------------------------------------- #
# 3) 영업시간 배치 — 장소 수와 무관하게 요청 1회
# --------------------------------------------------------------------------- #
@pytest.fixture()
def hours_key(monkeypatch):
    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "test-hours-key")
    venue_hours.clear_cache()
    yield
    venue_hours.clear_cache()


def _google_ok(name: str):
    def post(*_args, **_kwargs):
        return httpx.Response(
            200,
            json={
                "places": [
                    {
                        "id": f"ChIJ_{name}",
                        "displayName": {"text": name},
                        "formattedAddress": ADDRESS,
                        "businessStatus": "OPERATIONAL",
                        "utcOffsetMinutes": 540,
                        "regularOpeningHours": {
                            "periods": [
                                {"open": {"day": 0, "hour": 11, "minute": 0}, "close": {"day": 0, "hour": 21, "minute": 0}}
                            ]
                        },
                        "currentOpeningHours": {"openNow": True},
                    }
                ]
            },
        )

    return post


def test_batch_hours_works_past_twenty_places(client, login, hours_key, monkeypatch):
    headers = _auth(login())
    ids = []
    for index in range(25):
        name = f"테스트가게{index}"
        response = client.post(
            "/api/places",
            json={"name": name, "region": "대전", "address": ADDRESS, "category": "카페"},
            headers=headers,
        )
        assert response.status_code == 201, response.text
        ids.append(response.json()["id"])

    monkeypatch.setattr(httpx, "post", _google_ok("테스트가게"))
    batch = client.post("/api/places/hours", json={"place_ids": ids}, headers=headers)

    assert batch.status_code == 200, batch.text
    body = batch.json()
    assert body["available"] is True
    assert len(body["items"]) == 25

    # 두 번째 배치도 한도에 걸리지 않는다(요청마다 1회만 센다).
    more = client.post("/api/places/hours", json={"place_ids": ids[:20]}, headers=headers)
    assert more.status_code == 200
