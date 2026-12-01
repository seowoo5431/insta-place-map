"""예약·주변 제휴 링크 (issue #13).

제휴 파트너 주소는 **환경변수로만** 설정한다. 설정이 없으면 기본 비활성(링크를 만들지 않음)이며,
장소 상세에는 기존 `source_url`만 남는다. 링크는 항상 `https`이고, 가게명은 검색어로
퍼센트 인코딩해 넣는다(템플릿에 `{query}`가 없거나 스킴이 다르면 만들지 않는다).

- 식당·카페·디저트·바 → 캐치테이블/네이버 예약 검색
- 숙소·여행(이름·태그에 호텔·펜션 등이 있을 때) → 여기어때/야놀자

노출 규칙(issue #13): 제휴 링크에는 항상 `제휴` 라벨(`disclosure`)을 붙이고,
클라이언트는 `rel="sponsored noopener"`로 연다. 개인 식별자는 링크에 넣지 않는다.
"""

from __future__ import annotations

import os
from typing import Any
from urllib.parse import quote_plus, urlsplit

DISCLOSURE = "제휴"
BUTTON_LABEL = "🍽️ 예약·주변 정보 보기"

_TRUTHY = {"1", "true", "yes", "on"}

# 카테고리별 파트너와 설정 예시. 실제 주소는 환경변수로 넣는다.
CATCHTABLE = "catchtable"
NAVER_BOOKING = "naver_booking"
YEOGI = "yeogi"
YANOLJA = "yanolja"

PROVIDERS: dict[str, dict[str, str]] = {
    CATCHTABLE: {
        "provider_label": "캐치테이블",
        "env": "PINMAP_CATCHTABLE_PARTNER_URL",
        "sample": "https://app.catchtable.co.kr/ct/shop/search?keyword={query}",
    },
    NAVER_BOOKING: {
        "provider_label": "네이버 예약",
        "env": "PINMAP_NAVER_BOOKING_PARTNER_URL",
        "sample": "https://search.naver.com/search.naver?query={query}+예약",
    },
    YEOGI: {
        "provider_label": "여기어때",
        "env": "PINMAP_YEOGI_PARTNER_URL",
        "sample": "https://www.yeogi.com/domestic-accommodations?keyword={query}",
    },
    YANOLJA: {
        "provider_label": "야놀자",
        "env": "PINMAP_YANOLJA_PARTNER_URL",
        "sample": "https://www.yanolja.com/search?keyword={query}",
    },
}

FOOD_CATEGORIES = {"식당", "카페", "디저트", "바"}
LODGING_KEYWORDS = ("호텔", "숙소", "펜션", "리조트", "모텔", "게스트하우스", "스테이", "여관", "글램핑")


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in _TRUTHY


def enabled() -> bool:
    """`PINMAP_AFFILIATE_ENABLED`(기본 false)일 때만 제휴 링크를 만든다."""
    return _env_flag("PINMAP_AFFILIATE_ENABLED")


def _provider_url(provider: str) -> str:
    """환경변수로 설정한 파트너 주소(없으면 빈 문자열)."""
    return (os.environ.get(PROVIDERS[provider]["env"]) or "").strip()


def _search_url(template: str, query: str) -> str | None:
    """템플릿에 검색어를 넣어 안전한 `https` 주소만 돌려준다."""
    if not template or "{query}" not in template:
        return None
    try:
        url = template.replace("{query}", quote_plus(query))
    except (TypeError, ValueError):
        return None
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        return None
    return url


def provider_for(place: dict[str, Any]) -> str | None:
    """장소에 어울리며 설정된 제휴 파트너. 해당 없으면 `None`(링크를 만들지 않는다)."""
    category = (place.get("category") or "").strip()
    if category in FOOD_CATEGORIES:
        candidates = (CATCHTABLE, NAVER_BOOKING)
    else:
        haystack = " ".join(
            str(value)
            for value in (place.get("name"), place.get("summary"), " ".join(place.get("tags") or []))
            if value
        )
        if not any(keyword in haystack for keyword in LODGING_KEYWORDS):
            return None
        candidates = (YEOGI, YANOLJA)
    return next((provider for provider in candidates if _provider_url(provider)), None)


def place_affiliate(place: dict[str, Any]) -> dict[str, Any] | None:
    """장소 상세용 제휴 링크. 비활성이거나 설정된 파트너가 없으면 `None`."""
    if not enabled():
        return None
    provider = provider_for(place)
    if provider is None:
        return None
    query = (place.get("name") or "").strip()
    if not query:
        return None
    url = _search_url(_provider_url(provider), query)
    if url is None:
        return None
    return {
        "enabled": True,
        "provider": provider,
        "provider_label": PROVIDERS[provider]["provider_label"],
        "label": BUTTON_LABEL,
        "url": url,
        "disclosure": DISCLOSURE,
    }


def status() -> dict[str, Any]:
    """설정 상태(메타 응답용). 실제 주소 원문은 노출하지 않고 설정 여부만 알린다."""
    return {
        "enabled": enabled(),
        "disclosure": DISCLOSURE,
        "providers": [
            {
                "provider": key,
                "provider_label": spec["provider_label"],
                "env": spec["env"],
                "configured": bool(_provider_url(key)),
                "sample": spec["sample"],
            }
            for key, spec in PROVIDERS.items()
        ],
    }
