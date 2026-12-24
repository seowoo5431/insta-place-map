"""수익화 서버 로직 (issue #13 · AI 일일 한도 + 보상형 광고).

## 1) 광고 제거(1회 결제) 영수증 검증

앱은 App Store/Google Play에서 결제한 영수증을 서버로 보내고, 서버가 검증한 뒤에만
`users.ad_free`를 켠다. 실제 스토어 검증은 키·시크릿이 필요하므로 여기서는 **훅**만 두고,
운영 배포에서 `set_receipt_verifier()`로 연결한다(`app/services/app_store.py`가 Apple 쪽을,
`app/services/play_store.py`가 Google 쪽을 맡는다).

검증(조회)과 승인(acknowledge)은 따로 둔다. Google Play는 계정에 적용한 **뒤** 승인해야 하고,
적용하지 못한 결제(다른 계정 것)는 승인하지 않아야 그 계정이 나중에 받을 수 있다.

- `PINMAP_BILLING_TEST_MODE`: 개발용 테스트 결제. 값이 없으면 `PINMAP_AUTH_REQUIRED`가
  꺼진 로컬/체험 인스턴스에서만 켜진다(운영은 `true`/`false`를 명시한다).
- 테스트 모드에서도 영수증 문자열은 필수다(빈 값으로 결제된 것처럼 만들 수 없다).

주의: 여기서는 결제 금액을 다시 계산하지 않는다. 상품 ID와 영수증이 스토어에서 확인되면
그 상품의 가격(스토어 설정값)으로 결제된 것이다.

## 2) AI 분석 일일 무료 한도(기본 5회) + 보상형 광고(+3회, 하루 2번) · 상한 15회

- 세는 것은 **실제 OpenAI 호출이 일어난 분석만**이다. 지도 링크·직접 검색처럼 규칙만으로
  끝나는 요청은 무제한이다. 호출부(`app/main.py`·`place_analysis_jobs`)가 AI를 부르기 직전에
  `ai_gate(user)`가 돌려준 콜백을 부른다(콜백은 요청·작업마다 한 번만 센다).
- 캡처 일괄 읽기(`POST /api/places/extract-captures`)는 **사진 2장당 1회(올림)**로 센다.
  1~2장=1회, 3~4장=2회 … 10장=5회(요청 1번을 1회로 세던 악용을 막는다).
- 한도를 넘으면 `AIQuotaExceeded`(429 `ai_daily_limit_reached`)를 던지고, 남은 횟수·리셋 시각을
  오류 본문에 함께 담는다.
- 2026-12-24 원가 방어(Phase 1): 무료 5회 · 보상 +3회×하루 2번 = 최대 11회, 어떤 경로로도 하루
  **15회**(`AI_DAILY_HARD_LIMIT`)를 넘지 못한다.
- `ad_free`(평생 광고 제거)와 추천코드 7일 패스는 더 이상 무한이 아니다. `ad_free`는 공정사용
  상한 하루 30회(`PINMAP_AI_AD_FREE_DAILY_LIMIT`), 7일 패스는 하루 상한 15회다.
- 전체 계정 합산 하루 AI 추정 원가가 상한(기본 10,000원, `PINMAP_AI_GLOBAL_DAILY_COST_KRW`)을
  넘으면 회로 차단기(`ai_global_limit_reached`)가 모든 AI 호출을 잠시 막는다.
- 보상형 광고를 끝까지 본 뒤 앱이 `POST /api/billing/rewarded-quota`를 부르면 그날 한도에
  +3회가 붙는다. 어뷰징을 줄이려고 하루 상한(기본 2번)과 쿨다운(기본 45초)을 둔다.
  (광고 시청 사실 자체는 아직 서버가 확인하지 않는다 — AdMob SSV 연결은 `docs/monetization.md` 참고.)
"""

from __future__ import annotations

import os
import threading
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from .. import db

AD_FREE_PRODUCT_ID = "com.seowoo.pinmap.ad_free"
AD_FREE_PRICE_KRW = 4900
AD_FREE_PRICE_LABEL = "4,900원"

