"""영업시간·휴무 안내 — 저장한 가게의 주간 영업시간을 Google Places에서 확인한다.

사진(`venue_photos`)과 **같은 판단**으로 주소·상호가 일치하는 지점 하나만 고른다.
다른 지점의 영업시간을 붙이면 "오늘 영업 중"이 틀릴 수 있으므로, 모호하면 아무것도
보내지 않는다(앱은 정보가 없으면 배지를 그리지 않는다).

- `regularOpeningHours`: 요일별 정규 영업시간(periods). 앱이 현재 시각(제공처 UTC 오프셋
  기준)과 비교해 "영업 중 / 오늘 휴무 / 11:00 영업 시작"을 스스로 계산한다.
- `currentOpeningHours`: 공휴일 등 오늘의 특별 영업시간(있을 때만).
- `businessStatus`: `OPERATIONAL | CLOSED_TEMPORARILY | CLOSED_PERMANENTLY`.
- `utcOffsetMinutes`: 현지 시각 계산용(한국은 540).

같은 장소를 상세 화면에서 여러 번 열어도 Google 호출을 반복하지 않도록 프로세스 안
캐시(6시간)를 둔다. 키·상호·주소는 로그에 남기지 않는다.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from . import venue_photos

CACHE_TTL_SECONDS = 6 * 60 * 60
CACHE_MAX_ENTRIES = 500
_FIELDS = (
    "places.id,places.displayName,places.formattedAddress,places.businessStatus,"
    "places.regularOpeningHours,places.currentOpeningHours,places.utcOffsetMinutes"
)
_BUSINESS_STATUSES = {"OPERATIONAL", "CLOSED_TEMPORARILY", "CLOSED_PERMANENTLY"}
_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}
_LOG = logging.getLogger("uvicorn.error.venue_hours")


def lookup_key() -> str:
    """영업시간 조회에 쓸 서버 키. 사진 조회와 같은 조건(오프라인 모드·키 없음이면 빈 값)."""
    return venue_photos.lookup_key()


def _minute(value: Any, *, allow_end_of_day: bool = False) -> tuple[int, int] | None:
    """Google의 `{day, hour, minute}` → 요일과 자정 기준 분."""
    if not isinstance(value, dict):
        return None
    day, hour, minute = value.get("day"), value.get("hour"), value.get("minute", 0)
    if type(day) is not int or not 0 <= day <= 6:
        return None
    if type(hour) is not int or not 0 <= hour <= 24:
        return None
    if type(minute) is not int or not 0 <= minute <= 59:
        return None
    if hour == 24:
        if not allow_end_of_day or minute:
            return None
        return day, 24 * 60
    return day, hour * 60 + minute


def _periods(raw: Any) -> list[dict[str, Any]] | None:
    """`regularOpeningHours.periods` → 앱이 바로 계산할 수 있는 숫자 목록."""
    periods = raw.get("periods") if isinstance(raw, dict) else None
    if not isinstance(periods, list):
        return None
    result: list[dict[str, Any]] = []
    for period in periods:
        if not isinstance(period, dict):
            continue
        opening = _minute(period.get("open"))
        closing = _minute(period.get("close"), allow_end_of_day=True)
        if opening is None:
            continue
        item: dict[str, Any] = {
            "open_day": opening[0], "open_minute": opening[1],
            "close_day": closing[0] if closing else None, "close_minute": closing[1] if closing else None,
        }
        result.append(item)
    return result or None


def _weekday_descriptions(raw: Any) -> list[str] | None:
    descriptions = raw.get("weekdayDescriptions") if isinstance(raw, dict) else None
    if not isinstance(descriptions, list):
        return None
    cleaned = [text.strip() for text in descriptions if isinstance(text, str) and text.strip()]
    return cleaned or None


def _open_now(raw: Any) -> bool | None:
    value = raw.get("openNow") if isinstance(raw, dict) else None
    return value if isinstance(value, bool) else None


def _normalize(candidate: dict[str, Any]) -> dict[str, Any]:
    status = candidate.get("businessStatus")
    regular = candidate.get("regularOpeningHours")
    current = candidate.get("currentOpeningHours")
    offset = candidate.get("utcOffsetMinutes")
    return {
        "source": "google_places",
        "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "business_status": status if status in _BUSINESS_STATUSES else None,
        # Google이 조회 시점에 판단한 값. 앱은 periods로 직접 계산하고, 이 값은 보조로 쓴다.
        "open_now": _open_now(current),
        "utc_offset_minutes": offset if type(offset) is int and -12 * 60 <= offset <= 14 * 60 else 540,
        "periods": _periods(regular),
        "current_periods": _periods(current),
        "weekday_descriptions": _weekday_descriptions(regular),
    }


def _cache_key(place: dict[str, Any]) -> str:
    return "|".join(
        str(part or "") for part in (
            place.get("name"), place.get("address"), place.get("lat"), place.get("lng"),
        )
    ).casefold()


def is_cached(place: dict[str, Any]) -> bool:
    """이 장소의 영업시간이 아직 유효한 캐시에 있는지(레이트리밋에서 네트워크 호출만 세려고)."""
    cached = _CACHE.get(_cache_key(place))
    return bool(cached and time.monotonic() - cached[0] < CACHE_TTL_SECONDS)


def cached(place: dict[str, Any]) -> dict[str, Any] | None:
    """제공처를 부르지 않고 **이미 받아 둔** 영업시간만 준다(지도 선반입·목록 묶음용).

    값이 없는 가게는 `None` — 선반입이 Google 한도를 써 버리지 않게 한다.
    """
    cached = _CACHE.get(_cache_key(place))
    if cached and time.monotonic() - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]
    return None


def lookup_hours(place: dict[str, Any], key: str) -> dict[str, Any] | None:
    """저장한 장소 → 영업시간. 확실한 한 지점이 아니면 `None`(앱은 배지를 숨긴다)."""
    name = (place.get("name") or "").strip()
    address = (place.get("address") or "").strip()
    if not name or not address or place.get("is_sample"):
        return None
    cache_key = _cache_key(place)
    cached = _CACHE.get(cache_key)
    if cached and time.monotonic() - cached[0] < CACHE_TTL_SECONDS:
        return cached[1]

    lat, lng = place.get("lat"), place.get("lng")
    coordinates = (
        (lat, lng)
        if place.get("coord_accuracy") == "exact" and lat is not None and lng is not None
        else None
    )
    reason, candidate, status_code = venue_photos._match_candidates(
        name, address, key, coordinates=coordinates, fields=_FIELDS,
    )
    hours = _normalize(candidate) if candidate is not None else None
    if hours is None:
        # 상호·주소가 어긋나거나 제공처가 답하지 못한 경우. 운영 로그에 결과만 남긴다.
        _LOG.info("venue_hours_lookup reason=%s http=%s", reason, status_code or "-")
    if len(_CACHE) >= CACHE_MAX_ENTRIES:
        _CACHE.clear()
    _CACHE[cache_key] = (time.monotonic(), hours)
    return hours


def clear_cache() -> None:
    """테스트·운영 점검용."""
    _CACHE.clear()
