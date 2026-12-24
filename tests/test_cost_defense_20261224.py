"""2026-12-24 원가 방어 Phase 1(서버 패치) — 무료 5회·보상 +3×2·상한 15회·캡처 차감 단위.

- 기본 한도: 무료 5회 / 보상 +3회×하루 2번 / 하루 상한 15회(무료+보상 최대 11회).
- `POST /api/places/extract-captures` 는 요청 1번이 아니라 사진 2장당 1회(올림)를 차감한다.
- 추천 7일 패스는 하루 상한 15회, `ad_free`(평생 광고 제거)는 공정사용 하루 30회.
- 전체 합산 하루 AI 원가 회로 차단기(`ai_global_limit_reached`)가 폭주를 막는다.
- 429 `ai_daily_limit_reached` 응답 모양(`remaining`·`resets_at`·`quota`)은 기존 앱과 같다.
"""

from __future__ import annotations

import pytest

from app import db
from app.services import ai_extractor, billing, capture

PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
AMBIGUOUS_CAPTION = "오늘 다녀온 곳인데 너무 좋아서 또 가고 싶어요. 다음에 또 갈래요 ☕️"
AI_FIELDS = {"name": "성심당", "region": "은행동", "category": "카페"}


def _headers(session):
    return {"Authorization": f"Bearer {session['access_token']}"}


@pytest.fixture()
def openai(monkeypatch):
    """OpenAI를 부르지 않고 텍스트 AI 호출만 센다."""
    calls: list[str] = []
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def fake_fields(text, *, name=None, region=None, category=None, candidates=None, timeout=0, tag_vocab=None):
        calls.append(text or "")
        return dict(AI_FIELDS)

    monkeypatch.setattr(ai_extractor, "extract_fields", fake_fields)
    return calls


@pytest.fixture()
def vision(monkeypatch):
    """OpenAI를 부르지 않고 캡처 비전 호출만 센다."""
    calls: list[str] = []
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def fake_vision(raw, mime, *, tag_vocab=None):
        calls.append(mime)
        return dict(AI_FIELDS)

    monkeypatch.setattr(ai_extractor, "extract_fields_from_image", fake_vision)
    return calls


def _capture(text_hint: str | None = None) -> dict:
    item: dict = {"data_base64": PNG_B64, "mime": "image/png"}
    if text_hint is not None:
        item["text_hint"] = text_hint
    return item


def _quota(client, session) -> dict:
    return client.get("/api/billing/quota", headers=_headers(session)).json()["quota"]


def _extract(client, session):
    return client.post("/api/places/extract", json={"text": AMBIGUOUS_CAPTION}, headers=_headers(session))


# --------------------------------------------------------------------------- #
# 1. 기본 한도 값
# --------------------------------------------------------------------------- #
def test_quota_defaults_are_5_plus_3_twice_capped_at_15(monkeypatch):
    for name in (
        "PINMAP_AI_FREE_DAILY_LIMIT",
        "PINMAP_AI_REWARD_BONUS",
        "PINMAP_AI_REWARD_MAX_PER_DAY",
        "PINMAP_AI_DAILY_HARD_LIMIT",
        "PINMAP_AI_AD_FREE_DAILY_LIMIT",
        "PINMAP_AI_GLOBAL_DAILY_COST_KRW",
        "PINMAP_AI_GLOBAL_DAILY_CALL_CAP",
    ):
        monkeypatch.delenv(name, raising=False)
    assert billing.free_daily_limit() == 5
    assert billing.reward_bonus() == 3
    assert billing.reward_max_per_day() == 2
    assert billing.hard_daily_limit() == 15
    assert billing.ad_free_daily_limit() == 30
    assert billing.global_daily_cost_limit_krw() == 10_000
    assert billing.global_daily_call_cap() == 0


