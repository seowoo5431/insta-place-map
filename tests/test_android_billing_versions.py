"""Android(Google Play) 결제의 **구버전·신버전 앱** 동작을 나눠서 확인한다.

7차 점검(PR #68·#70)에서 Play 결제를 시작한 계정에만 혜택이 붙도록 바꿨다. 그 뒤로

- **구버전 앱**: 결제를 시작할 때 `obfuscatedAccountId`를 넣지 않고, '구매 복원'에도
  `restore: true`를 보내지 않는다(서버가 계정을 알 수 없다).
- **신버전 앱**: `app_account_token`을 `obfuscatedAccountId`로 넣고, 복원은 `restore: true`로 보낸다.

서버는 계정 확인을 풀지 않은 채로 두 가지를 지켜야 한다.

1. 구버전이 시작한 **새 결제**는 자동으로 붙이지 않고(혜택·승인 없음 → Play가 3일 뒤 자동 환불),
   같은 결제를 계정이 확인된 신버전 앱에서 '구매 복원'으로만 받게 한다.
2. 구버전에서 산 **예전 결제**도 계정 확인 없이 아무 계정에나 붙지 않게, 한 번 적용된 거래는
   다른 계정이 다시 가져가지 못하게 한다.

Play Developer API는 대역(FakePlay)으로 바꾼다 — 실제 구매·청구는 일어나지 않는다.
"""

from __future__ import annotations

from app import db
from app.services import billing, play_store


def _headers(session) -> dict[str, str]:
    return {"Authorization": f"Bearer {session['access_token']}"}


def _token(client, session) -> str:
    response = client.get("/api/billing/app-account-token", headers=_headers(session))
    assert response.status_code == 200, response.text
    return response.json()["app_account_token"]


def _ad_free(client, session) -> bool:
    return client.get("/api/auth/me", headers=_headers(session)).json()["user"]["ad_free"]


def _verify(client, session, receipt: str, *, restore: bool | None = None):
    """`restore`가 None이면 **구버전 앱처럼** 그 필드 자체를 보내지 않는다."""
    body = {"provider": "google", "receipt": receipt, "product_id": billing.AD_FREE_PRODUCT_ID}
    if restore is not None:
        body["restore"] = restore
    return client.post("/api/billing/ad-free/verify", json=body, headers=_headers(session))


class FakePlay:
    """Play Developer API(`purchases.products.get` / `:acknowledge`) 대역."""

    def __init__(self) -> None:
        self.records: dict[str, dict] = {}
        self.acknowledged: list[tuple[str, str]] = []

    def buy(self, token: str, *, account_id: str | None) -> None:
        """앱이 BillingFlowParams로 결제를 시작한 결과. 구버전 앱은 account_id 없이 시작한다."""
        record = {
            "purchaseState": 0,
            "productId": billing.AD_FREE_PRODUCT_ID,
            "orderId": f"GPA.{token}",
            "acknowledgementState": 0,
        }
        if account_id:
            record["obfuscatedExternalAccountId"] = account_id
        self.records[token] = record

    def lookup(self, product_id: str, token: str) -> dict | None:
        record = self.records.get(token)
        if record and record.get("productId") != product_id:
            return None
        return dict(record) if record else None

    def acknowledge(self, product_id: str, token: str) -> bool:
        record = self.records.get(token)
        if not record:
            return False
        record["acknowledgementState"] = 1
        self.acknowledged.append((product_id, token))
        return True


def _install_fake_play(monkeypatch) -> FakePlay:
    play = FakePlay()
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    monkeypatch.setattr(play_store, "lookup_product_purchase", play.lookup)
    monkeypatch.setattr(play_store, "acknowledge_product_purchase", play.acknowledge)
    billing.set_receipt_verifier("google", play_store.verify_purchase)
    billing.set_purchase_acknowledger("google", play_store.acknowledge_purchase)
    return play


def _claimed_owner(transaction_id: str) -> str | None:
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
        ).fetchone()
    return row["user_id"] if row else None


# --------------------------------------------------------------------------- #
# 구버전 앱
# --------------------------------------------------------------------------- #
def test_old_app_new_purchase_is_never_auto_applied_or_acknowledged(client, login, monkeypatch):
    """구버전이 시작한 새 결제(계정 식별값 없음)는 자동 적용·자동 승인하지 않는다.

    승인하지 않으므로 Play가 3일 뒤 자동 환불한다. (돈이 나간 채 혜택 없이 남지 않게 하는 마지막
    안전장치다. 다만 결제 창 자체는 Play가 띄우므로, 구버전에서 결제를 **시작하지 못하게** 하는
    일은 클라이언트 게이트가 맡아야 한다 — docs/android-billing-compat.md 참고.)
    """
    play = _install_fake_play(monkeypatch)
    session = login()
    _token(client, session)
    play.buy("old-app-token", account_id=None)

    response = _verify(client, session, "old-app-token")  # 구버전: restore 필드 없음

    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "account_id_missing"
    assert _ad_free(client, session) is False
    assert play.acknowledged == []
    assert play.records["old-app-token"]["acknowledgementState"] == 0
    assert _claimed_owner("GPA.old-app-token") is None


