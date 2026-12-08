"""구글 Places 호출 예산 — 하루 상한(검색·사진 다운로드 분리)과 일시 오류 쿨다운.

매장 사진 기능이 생기면서 구글 Places 호출이 사용자 수만큼 늘었다. 사진이 없어도 앱은
그대로 동작해야 하므로, 여기서는 **부를 수 있는지**만 판단하고 부르지 못하면 호출부가
조용히 `None`으로 넘어간다(지도 조회·장소 저장은 사진과 무관하게 성공한다).

- **분리 집계**: 장소 검색(Text Search)·장소 상세(Details)·사진 다운로드(Photo Media)를
  서로 다른 버킷으로 센다. 구글 과금 SKU도 다르고, 사진이 많이 보이는 날 검색까지 막히면
  안 되기 때문이다. 상한은 `PINMAP_PLACES_{SEARCH,DETAILS,MEDIA}_DAILY_CAP`으로 바꾼다
  (기본 300, `0`이면 그 버킷 호출을 아예 하지 않는다).
- **하루 단위**: UTC 자정에 센다. 카운터는 프로세스 메모리에 있으므로 재기동하면 다시
  채워진다(여러 인스턴스면 인스턴스마다 따로 센다 — 마지막 안전장치로는 넉넉히 잡는다).
- **쿨다운**: 429·5xx·타임아웃·연결 실패가 나면 버킷을 `PINMAP_PLACES_COOLDOWN_SECONDS`
  (기본 60초) 동안 닫는다. 실패가 이어지면 2배씩 늘려 `PINMAP_PLACES_COOLDOWN_MAX_SECONDS`
  (기본 900초)까지 간다. 성공하면 바로 푼다. 사용자가 새로고침할 때마다 같은 오류를
  다시 부르지 않게 하는 장치다.
- 쿨다운은 날이 바뀌어도 유지한다(장애 중에 자정을 넘겼다고 다시 두드리지 않게).
"""

from __future__ import annotations

import os
import threading
import time

BUCKET_SEARCH = "search"
BUCKET_DETAILS = "details"
BUCKET_MEDIA = "media"
BUCKETS = (BUCKET_SEARCH, BUCKET_DETAILS, BUCKET_MEDIA)

DEFAULT_DAILY_CAPS = {BUCKET_SEARCH: 300, BUCKET_DETAILS: 300, BUCKET_MEDIA: 300}
DAILY_CAP_ENV = {
    BUCKET_SEARCH: "PINMAP_PLACES_SEARCH_DAILY_CAP",
    BUCKET_DETAILS: "PINMAP_PLACES_DETAILS_DAILY_CAP",
    BUCKET_MEDIA: "PINMAP_PLACES_MEDIA_DAILY_CAP",
}
DEFAULT_COOLDOWN_SECONDS = 60.0
DEFAULT_COOLDOWN_MAX_SECONDS = 900.0

# 테스트가 시계를 바꿔 끼울 수 있게 모듈 안에서만 참조한다(전역 time 을 건드리지 않는다).
_WALL_CLOCK = time.time
_MONO_CLOCK = time.monotonic

_lock = threading.Lock()
_day = ""
_counts: dict[str, int] = {}
_failures: dict[str, int] = {}
_blocked_until: dict[str, float] = {}


def _cap(bucket: str) -> int:
    default = DEFAULT_DAILY_CAPS.get(bucket, 0)
    raw = (os.environ.get(DAILY_CAP_ENV.get(bucket, ""), "") or "").strip()
    if not raw:
        return default
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def _cooldown_seconds() -> float:
    try:
        return max(0.0, float(os.environ.get("PINMAP_PLACES_COOLDOWN_SECONDS", DEFAULT_COOLDOWN_SECONDS)))
    except ValueError:
        return DEFAULT_COOLDOWN_SECONDS


def _cooldown_max_seconds() -> float:
    try:
        return max(0.0, float(os.environ.get("PINMAP_PLACES_COOLDOWN_MAX_SECONDS", DEFAULT_COOLDOWN_MAX_SECONDS)))
    except ValueError:
        return DEFAULT_COOLDOWN_MAX_SECONDS


def _today(now: float) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(now))


def _roll_day(now: float) -> None:
    """UTC 날짜가 바뀌면 호출 수만 0으로 되돌린다(쿨다운·실패 횟수는 유지)."""
    global _day
    today = _today(now)
    if today != _day:
        _day = today
        _counts.clear()


def block_reason(bucket: str) -> str | None:
    """지금 호출하면 안 되는 이유(`daily_cap` | `cooldown`). 부를 수 있으면 `None`."""
    with _lock:
        _roll_day(_WALL_CLOCK())
        limit = _cap(bucket)
        # 상한이 0 이하면 그 버킷은 닫혀 있다(오타로 무제한이 되지 않게).
        if limit <= 0 or _counts.get(bucket, 0) >= limit:
            return "daily_cap"
        if _MONO_CLOCK() < _blocked_until.get(bucket, 0.0):
            return "cooldown"
        return None


def consume(bucket: str) -> str | None:
    """호출 예산 1을 쓴다. 허용되면 `None`, 막혔으면 이유를 돌려준다.

    쿨다운·상한으로 막힌 호출은 세지 않는다(세어도 어차피 못 부른다).
    """
    with _lock:
        _roll_day(_WALL_CLOCK())
        limit = _cap(bucket)
        if limit <= 0 or _counts.get(bucket, 0) >= limit:
            return "daily_cap"
        if _MONO_CLOCK() < _blocked_until.get(bucket, 0.0):
            return "cooldown"
        _counts[bucket] = _counts.get(bucket, 0) + 1
        return None


def note_success(bucket: str) -> None:
    """호출이 정상 응답을 받았다 — 실패 횟수와 쿨다운을 푼다."""
    with _lock:
        _failures[bucket] = 0
        _blocked_until.pop(bucket, None)


def note_transient_error(bucket: str) -> None:
    """429·5xx·타임아웃·연결 실패 — 버킷을 잠시 닫는다(이어지면 더 길게)."""
    with _lock:
        failures = _failures.get(bucket, 0) + 1
        _failures[bucket] = failures
        base = _cooldown_seconds()
        if base <= 0:
            return
        seconds = min(base * (2 ** (failures - 1)), _cooldown_max_seconds())
        _blocked_until[bucket] = _MONO_CLOCK() + seconds


def cooldown_left(bucket: str) -> float:
    """남은 쿨다운(초). 0이면 열려 있다."""
    with _lock:
        return max(0.0, _blocked_until.get(bucket, 0.0) - _MONO_CLOCK())


def used(bucket: str) -> int:
    """오늘 이 버킷으로 센 호출 수."""
    with _lock:
        _roll_day(_WALL_CLOCK())
        return _counts.get(bucket, 0)


def snapshot() -> dict[str, dict[str, float | int]]:
    """운영 점검용 현황(키·장소 정보 없음)."""
    with _lock:
        _roll_day(_WALL_CLOCK())
        return {
            bucket: {
                "used": _counts.get(bucket, 0),
                "cap": _cap(bucket),
                "cooldown_left": round(max(0.0, _blocked_until.get(bucket, 0.0) - _MONO_CLOCK()), 1),
            }
            for bucket in BUCKETS
        }


def reset() -> None:
    """테스트·재기동 시 카운터·쿨다운을 모두 비운다."""
    global _day
    with _lock:
        _day = ""
        _counts.clear()
        _failures.clear()
        _blocked_until.clear()