def test_env_vars_still_override_defaults(monkeypatch):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "7")
    monkeypatch.setenv("PINMAP_AI_REWARD_BONUS", "4")
    monkeypatch.setenv("PINMAP_AI_REWARD_MAX_PER_DAY", "1")
    monkeypatch.setenv("PINMAP_AI_DAILY_HARD_LIMIT", "20")
    monkeypatch.setenv("PINMAP_AI_AD_FREE_DAILY_LIMIT", "40")
    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", "5000")
    assert billing.free_daily_limit() == 7
    assert billing.reward_bonus() == 4
    assert billing.reward_max_per_day() == 1
    assert billing.hard_daily_limit() == 20
    assert billing.ad_free_daily_limit() == 40
    assert billing.global_daily_cost_limit_krw() == 5000


def test_default_free_quota_runs_out_after_five_calls(client, login, openai):
    """무료 5회: 5번째까지 200, 6번째는 429 `ai_daily_limit_reached`(기존 앱과 같은 모양)."""
    session = login()
    for _ in range(5):
        assert _extract(client, session).status_code == 200
    blocked = _extract(client, session)
    assert blocked.status_code == 429
    error = blocked.json()["error"]
    assert error["code"] == "ai_daily_limit_reached"
    assert error["remaining"] == 0
    assert error["resets_at"].endswith("+09:00")
    quota = error["quota"]
    assert quota["limit"] == 5
    assert quota["used"] == 5
    assert quota["remaining"] == 0
    assert quota["rewarded_bonus"] == 3
    assert quota["reward_max_per_day"] == 2
    assert quota["daily_hard_limit"] == 15
    assert "3번 더" in error["message"]
    assert len(openai) == 5


# --------------------------------------------------------------------------- #
# 2. extract-captures: 사진 2장당 1회(올림)
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(("images", "units"), [(1, 1), (2, 1), (3, 2), (4, 2), (9, 5), (10, 5)])
def test_capture_quota_units_rounds_up_per_two_images(images, units):
    assert billing.capture_quota_units(images) == units


@pytest.mark.parametrize(("images", "units"), [(1, 1), (2, 1), (3, 2), (4, 2), (10, 5)])
def test_extract_captures_deducts_ceil_half_units(client, login, vision, monkeypatch, images, units):
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "15")
    session = login()
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture() for _ in range(images)]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "ai_limit" not in body
    assert body["count"] == images
    assert len(vision) == images
    quota = _quota(client, session)
    assert quota["used"] == units
    assert quota["remaining"] == 15 - units


def test_ten_capture_batch_consumes_five_of_five_free_units(client, login, vision):
    """10장 배치 = 5회. 무료 5회를 한 번에 다 쓴다(예전엔 1회였다)."""
    session = login()
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture() for _ in range(10)]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    assert len(vision) == 10
    quota = _quota(client, session)
    assert quota["used"] == 5
    assert quota["remaining"] == 0

    # 다음 배치는 한도에 막혀 비전을 부르지 않고 한도 신호를 돌려준다.
    vision.clear()
    blocked = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(), _capture()]},
        headers=_headers(session),
    )
    assert blocked.status_code == 200, blocked.text
    body = blocked.json()
    assert body["ai_limit"]["code"] == "ai_daily_limit_reached"
    assert body["ai_limit"]["remaining"] == 0
    assert vision == []
    assert _quota(client, session)["used"] == 5


def test_capture_batch_is_blocked_without_partial_charge_when_units_short(client, login, vision, monkeypatch):
    """남은 횟수가 필요한 단위보다 적으면 일부만 빼지 않고 통째로 막는다(원자적)."""
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "2")
    session = login()
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture() for _ in range(6)]},  # ceil(6/2) = 3 > 2
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ai_limit"]["code"] == "ai_daily_limit_reached"
    assert body["ai_limit"]["remaining"] == 2  # 아직 2회는 남아 있다
    assert vision == []
    assert all(item.get("ai_limited") is True for item in body["items"])
    assert capture.AI_LIMIT_HINT in body["items"][0]["warnings"]
    assert _quota(client, session)["used"] == 0