# AI 분석 하루 무료 횟수와 보상형 광고 설정(환경변수로 조정, 잘못된 값은 기본값).
# 2026-12-24 원가 방어(Phase 1): 무료 15→5회, 보상 +5→+3회×하루 2번, 하루 상한 30→15회.
AI_FREE_DAILY_LIMIT = 5
AI_REWARD_BONUS = 3
AI_REWARD_MAX_PER_DAY = 2
AI_REWARD_COOLDOWN_SECONDS = 45
# 악용 방지 상한: 무료+보상 보너스를 모두 더해도 하루 15회를 넘지 않는다(5 + 3×2 = 11).
AI_DAILY_HARD_LIMIT = 15
# 광고 제거(평생) 계정 공정사용 상한: 무한 대신 하루 30회.
AI_AD_FREE_DAILY_LIMIT = 30
# 캡처 일괄 읽기 차감 단위: 사진 2장당 1회(올림).
CAPTURE_IMAGES_PER_QUOTA_UNIT = 2
# 전체 계정 합산 하루 AI 추정 원가 상한(원). 0이면 끈다.
AI_GLOBAL_DAILY_COST_KRW = 10_000
# 전체 계정 합산 하루 AI 호출 수 상한(0이면 끈다). 원가 상한과 함께 회로 차단기로 쓴다.
AI_GLOBAL_DAILY_CALL_CAP = 0
# ai_usage 의 추정 원가 기준과 같은 환율(1,450원/$).
KRW_PER_USD = 1450.0

KST = timezone(timedelta(hours=9))

_TRUTHY = {"1", "true", "yes", "on"}

ReceiptVerifier = Callable[[str, str | None], dict[str, Any]]
# 구매 승인 훅 (영수증, 상품 ID) → 승인 성공 여부. Google Play만 쓴다.
PurchaseAcknowledger = Callable[[str, str | None], bool]


