"""수익화: AI 분석 하루 무료 5회 + 보상형 광고(+3회×하루 2번), 악용 상한 15회.

- 실제 OpenAI 호출이 일어난 분석만 센다(지도 링크·직접 검색·확실한 캡션은 무제한).
- 한도를 넘으면 429 `ai_daily_limit_reached`에 남은 횟수·리셋 시각을 담는다.
- `ad_free`(평생 광고 제거)는 공정사용 상한 하루 30회.
- 보상형 광고는 하루 상한·쿨다운을 지키며 오늘 한도에 보너스(+3회)를 더한다.
- 공유 시트 분석 작업(비동기)도 같은 한도를 쓰고, 한도면 작업이 그 코드로 실패한다.
"""

from __future__ import annotations

import base64
import json
import sqlite3

import pytest

from app import db
from app.services import ai_extractor, app_store, billing, extractor, place_analysis_jobs

AMBIGUOUS_CAPTION = "오늘 다녀온 곳인데 너무 좋아서 또 가고 싶어요. 다음에 또 갈래요 ☕️"
CONFIDENT_CAPTION = """📍성수동 어니언 성수
오래된 공장을 고친 카페예요. 팡도르가 시그니처!
메뉴: 팡도르 7,000원 / 아메리카노 6,000원
#성수카페 #데이트 #분위기좋은카페"""

AI_FIELDS = {
    "name": "어니언 성수",
    "region": "성수동",
    "category": "카페",
    "menus": [{"name": "팡도르", "price": 7000}],
    "summary": "오래된 공장을 고친 성수동 카페",
    "tags": ["데이트", "분위기"],
}


def _headers(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


@pytest.fixture()
def openai(monkeypatch):
    """OpenAI를 부르지 않고 호출 횟수만 센다(모의 응답)."""
    calls: list[str] = []
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def fake_fields(text, *, name=None, region=None, category=None, candidates=None, timeout=0, tag_vocab=None):
        calls.append(text or "")
        return dict(AI_FIELDS)

    monkeypatch.setattr(ai_extractor, "extract_fields", fake_fields)
    return calls


def _extract(client, session, text=AMBIGUOUS_CAPTION):
    return client.post("/api/places/extract", json={"text": text}, headers=_headers(session))


# --------------------------------------------------------------------------- #
# 한도 계산·차감
# --------------------------------------------------------------------------- #
def test_quota_counts_only_ai_calls(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "5")
    session = login()
    body = client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]
    assert body["daily_free_limit"] == 5
    assert body["used"] == 0
    assert body["remaining"] == 5
    assert body["ad_free"] is False
    assert body["resets_at"].endswith("+09:00")

    assert _extract(client, session).status_code == 200
    assert len(openai) == 1
    after = client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]
    assert after["used"] == 1
    assert after["remaining"] == 4


def test_rule_only_extraction_is_unlimited(client, login, openai, monkeypatch):
    """규칙 결과가 확실해 AI를 안 부르면(지도 링크·직접 검색·확실한 캡션) 횟수를 세지 않는다."""
    session = login()
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **kwargs: False)
    response = _extract(client, session, CONFIDENT_CAPTION)
    assert response.status_code == 200, response.text
    assert openai == []  # 규칙만으로 끝났다
    assert client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]["used"] == 0


def test_limit_reached_returns_429_with_remaining_and_reset(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    assert _extract(client, session).status_code == 200

    blocked = _extract(client, session)
    assert blocked.status_code == 429, blocked.text
    error = blocked.json()["error"]
    assert error["code"] == "ai_daily_limit_reached"
    assert error["remaining"] == 0
    assert error["resets_at"].endswith("+09:00")
    assert error["quota"]["limit"] == 1
    assert "광고" in error["message"]
    # 막힌 요청은 OpenAI를 부르지도, 횟수를 더 쓰지도 않는다.
    assert len(openai) == 1
    assert client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]["used"] == 1