# --------------------------------------------------------------------------- #
# 3. 무제한 경로 공정사용 상한
# --------------------------------------------------------------------------- #
def test_referral_pass_is_capped_at_daily_hard_limit(client, login, bearer, openai):
    inviter = login("apple", "cost-ref-inviter")
    invited = login("google", "cost-ref-invited")
    code = client.get("/api/referrals/me", headers=bearer(inviter["access_token"])).json()["code"]
    applied = client.post("/api/referrals/apply", json={"code": code}, headers=bearer(invited["access_token"]))
    assert applied.status_code == 200, applied.text

    quota = _quota(client, invited)
    assert quota["referral_pass"] is True
    assert quota["unlimited"] is False
    assert quota["fair_use"] is True
    assert quota["limit"] == 15
    assert quota["remaining"] == 15
    assert quota["rewards_left"] == 0  # 광고 보상으로 늘릴 수 없다

    # 하루 상한(15회)을 다 쓰면 429 — 광고 보상을 권하지 않는다.
    assert db.claim_ai_usage(invited["user"]["id"], 15, quota["day"], units=15) is True
    blocked = _extract(client, invited)
    assert blocked.status_code == 429, blocked.text
    error = blocked.json()["error"]
    assert error["code"] == "ai_daily_limit_reached"
    assert error["remaining"] == 0
    assert error["quota"]["limit"] == 15
    assert error["quota"]["used"] == 15
    assert "광고를 보면" not in error["message"]
    assert error["message"].startswith("오늘은 여기까지")
    assert openai == []