def test_old_app_restore_call_is_indistinguishable_from_purchase(client, login, monkeypatch):
    """구버전의 '구매 복원'(restore 필드 없음)은 자동 결제 요청과 똑같이 취급되어 막힌다.

    구버전 앱은 restore:true를 보낼 줄 모르므로, 그 앱으로는 예전 결제를 되살릴 수 없다.
    → 기존 구매자의 복원은 신버전 앱에서만 가능하다(아래 테스트).
    """
    play = _install_fake_play(monkeypatch)
    session = login()
    _token(client, session)
    play.buy("old-app-restore", account_id=None)

    for _ in range(2):  # 앱이 복원을 다시 눌러도 결과는 같다(멱등)
        response = _verify(client, session, "old-app-restore")
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "account_id_missing"

    assert _ad_free(client, session) is False
    assert play.acknowledged == []


# --------------------------------------------------------------------------- #
# 신버전 앱
# --------------------------------------------------------------------------- #
def test_new_app_purchase_applies_only_to_the_starting_account(client, login, monkeypatch):
    play = _install_fake_play(monkeypatch)
    buyer = login()
    other = login()
    buyer_token = _token(client, buyer)
    _token(client, other)
    play.buy("new-app-token", account_id=buyer_token)

    # 다른 계정(신버전 앱)이 먼저 보내도 혜택도 승인도 없다.
    stolen = _verify(client, other, "new-app-token")
    assert stolen.status_code == 409
    assert stolen.json()["error"]["code"] == "account_token_mismatch"
    assert play.acknowledged == []
    assert _claimed_owner("GPA.new-app-token") is None

    # 결제를 시작한 계정에서 적용되고, 그때 한 번만 승인한다.
    applied = _verify(client, buyer, "new-app-token")
    assert applied.status_code == 200, applied.text
    assert applied.json()["ad_free"] is True
    assert applied.json()["acknowledged"] is True
    assert _ad_free(client, buyer) is True
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "new-app-token")]
    assert _claimed_owner("GPA.new-app-token") == buyer["user"]["id"]


def test_new_app_restore_brings_back_purchase_made_by_old_app(client, login, monkeypatch):
    """구버전에서 산 결제(계정 식별값 없음)는 신버전 앱의 '구매 복원'(restore:true)으로 받는다."""
    play = _install_fake_play(monkeypatch)
    buyer = login()
    _token(client, buyer)
    play.buy("legacy-token", account_id=None)

    automatic = _verify(client, buyer, "legacy-token")
    assert automatic.status_code == 409  # 자동 적용은 막혀 있다
    assert _ad_free(client, buyer) is False

    restored = _verify(client, buyer, "legacy-token", restore=True)
    assert restored.status_code == 200, restored.text
    assert restored.json()["ad_free"] is True
    assert restored.json()["acknowledged"] is True
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "legacy-token")]
    assert _claimed_owner("GPA.legacy-token") == buyer["user"]["id"]

    again = _verify(client, buyer, "legacy-token", restore=True)  # 복원을 다시 눌러도
    assert again.status_code == 200
    assert again.json()["acknowledged"] is None  # 두 번 승인하지 않는다
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "legacy-token")]


def test_new_app_restore_does_not_skip_account_binding(client, login, monkeypatch):
    """restore:true 라도 계정 확인은 그대로다 — 남의 결제를 복원으로 가져갈 수 없다."""
    play = _install_fake_play(monkeypatch)
    buyer = login()
    other = login()
    buyer_token = _token(client, buyer)
    _token(client, other)
    play.buy("new-app-token-2", account_id=buyer_token)

    response = _verify(client, other, "new-app-token-2", restore=True)

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "account_token_mismatch"
    assert _ad_free(client, other) is False
    assert play.acknowledged == []
    assert play.records["new-app-token-2"]["acknowledgementState"] == 0


def test_legacy_purchase_can_be_restored_by_only_one_account(client, login, monkeypatch):
    """계정 식별값이 없는 예전 결제는 한 계정만 가져간다(같은 거래를 다른 계정이 다시 못 받는다)."""
    play = _install_fake_play(monkeypatch)
    first = login()
    second = login()
    _token(client, first)
    _token(client, second)
    play.buy("legacy-token-2", account_id=None)

    assert _verify(client, first, "legacy-token-2", restore=True).status_code == 200
    second_try = _verify(client, second, "legacy-token-2", restore=True)

    assert second_try.status_code == 409
    assert second_try.json()["error"]["code"] == "receipt_already_used"
    assert _ad_free(client, second) is False
    assert _claimed_owner("GPA.legacy-token-2") == first["user"]["id"]
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "legacy-token-2")]