class BillingError(Exception):
    """결제·한도 오류. `status_code`·`code`·`extra`는 API 오류 형식으로 그대로 쓰인다."""

    def __init__(self, status_code: int, code: str, message: str, extra: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra or {}


class AIQuotaExceeded(BillingError):
    """오늘의 AI 분석 한도를 다 썼다. 한도·남은 횟수·리셋 시각을 함께 담는다.

    응답 모양(code `ai_daily_limit_reached`, `remaining`·`resets_at`·`quota`)은 기존 앱이
    그대로 읽는다(앱 재빌드 없이 적용). 광고 보상이 없는 계정(`ad_free`·7일 패스)은
    "광고를 보면 더" 대신 내일 다시 쓰라는 문장을 쓴다.
    """

    def __init__(self, quota: dict[str, Any]) -> None:
        if quota.get("fair_use") or quota.get("ad_free") or quota.get("unlimited"):
            message = "오늘은 여기까지! 내일 다시 이용해 주세요."
        else:
            message = f"오늘은 여기까지! 광고를 보면 {reward_bonus()}번 더 저장할 수 있어요."
        super().__init__(
            429,
            "ai_daily_limit_reached",
            message,
            extra={
                "remaining": quota.get("remaining", 0),
                "resets_at": quota.get("resets_at"),
                "quota": quota,
            },
        )
        self.quota = quota


class AIGlobalBudgetExceeded(BillingError):
    """전체 계정 합산 하루 AI 원가·호출 상한(회로 차단기)에 걸렸다.

    개인 한도와 다른 코드(`ai_global_limit_reached`, 429)라 앱은 한도 시트 대신 서버가 준
    안내 문장을 보여 준다. 앱의 `quotaErrorInfo` 는 `ai_daily_limit_reached` 에만 반응한다.
    """

    def __init__(self, info: dict[str, Any]) -> None:
        super().__init__(
            429,
            "ai_global_limit_reached",
            "지금은 AI 분석 사용이 많아 잠시 멈췄어요. 내일 다시 시도해 주세요.",
            extra={"scope": "global_daily", **info},
        )
        self.info = info


def _env_flag(name: str) -> bool | None:
    raw = os.environ.get(name)
    if raw is None:
        return None
    return raw.strip().lower() in _TRUTHY


def _env_int(name: str, default: int, *, minimum: int = 0) -> int:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        return max(minimum, int(raw.strip()))
    except ValueError:
        return default


def test_mode() -> bool:
    """개발용 테스트 결제 허용 여부. 명시가 없으면 로컬(인증 미강제) 인스턴스에서만 켠다."""
    explicit = _env_flag("PINMAP_BILLING_TEST_MODE")
    if explicit is not None:
        return explicit
    required = _env_flag("PINMAP_AUTH_REQUIRED")
    return not bool(required)


def admob_enabled() -> bool:
    """`PINMAP_ADMOB_ENABLED`(기본 true).

    2026-12-06 서우 님 결정으로 앱의 광고 슬롯을 켠다('광고 제거' 4,900원 인앱결제가 실제
    광고와 맞물린다). 끄려면 `PINMAP_ADMOB_ENABLED=false` 를 명시한다.
    """
    value = _env_flag("PINMAP_ADMOB_ENABLED")
    return True if value is None else value


# --------------------------------------------------------------------------- #
# AI 일일 한도
# --------------------------------------------------------------------------- #
def quota_enabled() -> bool:
    """`PINMAP_AI_QUOTA_ENABLED`(기본 켜짐). 끄면 모든 계정이 무제한(로컬 실험용)."""
    return _env_flag("PINMAP_AI_QUOTA_ENABLED") is not False


def free_daily_limit() -> int:
    return _env_int("PINMAP_AI_FREE_DAILY_LIMIT", AI_FREE_DAILY_LIMIT)


def hard_daily_limit() -> int:
    """악용 방지 상한(기본 15회). 무료 한도·보상 보너스를 더해도 이 값을 넘지 않는다."""
    return _env_int("PINMAP_AI_DAILY_HARD_LIMIT", AI_DAILY_HARD_LIMIT, minimum=1)


def ad_free_daily_limit() -> int:
    """광고 제거(평생) 계정 공정사용 상한(기본 30회/일)."""
    return _env_int("PINMAP_AI_AD_FREE_DAILY_LIMIT", AI_AD_FREE_DAILY_LIMIT, minimum=1)


def global_daily_cost_limit_krw() -> int:
    """전체 계정 합산 하루 AI 추정 원가 상한(원, 기본 10,000원). 0이면 원가 차단기를 끈다."""
    return _env_int("PINMAP_AI_GLOBAL_DAILY_COST_KRW", AI_GLOBAL_DAILY_COST_KRW)


def global_daily_call_cap() -> int:
    """전체 계정 합산 하루 AI 호출 수 상한(기본 0=끔)."""
    return _env_int("PINMAP_AI_GLOBAL_DAILY_CALL_CAP", AI_GLOBAL_DAILY_CALL_CAP)


def capture_quota_units(image_count: int) -> int:
    """캡처 일괄 읽기 1번이 차감하는 AI 횟수: 사진 2장당 1회(올림).

    1장=1, 2장=1, 3장=2, 10장=5.
    """
    count = max(0, int(image_count))
    per = max(1, CAPTURE_IMAGES_PER_QUOTA_UNIT)
    return (count + per - 1) // per


def reward_bonus() -> int:
    return _env_int("PINMAP_AI_REWARD_BONUS", AI_REWARD_BONUS)


def reward_max_per_day() -> int:
    return _env_int("PINMAP_AI_REWARD_MAX_PER_DAY", AI_REWARD_MAX_PER_DAY)


def reward_cooldown_seconds() -> int:
    return _env_int("PINMAP_AI_REWARD_COOLDOWN_SECONDS", AI_REWARD_COOLDOWN_SECONDS)


def now_kst() -> datetime:
    """지금(한국 시간). 테스트가 시각을 바꿔 끼울 수 있게 함수로 둔다."""
    return datetime.now(KST)


def next_reset_at(now: datetime | None = None) -> datetime:
    """다음 한도 초기화 시각: 한국 시간 자정(다음 날 00:00)."""
    current = now or now_kst()
    tomorrow = current + timedelta(days=1)
    return tomorrow.replace(hour=0, minute=0, second=0, microsecond=0)


def global_daily_usage(now: datetime | None = None) -> dict[str, Any]:
    """전체 계정 합산 오늘의 AI 호출 수·추정 원가(원). 회로 차단기의 입력이다."""
    day = (now or now_kst()).date().isoformat()
    totals = db.ai_global_usage(day)
    spent_krw = totals["est_cost_microusd"] * KRW_PER_USD / 1_000_000
    return {**totals, "est_cost_krw": round(spent_krw, 2)}


def global_daily_breaker(now: datetime | None = None) -> dict[str, Any] | None:
    """전체 계정 합산 하루 AI 원가·호출 상한을 넘었으면 차단 정보를, 아니면 `None`.

    한 계정이 아니라 그날 모든 계정의 `ai_daily_usage` 합으로 본다(폭주 청구 방지).
    상한 값이 둘 다 0이면 꺼진다.
    """
    cost_limit = global_daily_cost_limit_krw()
    call_cap = global_daily_call_cap()
    if cost_limit <= 0 and call_cap <= 0:
        return None
    totals = global_daily_usage(now)
    spent_krw = totals["est_cost_krw"]
    over_cost = cost_limit > 0 and spent_krw >= cost_limit
    over_calls = call_cap > 0 and totals["ai_calls"] >= call_cap
    if not (over_cost or over_calls):
        return None
    return {
        "day": totals["day"],
        "ai_calls": totals["ai_calls"],
        "est_cost_krw": spent_krw,
        "cost_limit_krw": cost_limit,
        "call_cap": call_cap,
        "reason": "cost" if over_cost else "calls",
    }


def ai_quota(user: dict[str, Any] | None, *, now: datetime | None = None, usage: dict[str, Any] | None = None) -> dict[str, Any]:
    """이 사용자의 오늘 AI 분석 한도 상태.

    - 로그인 전(익명) 요청은 세지 않는다(`authenticated=False`, `unlimited=True`).
    - `ad_free`(평생 광고 제거)는 공정사용 상한 하루 30회, 추천코드 7일 패스는 하루 상한
      (기본 15회)으로 막는다. 둘 다 `unlimited=False`, `fair_use=True`, `limit`·`remaining`이
      채워진다(앱의 기존 한도 표시를 그대로 쓴다).
    - `usage` 를 넘기면 오늘 사용량을 다시 조회하지 않는다(`/api/auth/me` 가 통계와 함께
      한 번의 왕복으로 읽어 넘긴다).
    """
    current = now or now_kst()
    reset = next_reset_at(current)
    policy = {
        "daily_free_limit": free_daily_limit(),
        "rewarded_bonus": reward_bonus(),
        "reward_max_per_day": reward_max_per_day(),
        "reward_cooldown_seconds": reward_cooldown_seconds(),
        "daily_hard_limit": hard_daily_limit(),
        "ad_free_daily_limit": ad_free_daily_limit(),
        "resets_at": reset.isoformat(timespec="seconds"),
        "resets_in_seconds": max(0, int((reset - current).total_seconds())),
    }
    if user is None:
        return {
            "authenticated": False,
            "ad_free": False,
            "unlimited": True,
            "fair_use": False,
            "fair_use_daily_limit": None,
            "day": current.date().isoformat(),
            "used": 0,
            "rewarded_today": 0,
            "limit": None,
            "remaining": None,
            "rewards_left": reward_max_per_day(),
            **policy,
        }

    ad_free = bool(user.get("ad_free"))
    # 추천코드 7일 패스: 광고는 없지만 AI는 하루 상한(15회)까지만 쓴다(2026-12-24 공정사용).
    pass_active = db.referral_pass_active(user)
    usage = usage if usage is not None else db.get_ai_usage(user["id"], current.date().isoformat())
    quota_on = quota_enabled()
    fair_use = False
    if not quota_on:
        unlimited = True
        limit: int | None = None
    elif ad_free:
        unlimited = False
        fair_use = True
        limit = ad_free_daily_limit()
    elif pass_active:
        unlimited = False
        fair_use = True
        limit = hard_daily_limit()
    else:
        unlimited = False
        limit = min(free_daily_limit() + reward_bonus() * usage["rewarded_count"], hard_daily_limit())
    remaining = None if limit is None else max(0, limit - usage["used"])
    cooldown_left = 0
    if usage["last_reward_at"] is not None:
        passed = int(current.timestamp()) - usage["last_reward_at"]
        cooldown_left = max(0, reward_cooldown_seconds() - passed)
    # 광고 없는 공정사용 계정은 보상으로 한도를 늘릴 수 없으므로 남은 보상도 0으로 알린다.
    rewards_left = 0 if fair_use else max(0, reward_max_per_day() - usage["rewarded_count"])
    return {
        "authenticated": True,
        "ad_free": ad_free or pass_active,
        "unlimited": unlimited,
        "fair_use": fair_use,
        "fair_use_daily_limit": limit if fair_use else None,
        "referral_pass": pass_active,
        "referral_pass_until": db.referral_reward_until(user) if pass_active else None,
        "day": usage["day"],
        "used": usage["used"],
        "rewarded_today": usage["rewarded_count"],
        "rewards_left": rewards_left,
        "reward_cooldown_left": cooldown_left,
        "limit": limit,
        "remaining": remaining,
        **policy,
    }


def quota_policy() -> dict[str, Any]:
    """`/api/meta`용 공개 정책 값(사용자별 사용량 없음)."""
    return {
        "daily_free_limit": free_daily_limit(),
        "rewarded_bonus": reward_bonus(),
        "reward_max_per_day": reward_max_per_day(),
        "reward_cooldown_seconds": reward_cooldown_seconds(),
        "daily_hard_limit": hard_daily_limit(),
        "ad_free_daily_limit": ad_free_daily_limit(),
        "capture_images_per_unit": CAPTURE_IMAGES_PER_QUOTA_UNIT,
        "global_daily_cost_limit_krw": global_daily_cost_limit_krw(),
        "enabled": quota_enabled(),
    }


def consume_ai_call(user: dict[str, Any] | None, *, units: int = 1) -> dict[str, Any]:
    """AI 호출 1회(또는 `units`회)를 센다. 오늘 한도를 넘었으면 `AIQuotaExceeded`.

    - 먼저 전체 합산 회로 차단기를 본다(넘었으면 `AIGlobalBudgetExceeded`).
    - 한도 확인과 차감은 `db.claim_ai_usage`의 조건부 UPDATE 한 번으로 처리한다.
      남은 횟수가 `units`보다 적으면 아무것도 차감하지 않고 한도 오류를 낸다.
    """
    if user is None:
        return ai_quota(None)
    units = max(1, int(units))
    trip = global_daily_breaker()
    if trip is not None:
        raise AIGlobalBudgetExceeded(trip)
    quota = ai_quota(user)
    if quota["unlimited"]:
        db.increment_ai_usage(user["id"], units=units)
        return ai_quota(user)
    limit = int(quota["limit"] or 0)
    if not db.claim_ai_usage(user["id"], limit, units=units):
        raise AIQuotaExceeded(ai_quota(user))
    return ai_quota(user)


class AICallGate:
    """한 요청(또는 한 분석 작업)에서 실제 AI를 부르기 직전에 부르는 콜백.

    한 요청이 AI를 여러 번 불러도(캡처 여러 장 등) 한 번만 센다. `units`는 이 요청이 차감할
    AI 횟수다(기본 1, 캡처 일괄 읽기는 `capture_quota_units(사진 수)`).
    """

    def __init__(self, user: dict[str, Any] | None, *, units: int = 1) -> None:
        self.user = user
        self.units = max(1, int(units))
        self.charged = False
        self.quota: dict[str, Any] | None = None
        # 캡처 여러 장을 병렬로 읽으면(AI 실호출 직전 콜백이 동시에 들어온다) 한 번만 세야 한다.
        self._lock = threading.Lock()

    def __call__(self) -> None:
        if self.charged or self.user is None:
            return
        with self._lock:
            if self.charged:
                return
            self.quota = consume_ai_call(self.user, units=self.units)
            self.charged = True


def ai_gate(user: dict[str, Any] | None, *, units: int = 1) -> AICallGate | None:
    """AI 호출 직전 검사기. 로그인 사용자가 없으면 `None`(한도 없음)."""
    if user is None:
        return None
    return AICallGate(user, units=units)


def grant_rewarded_quota(user: dict[str, Any]) -> dict[str, Any]:
    """보상형 광고를 본 뒤 오늘 AI 분석 한도에 보너스(+3회)를 더한다."""
    quota = ai_quota(user)
    if quota["ad_free"] or quota["unlimited"]:
        raise BillingError(
            409,
            "ad_free_unlimited",
            "광고 없는 계정이에요. 오늘 한도를 다 썼다면 내일 다시 이용해 주세요.",
            extra={"quota": quota},
        )
    if quota["rewards_left"] <= 0:
        raise BillingError(
            429,
            "rewarded_quota_daily_max",
            f"광고 보상은 하루 {reward_max_per_day()}번까지 받을 수 있어요. 내일 다시 받을 수 있어요.",
            extra={"quota": quota, "resets_at": quota["resets_at"]},
        )
    result = db.add_ai_reward(
        user["id"],
        max_rewards=reward_max_per_day(),
        cooldown_seconds=reward_cooldown_seconds(),
    )
    if not result["granted"]:
        raise BillingError(
            429,
            "rewarded_quota_cooldown",
            "광고 보상은 조금 뒤에 다시 받을 수 있어요.",
            extra={"quota": ai_quota(user), "retry_after_seconds": reward_cooldown_seconds()},
        )
    return ai_quota(user)


# --------------------------------------------------------------------------- #
# 광고 제거(1회 결제) 영수증 검증
# --------------------------------------------------------------------------- #
_VERIFIERS: dict[str, ReceiptVerifier] = {}
_ACKNOWLEDGERS: dict[str, PurchaseAcknowledger] = {}


def set_receipt_verifier(provider: str, verifier: ReceiptVerifier | None) -> None:
    """운영 스토어 검증기 연결(테스트·배포용 훅). `None`이면 해제."""
    if verifier is None:
        _VERIFIERS.pop(provider, None)
    else:
        _VERIFIERS[provider] = verifier


def set_purchase_acknowledger(provider: str, acknowledger: Callable[..., bool] | None) -> None:
    """구매 승인 훅 연결(`None`이면 승인하지 않는다 — 예: `PINMAP_GOOGLE_PLAY_ACKNOWLEDGE=false`)."""
    if acknowledger is None:
        _ACKNOWLEDGERS.pop(provider, None)
    else:
        _ACKNOWLEDGERS[provider] = acknowledger


def reset_receipt_verifiers() -> None:
    _VERIFIERS.clear()
    _ACKNOWLEDGERS.clear()


def acknowledge_purchase(provider: str, receipt: str, product_id: str | None = None) -> bool:
    """계정에 적용한 결제를 스토어에 승인한다. 훅이 없거나 실패하면 False.

    Google Play는 3일 안에 승인하지 않으면 자동 환불한다. 다만 **적용하지 못한 결제는
    승인하지 않는다** — 승인하면 그 구매를 다른 계정이 다시 받을 수 없기 때문이다.
    """
    acknowledger = _ACKNOWLEDGERS.get(provider)
    if acknowledger is None:
        return False
    try:
        return bool(acknowledger(receipt, product_id))
    except Exception:  # noqa: BLE001 - 승인 실패가 계정 적용을 뒤집지는 않는다.
        return False


def receipt_verifier_connected(provider: str) -> bool:
    return provider in _VERIFIERS


def verify_receipt(provider: str, receipt: str, product_id: str | None = None) -> dict[str, Any]:
    """영수증을 검증한다. 실패하면 `BillingError`를 던진다.

    반환: `{"verified": True, "mode": "test"|"store", "provider": ..., "product_id": ...,
    "transaction_id": ..., "app_account_token": ..., "external_account_id": ...,
    "acknowledge_required": bool}`
    `app_account_token`이 있으면 이 결제가 그 계정에 묶였다는 뜻이다(없으면 예전 결제).
    `external_account_id`는 Google Play가 돌려준 `obfuscatedExternalAccountId`(결제를 시작한
    계정의 app_account_token)이다. Apple은 영수증 안의 `appAccountToken`으로 대조한다.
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
            "app_account_token": None,
            "external_account_id": None,
            "acknowledge_required": False,
        }

    verifier = _VERIFIERS.get(provider)
    if verifier is None:
        raise BillingError(
            503,
            "receipt_verifier_unavailable",
            "영수증 검증이 아직 연결되지 않았어요. 잠시 뒤 다시 시도해 주세요.",
        )

    result = verifier(code, product_id)
    if result and result.get("revoked"):
        # 환불·회수된 결제: 다른 영수증으로 다시 확인해도 결과가 같다.
        raise BillingError(
            403,
            "purchase_revoked",
            "환불되어 사용할 수 없는 결제예요. 광고 제거가 적용되지 않아요.",
            extra={"transaction_id": result.get("transaction_id")},
        )
    if result and result.get("transient"):
        # Apple 쪽 일시 장애·키 오설정은 "영수증이 틀렸다"가 아니다. 잠시 뒤 다시 시도하게 한다.
        raise BillingError(
            503,
            "receipt_verifier_unavailable",
            "스토어 결제 확인이 지금 안 돼요. 잠시 뒤 다시 시도해 주세요.",
        )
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
        "app_account_token": (str(result.get("app_account_token") or "").strip().lower() or None)
        if result.get("app_account_token")
        else None,
        "external_account_id": (str(result.get("external_account_id") or "").strip().lower() or None)
        if result.get("external_account_id")
        else None,
        "acknowledge_required": bool(result.get("acknowledge_required")),
    }


def status() -> dict[str, Any]:
    """메타 응답용 설정 상태(가격·상품 ID는 공개해도 되는 값)."""
    return {
        "product_id": AD_FREE_PRODUCT_ID,
        "price_krw": AD_FREE_PRICE_KRW,
        "price_label": AD_FREE_PRICE_LABEL,
        "test_mode": test_mode(),
        "admob_enabled": admob_enabled(),
        "apple_verifier_ready": receipt_verifier_connected("apple"),
        "google_verifier_ready": receipt_verifier_connected("google"),
    }
