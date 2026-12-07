"""Google Play 광고 제거 결제를 계정에 묶는다(`obfuscatedExternalAccountId`, 7차 점검).

Play 구매 토큰에는 Apple의 `appAccountToken` 같은 값이 없어, 앱이 결제를 시작할 때 그 계정의
`app_account_token`(UUID)을 `obfuscatedAccountId`로 넣고 Play가 `obfuscatedExternalAccountId`로
돌려준다. 서버는 그 값이 지금 요청한 계정의 값과 같을 때만 적용하고, 적용한 **뒤** 승인한다.

시나리오(Play 테스트 결제 시뮬레이션): A가 결제를 시작 → B로 계정을 바꿈 → A로 복귀.
- B가 그 결제를 보내도 혜택이 붙지 않고, 그 거래도 B에 묶이지 않으며, 승인되지 않는다.
- A로 돌아오면 A에 **한 번만** 적용되고 그때 **한 번만** 승인된다(다시 보내도 승인은 그대로).
- 계정 식별값이 없는 예전 결제는 자동 적용하지 않고, 사용자가 직접 '구매 복원'을 눌렀을 때만
  적용·승인한다.
"""

from __future__ import annotations

from app import db
from app.services import billing, play_store


def _headers(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


def _token(client, session) -> str:
    response = client.get("/api/billing/app-account-token", headers=_headers(session))
    assert response.status_code == 200, response.text
    return response.json()["app_account_token"]


def _ad_free(client, session) -> bool:
    return client.get("/api/auth/me", headers=_headers(session)).json()["user"]["ad_free"]


def _verify(client, session, receipt: str, *, restore: bool = False):
    body = {"provider": "google", "receipt": receipt, "product_id": billing.AD_FREE_PRODUCT_ID}
    if restore:
        body["restore"] = True
    return client.post("/api/billing/ad-free/verify", json=body, headers=_headers(session))


class FakePlay:
    """Play Developer API(`purchases.products.get` / `:acknowledge`)의 최소 대역."""

    def __init__(self) -> None:
        self.records: dict[str, dict] = {}
        self.acknowledged: list[tuple[str, str]] = []

    def start(self, token: str, *, account_id: str | None, ack: int = 0, state: int = 0) -> None:
        record = {
            "purchaseState": state,
            "productId": billing.AD_FREE_PRODUCT_ID,
            "orderId": f"GPA.{token}",
            "acknowledgementState": ack,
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
    # 운영 배포의 `play_store.install()` 과 같은 연결(서비스 계정 키 대신 대역을 쓴다).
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
# A → B → A (Play 테스트 결제)
# --------------------------------------------------------------------------- #
def test_play_purchase_started_by_a_applies_only_to_a_once(client, login, monkeypatch):
    play = _install_fake_play(monkeypatch)
    buyer = login()
    other = login()
    buyer_token = _token(client, buyer)
    other_token = _token(client, other)
    assert buyer_token != other_token

    # A 가 Play 테스트 결제를 시작했다(계정 식별값 = A 의 app_account_token, 아직 승인 전).
    play.start("play-token-a", account_id=buyer_token)

    # 1) B 로 계정을 바꾼 뒤 A 의 결제가 늦게 도착했다.
    blocked = _verify(client, other, "play-token-a")
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "account_token_mismatch"
    assert _ad_free(client, other) is False
    assert play.acknowledged == [], "B 는 남의 결제를 승인하면 안 된다(그 계정이 영영 못 받는다)"
    assert _claimed_owner("GPA.play-token-a") is None, "B 에 거래가 묶이면 A 가 나중에 받을 수 없다"

    # 2) A 로 복귀: 그때 한 번 적용되고 한 번 승인된다.
    applied = _verify(client, buyer, "play-token-a")
    assert applied.status_code == 200, applied.text
    assert applied.json()["ad_free"] is True
    assert applied.json()["acknowledged"] is True
    assert _ad_free(client, buyer) is True
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "play-token-a")]
    assert play.records["play-token-a"]["acknowledgementState"] == 1
    assert _claimed_owner("GPA.play-token-a") == buyer["user"]["id"]

    # 3) 같은 영수증을 다시 보내도(멱등) 다시 승인하지 않는다.
    again = _verify(client, buyer, "play-token-a")
    assert again.status_code == 200, again.text
    assert again.json()["ad_free"] is True
    assert again.json()["acknowledged"] is None, "이미 승인된 결제는 다시 승인하지 않는다"
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "play-token-a")]

    # 4) B 는 끝까지 광고 제거를 받지 않는다.
    assert _ad_free(client, other) is False
    with db.get_conn() as conn:
        rows = conn.execute(
            "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", ("GPA.play-token-a",)
        ).fetchall()
    assert [row["user_id"] for row in rows] == [buyer["user"]["id"]]


def test_play_legacy_purchase_without_account_id_needs_explicit_restore(client, login, monkeypatch):
    """계정 식별값이 없는 구형 결제는 자동 적용·자동 승인하지 않고 직접 '구매 복원'만 받는다."""
    play = _install_fake_play(monkeypatch)
    session = login()
    _token(client, session)
    play.start("play-token-legacy", account_id=None)

    automatic = _verify(client, session, "play-token-legacy")
    assert automatic.status_code == 409, automatic.text
    assert automatic.json()["error"]["code"] == "account_id_missing"
    assert _ad_free(client, session) is False
    assert play.acknowledged == []

    restored = _verify(client, session, "play-token-legacy", restore=True)
    assert restored.status_code == 200, restored.text
    assert restored.json()["ad_free"] is True
    assert restored.json()["acknowledged"] is True
    assert play.acknowledged == [(billing.AD_FREE_PRODUCT_ID, "play-token-legacy")]


def test_play_purchase_of_another_account_is_rejected_and_stays_unacknowledged(client, login, monkeypatch):
    play = _install_fake_play(monkeypatch)
    session = login()
    _token(client, session)
    play.start("play-token-stranger", account_id="9f8e7d6c-5b4a-6978-8796-a5b4c3d2e1f0")

    response = _verify(client, session, "play-token-stranger", restore=True)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "account_token_mismatch"
    assert play.acknowledged == []
    assert play.records["play-token-stranger"]["acknowledgementState"] == 0, "주인 계정이 나중에 받을 수 있게 둔다"


def test_play_canceled_purchase_is_not_applied(client, login, monkeypatch):
    play = _install_fake_play(monkeypatch)
    session = login()
    token = _token(client, session)
    play.start("play-token-refunded", account_id=token, state=1)

    response = _verify(client, session, "play-token-refunded")
    assert response.status_code in {400, 403}
    assert _ad_free(client, session) is False
    assert play.acknowledged == []


# --------------------------------------------------------------------------- #
# verify_purchase 는 조회만 한다(승인은 적용 뒤 결제 API가 부른다)
# --------------------------------------------------------------------------- #
def test_play_verify_reports_account_id_and_acknowledge_state(monkeypatch):
    play = FakePlay()
    monkeypatch.setattr(play_store, "lookup_product_purchase", play.lookup)
    play.start("play-token-b", account_id="0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0")

    verified = play_store.verify_purchase("play-token-b", billing.AD_FREE_PRODUCT_ID)
    assert verified["verified"] is True
    assert verified["external_account_id"] == "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
    assert verified["acknowledge_required"] is True
    assert play.acknowledged == [], "조회 단계에서는 승인하지 않는다(적용 뒤에 승인)"