def test_ad_free_default_cap_is_thirty_per_day(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    session = login()
    headers = _headers(session)
    verified = client.post(
        "/api/billing/ad-free/verify", json={"provider": "test", "receipt": "cost-ad-free"}, headers=headers
    )
    assert verified.status_code == 200, verified.text

    quota = _quota(client, session)
    assert quota["ad_free"] is True
    assert quota["unlimited"] is False
    assert quota["fair_use"] is True
    assert quota["limit"] == 30
    assert quota["remaining"] == 30
    assert quota["rewards_left"] == 0

    # 30회를 다 쓰면 AI 보완은 429. 광고 없는 계정이라 보상 문구를 쓰지 않는다.
    assert db.claim_ai_usage(session["user"]["id"], 30, quota["day"], units=30) is True
    blocked = _extract(client, session)
    assert blocked.status_code == 429, blocked.text
    error = blocked.json()["error"]
    assert error["code"] == "ai_daily_limit_reached"
    assert error["quota"]["limit"] == 30
    assert error["quota"]["fair_use"] is True
    assert "광고를 보면" not in error["message"]
    assert openai == []


def test_ad_free_cap_is_overridable_by_env(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    monkeypatch.setenv("PINMAP_AI_AD_FREE_DAILY_LIMIT", "2")
    session = login()
    headers = _headers(session)
    assert client.post(
        "/api/billing/ad-free/verify", json={"provider": "test", "receipt": "cost-ad-free-2"}, headers=headers
    ).status_code == 200
    assert _quota(client, session)["limit"] == 2
    assert _extract(client, session).status_code == 200
    assert _extract(client, session).status_code == 200
    blocked = _extract(client, session)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["quota"]["used"] == 2
    assert _quota(client, session)["remaining"] == 0


def test_ad_free_reward_claim_still_refused(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    session = login()
    headers = _headers(session)
    assert client.post(
        "/api/billing/ad-free/verify", json={"provider": "test", "receipt": "cost-ad-free-reward"}, headers=headers
    ).status_code == 200
    response = client.post("/api/billing/rewarded-quota", headers=headers)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "ad_free_unlimited"


# --------------------------------------------------------------------------- #
# 4. 전체 합산 하루 AI 원가 회로 차단기
# --------------------------------------------------------------------------- #
def _add_global_cost(ai_calls: int = 5, microusd: int = 1_000_000) -> str:
    other = db.upsert_user("guest", "cost-global-other")
    day = billing.now_kst().date().isoformat()
    db.add_ai_usage_metrics(other["id"], day=day, ai_calls=ai_calls, est_cost_microusd=microusd)
    return day


def test_global_cost_breaker_trips_and_blocks_ai(client, login, openai, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", "1")  # 1원
    _add_global_cost(ai_calls=5, microusd=1_000_000)  # $1 = 1,450원 > 1원

    info = billing.global_daily_breaker()
    assert info is not None
    assert info["reason"] == "cost"
    assert info["ai_calls"] == 5
    assert info["est_cost_krw"] == 1450.0
    assert info["cost_limit_krw"] == 1

    session = login()
    response = _extract(client, session)
    assert response.status_code == 429, response.text
    error = response.json()["error"]
    assert error["code"] == "ai_global_limit_reached"
    assert error["scope"] == "global_daily"
    assert "다시" in error["message"]
    assert openai == []  # OpenAI 호출 전에 막혔다
    assert _quota(client, session)["used"] == 0  # 개인 횟수는 차감하지 않았다


def test_global_breaker_is_off_below_the_default_ceiling(client, login, openai):
    _add_global_cost(ai_calls=5, microusd=1_000_000)  # 1,450원 < 기본 10,000원
    assert billing.global_daily_breaker() is None
    session = login()
    assert _extract(client, session).status_code == 200
    assert len(openai) == 1


def test_global_call_cap_breaker(client, monkeypatch):
    monkeypatch.delenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", raising=False)
    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_CALL_CAP", "3")
    _add_global_cost(ai_calls=3, microusd=0)
    info = billing.global_daily_breaker()
    assert info is not None
    assert info["reason"] == "calls"
    assert info["call_cap"] == 3


def test_global_breaker_zero_cost_limit_disables_cost_check(client, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", "0")
    _add_global_cost(ai_calls=5, microusd=50_000_000)
    assert billing.global_daily_breaker() is None


def test_capture_batch_under_global_breaker_returns_signal_without_ai(client, login, vision, monkeypatch):
    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", "1")
    _add_global_cost(ai_calls=5, microusd=1_000_000)
    session = login()
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [_capture(), _capture()]},
        headers=_headers(session),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ai_limit"]["code"] == "ai_global_limit_reached"
    assert "다시" in body["ai_limit"]["message"]
    assert vision == []
    assert [item.get("ai_limited") for item in body["items"]] == [True, True]
    assert capture.AI_GLOBAL_LIMIT_HINT in body["items"][0]["warnings"]
    assert _quota(client, session)["used"] == 0


def test_analysis_job_under_global_breaker_fails_with_its_code(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    monkeypatch.setenv("PINMAP_AI_GLOBAL_DAILY_COST_KRW", "1")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(ai_extractor, "extract_fields", lambda *a, **k: dict(AI_FIELDS))
    _add_global_cost(ai_calls=5, microusd=1_000_000)

    session = login()
    headers = _headers(session)
    started = client.post(
        "/api/place-analysis-jobs",
        json={"idempotency_key": "cost_global_job_1", "text": AMBIGUOUS_CAPTION},
        headers=headers,
    )
    assert started.status_code in (200, 201, 202), started.text
    job_id = started.json()["job"]["id"]
    assert place_analysis_jobs.run_one() is True
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "failed"
    assert job["error"]["code"] == "ai_global_limit_reached"
    assert "다시" in job["error"]["message"]


def test_quota_error_payload_keeps_mobile_fields(client, login, openai, monkeypatch):
    """기존 앱(`aiQuota.ts`)이 읽는 필드가 그대로 있어야 앱 재빌드 없이 적용된다."""
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "0")
    session = login()
    error = _extract(client, session).json()["error"]
    assert error["code"] == "ai_daily_limit_reached"
    assert isinstance(error["remaining"], int)
    assert isinstance(error["resets_at"], str)
    quota = error["quota"]
    for key in (
        "authenticated", "ad_free", "unlimited", "day", "used", "limit", "remaining",
        "daily_free_limit", "daily_hard_limit", "rewarded_bonus", "rewarded_today",
        "rewards_left", "reward_max_per_day", "reward_cooldown_seconds", "resets_at",
        "resets_in_seconds",
    ):
        assert key in quota, key
    assert quota["limit"] == 0


def test_meta_policy_exposes_new_limits(client):
    policy = client.get("/api/meta").json()["monetization"]["ai_quota"]
    assert policy["daily_free_limit"] == 5
    assert policy["rewarded_bonus"] == 3
    assert policy["reward_max_per_day"] == 2
    assert policy["daily_hard_limit"] == 15
    assert policy["ad_free_daily_limit"] == 30
    assert policy["capture_images_per_unit"] == 2
    assert policy["global_daily_cost_limit_krw"] == 10000