def test_ad_free_account_has_fair_use_limit(client, login, openai, monkeypatch):
    """평생 광고 제거도 무한이 아니라 공정사용 상한(기본 30회/일)이 있다(2026-12-24)."""
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    session = login()
    headers = _headers(session)
    client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "test", "receipt": "dev-receipt"},
        headers=headers,
    )
    for _ in range(3):
        assert _extract(client, session).status_code == 200
    quota = client.get("/api/billing/quota", headers=headers).json()["quota"]
    assert quota["ad_free"] is True
    assert quota["unlimited"] is False
    assert quota["fair_use"] is True
    assert quota["limit"] == 30
    assert quota["remaining"] == 27


def test_quota_is_per_account(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    first = login()
    second = login()
    assert _extract(client, first).status_code == 200
    assert _extract(client, first).status_code == 429
    assert _extract(client, second).status_code == 200


def test_quota_requires_login(client):
    assert client.get("/api/billing/quota").status_code == 401
    assert client.post("/api/billing/rewarded-quota").status_code == 401


# --------------------------------------------------------------------------- #
# 보상형 광고 +5회
# --------------------------------------------------------------------------- #
def test_rewarded_ad_adds_bonus_more_calls(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    headers = _headers(session)
    assert _extract(client, session).status_code == 200
    assert _extract(client, session).status_code == 429

    granted = client.post("/api/billing/rewarded-quota", headers=headers)
    assert granted.status_code == 200, granted.text
    quota = granted.json()["quota"]
    assert quota["rewarded_today"] == 1
    assert quota["limit"] == 4  # 1 + 보너스 3
    assert quota["remaining"] == 3

    for _ in range(3):
        assert _extract(client, session).status_code == 200
    assert _extract(client, session).status_code == 429


def test_rewarded_ad_has_cooldown(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_REWARD_COOLDOWN_SECONDS", "3600")
    session = login()
    headers = _headers(session)
    assert client.post("/api/billing/rewarded-quota", headers=headers).status_code == 200
    blocked = client.post("/api/billing/rewarded-quota", headers=headers)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rewarded_quota_cooldown"
    assert blocked.json()["error"]["retry_after_seconds"] == 3600
    assert client.get("/api/billing/quota", headers=headers).json()["quota"]["rewarded_today"] == 1


def test_rewarded_ad_daily_max(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_REWARD_MAX_PER_DAY", "1")
    monkeypatch.setenv("PINMAP_AI_REWARD_COOLDOWN_SECONDS", "0")
    session = login()
    headers = _headers(session)
    assert client.post("/api/billing/rewarded-quota", headers=headers).status_code == 200
    blocked = client.post("/api/billing/rewarded-quota", headers=headers)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rewarded_quota_daily_max"
    assert client.get("/api/billing/quota", headers=headers).json()["quota"]["rewards_left"] == 0


def test_rewarded_ad_is_not_needed_for_ad_free(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    session = login()
    headers = _headers(session)
    client.post("/api/billing/ad-free/verify", json={"provider": "test", "receipt": "r1"}, headers=headers)
    response = client.post("/api/billing/rewarded-quota", headers=headers)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "ad_free_unlimited"


# --------------------------------------------------------------------------- #
# 비동기 분석 작업(공유 시트)도 같은 한도
# --------------------------------------------------------------------------- #
def test_analysis_job_fails_with_limit_code(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "1")
    session = login()
    headers = _headers(session)
    assert _extract(client, session).status_code == 200  # 한 번 씀

    started = client.post(
        "/api/place-analysis-jobs",
        json={"idempotency_key": "quota_job_1", "text": AMBIGUOUS_CAPTION},
        headers=headers,
    )
    assert started.status_code in (200, 201, 202), started.text
    job_id = started.json()["job"]["id"]

    assert place_analysis_jobs.run_one() is True
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "failed"
    assert job["error"]["code"] == "ai_daily_limit_reached"
    assert "오늘은 여기까지" in job["error"]["message"]

    # 보상을 받은 뒤 같은 작업을 재시도하면 다시 돈다.
    assert client.post("/api/billing/rewarded-quota", headers=headers).status_code == 200
    retried = client.post(f"/api/place-analysis-jobs/{job_id}/retry", json={}, headers=headers)
    assert retried.status_code == 200, retried.text
    assert place_analysis_jobs.run_one() is True
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"


def test_capture_batch_counts_as_one_call(client, login, openai, monkeypatch):
    """캡처 2장 = 1회(사진 2장당 1회 올림)."""
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "5")
    monkeypatch.setattr(ai_extractor, "extract_fields_from_image", lambda *a, **k: dict(AI_FIELDS))
    session = login()
    png = base64.b64encode(
        base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        )
    ).decode("ascii")
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": png}, {"data_base64": png}]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    quota = client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]
    assert quota["used"] == 1


# --------------------------------------------------------------------------- #
# 저장·집계
# --------------------------------------------------------------------------- #
def test_usage_row_has_no_personal_content(client, login, openai):
    session = login()
    _extract(client, session)
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM ai_daily_usage WHERE user_id = ?", (session["user"]["id"],)).fetchone()
    # 3차 C(2026-12-18): 호출·토큰·추정 원가는 숫자로, 엔드포인트·모델은 라벨만 둔다.
    # 프롬프트·이미지·응답 본문을 담는 칸은 없다.
    assert set(dict(row)) == {
        "user_id", "day", "used", "rewarded_count", "last_reward_at", "updated_at",
        "ai_calls", "ai_images", "tokens_in", "tokens_out", "est_cost_microusd", "endpoints", "models",
    }


def test_account_delete_removes_usage(client, login, openai):
    session = login()
    headers = _headers(session)
    _extract(client, session)
    assert client.delete("/api/auth/me", headers=headers).status_code == 200
    with db.get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM ai_daily_usage WHERE user_id = ?", (session["user"]["id"],)).fetchone()
    assert row["n"] == 0


def test_guest_link_carries_today_usage(client):
    """게스트로 쓰던 오늘 횟수는 로그인 계정으로 이어 간다(불리한 쪽을 남긴다)."""
    guest = db.upsert_user("guest", "guest-sub")
    target = db.upsert_user("apple", "apple-sub")
    assert db.claim_ai_usage(guest["id"], 5) is True
    assert db.claim_ai_usage(guest["id"], 5) is True
    assert db.claim_ai_usage(target["id"], 5) is True
    db.link_guest_account(guest["id"], target["id"])
    usage = db.get_ai_usage(target["id"])
    assert usage["used"] == 2  # 둘 중 더 많이 쓴 쪽
    assert db.get_ai_usage(guest["id"])["used"] == 0


def test_existing_database_gets_usage_table(tmp_path, monkeypatch):
    path = tmp_path / "old.db"
    conn = sqlite3.connect(str(path))
    conn.executescript(
        """
        CREATE TABLE users (
            id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_sub TEXT NOT NULL,
            email TEXT, display_name TEXT, created_at TEXT NOT NULL
        );
        INSERT INTO users (id, provider, provider_sub, created_at) VALUES ('us_old', 'apple', 'sub', '2026-01-01');
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.init_db(seed=False)

    assert db.get_ai_usage("us_old")["used"] == 0
    assert db.claim_ai_usage("us_old", 1) is True
    assert db.claim_ai_usage("us_old", 1) is False
    assert db.get_ai_usage("us_old")["used"] == 1


def test_meta_exposes_quota_policy(client):
    body = client.get("/api/meta").json()
    policy = body["monetization"]["ai_quota"]
    assert policy["daily_free_limit"] == 5
    assert policy["rewarded_bonus"] == 3
    assert policy["reward_max_per_day"] == 2
    assert policy["daily_hard_limit"] == 15
    assert policy["ad_free_daily_limit"] == 30
    assert policy["capture_images_per_unit"] == 2
    assert policy["enabled"] is True


def test_me_reports_quota(client, login):
    session = login()
    body = client.get("/api/auth/me", headers=_headers(session)).json()
    assert body["ai_quota"]["remaining"] == billing.free_daily_limit()


# --------------------------------------------------------------------------- #
# Apple App Store Server API 검증 준비
# --------------------------------------------------------------------------- #
def test_app_store_jws_payload_is_decoded():
    payload = {"transactionId": "2000000123", "productId": billing.AD_FREE_PRODUCT_ID, "bundleId": "com.seowoo.pinmap"}
    encoded = base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b"=").decode()
    jws = f"header.{encoded}.signature"
    assert app_store.decode_jws_payload(jws) == payload
    with pytest.raises(ValueError):
        app_store.decode_jws_payload("not-a-jws")


def test_app_store_verifier_checks_bundle_and_product(monkeypatch):
    monkeypatch.setenv("PINMAP_APPLE_IAP_BUNDLE_ID", "com.seowoo.pinmap")
    info = {
        "transactionId": "2000000123",
        "productId": billing.AD_FREE_PRODUCT_ID,
        "bundleId": "com.seowoo.pinmap",
        "inAppOwnershipType": "PURCHASED",
        "environment": "Sandbox",
    }
    monkeypatch.setattr(app_store, "lookup_transaction", lambda transaction_id, env=None: dict(info))
    verified = app_store.verify_transaction("2000000123")
    assert verified["verified"] is True
    assert verified["transaction_id"] == "2000000123"

    monkeypatch.setattr(
        app_store, "lookup_transaction", lambda transaction_id, env=None: {**info, "bundleId": "com.other.app"}
    )
    assert app_store.verify_transaction("2000000123")["verified"] is False

    monkeypatch.setattr(
        app_store, "lookup_transaction", lambda transaction_id, env=None: {**info, "productId": "com.other.product"}
    )
    assert app_store.verify_transaction("2000000123", billing.AD_FREE_PRODUCT_ID)["verified"] is False


def test_app_store_verifier_is_not_connected_without_keys(monkeypatch):
    for name in ("PINMAP_APPLE_IAP_KEY_ID", "PINMAP_APPLE_IAP_ISSUER_ID", "PINMAP_APPLE_IAP_PRIVATE_KEY"):
        monkeypatch.delenv(name, raising=False)
    assert app_store.configured() is False
    assert app_store.install() is False
    assert billing.receipt_verifier_connected("apple") is False


# --------------------------------------------------------------------------- #
# Google Play 검증 준비
# --------------------------------------------------------------------------- #
def test_play_store_verifier_accepts_purchased_token(monkeypatch):
    from app.services import play_store

    monkeypatch.setattr(
        play_store,
        "lookup_product_purchase",
        lambda product_id, token: {"purchaseState": 0, "productId": billing.AD_FREE_PRODUCT_ID, "orderId": "GPA.1234", "acknowledgementState": 1},
    )
    verified = play_store.verify_purchase("play-token", billing.AD_FREE_PRODUCT_ID)
    assert verified["verified"] is True
    assert verified["transaction_id"] == "GPA.1234"


def test_play_store_verifier_rejects_pending_or_missing(monkeypatch):
    from app.services import play_store

    monkeypatch.setattr(play_store, "lookup_product_purchase", lambda product_id, token: {"purchaseState": 2})
    assert play_store.verify_purchase("play-token")["verified"] is False
    monkeypatch.setattr(play_store, "lookup_product_purchase", lambda product_id, token: None)
    assert play_store.verify_purchase("play-token")["verified"] is False


def test_play_store_verify_defers_acknowledge_until_applied(monkeypatch):
    """검증은 조회만 하고, 승인은 계정에 적용한 뒤에 한다(7차 점검)."""
    from app.services import play_store

    acked: list[tuple[str, str]] = []
    monkeypatch.setattr(
        play_store,
        "lookup_product_purchase",
        lambda product_id, token: {"purchaseState": 0, "productId": billing.AD_FREE_PRODUCT_ID, "acknowledgementState": 0},
    )
    monkeypatch.setattr(play_store, "acknowledge_product_purchase", lambda product_id, token: acked.append((product_id, token)) or True)
    verified = play_store.verify_purchase("play-token")
    assert verified["verified"] is True
    assert verified["acknowledge_required"] is True
    assert acked == [], "검증 단계에서 승인하면 다른 계정 결제를 적용하지 못하게 된다"
    # 계정에 적용한 뒤 부르는 승인 훅.
    assert play_store.acknowledge_purchase("play-token", billing.AD_FREE_PRODUCT_ID) is True
    assert acked == [(billing.AD_FREE_PRODUCT_ID, "play-token")]


def test_play_store_is_not_connected_without_service_account(monkeypatch):
    from app.services import play_store

    monkeypatch.delenv("PINMAP_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON", raising=False)
    assert play_store.configured() is False
    assert play_store.install() is False
