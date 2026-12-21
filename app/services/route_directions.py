"""동선 실제 길찾기 — 카카오 도보·대중교통·자동차 API를 묶어 구간별 경로를 만든다.

동선 화면은 원래 직선 거리와 평균 속도로만 시간을 어림했다. 이제 사용자가 고른 이동 수단에 따라
카카오의 실제 길찾기를 불러와 **실제 거리·시간·단계 안내·지도에 그릴 경로선**을 돌려준다.

- 도보: `GET https://dapi.kakao.com/v2/routing/walk`
- 대중교통(지하철·버스): `GET https://dapi.kakao.com/v2/routing/publictraffic`
- 자동차: `GET https://apis-navi.kakaomobility.com/v1/directions`

운영 규칙
- API 키는 서버 환경변수 `KAKAO_REST_API_KEY` 하나만 쓴다(코드에 하드코딩하지 않는다).
  없으면 `DirectionsUnavailable`을 올리고 엔드포인트가 503으로 풀어 준다(화면은 직선 거리로 폴백).
- 호출은 `app.http_retry.get_with_retry`로 보낸다(전송 오류·5xx만 짧게 재시도, 4xx는 다시 보내지 않음).
- 무료 일일 쿼터를 아끼려고 `(mode, 소수점 5자리 좌표)` 기준 인메모리 TTL 캐시(기본 10분)를 둔다.
  소수점 5자리 ≈ 1.1m라 GPS가 1m 안팎 흔들려도 재조회하지 않고, 캐시로 답할 때도 `path` 첫·끝점은
  요청의 원래 좌표로 다시 맞춘다. 2m 이상 떨어진 다른 지점은 버킷이 달라 따로 조회한다(직전 경로
  끝점이 남지 않는다).
- 카카오 호출량을 막으려고 계정(owner_id)·IP별 분당 한도(20회)와 수단별 전체 일일 예산
  (도보 800·대중교통 800·자동차 5,000회, KST 자정 초기화)을 둔다. 캐시에 답한 구간은 세지 않고
  캐시에 없는 구간의 실제 호출 시도(재시도 포함)만 센다. 한도에 닿은 구간은
  `rate_limited`/`daily_budget_exceeded`로 실패 처리한다.
- 일일 예산은 프로세스 메모리가 아니라 DB(`route_directions_daily_quota`, `app/db.py`)의
  (날짜 KST, 수단) 행에 원자적으로 차감·집계한다. 서버가 재시작되거나 프로세스가 여러 개여도
  합산이 유지되고, 동시 다발 요청에서도 `used + 1 <= 한도` 조건을 한 UPDATE에서 확인하므로
  한도를 넘지 않는다.
- 한 구간이 실패해도 나머지 구간은 그대로 돌려준다(`status: "partial"`, `failed_legs`에 사유).
  모든 구간이 한도로 실패하면 `status: "limited"`, `legs: []`로 돌려줘 화면이 직선 거리 추정을
  유지한다. 한도가 아닌 실패로 모든 구간이 실패하면 `DirectionsFailed`를 올린다.
- 응답의 경로 좌표는 카카오 원본 `[경도, 위도]`를 앱·기존 동선과 같은 `[[위도, 경도], …]`로 바꾼다.
"""

from __future__ import annotations

import copy
import math
import os
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .. import db
from ..http_retry import get_with_retry
from .geo import distance_label

WALK_URL = "https://dapi.kakao.com/v2/routing/walk"
TRANSIT_URL = "https://dapi.kakao.com/v2/routing/publictraffic"
CAR_URL = "https://apis-navi.kakaomobility.com/v1/directions"

MODE_LABELS: dict[str, str] = {"walk": "도보", "transit": "대중교통", "car": "차"}
MODES: tuple[str, ...] = ("walk", "transit", "car")

TIMEOUT_SECONDS = 5.0
CACHE_TTL_SECONDS = 10 * 60
CACHE_MAX_ENTRIES = 512
MAX_PATH_POINTS = 240
CACHE_COORD_DECIMALS = 5  # 소수점 5자리 ≈ 1.1m — GPS 1m 안팎 흔들림은 같은 캐시로 답한다.

# 카카오 호출량 제한(2026-12-21 판정 반영). 실제 호출 시도(재시도 포함)만 센다.
# - 분당 한도: 계정(owner_id)별·IP별 각각 센다(보수적으로 20회).
# - 일일 예산: 수단별 전체 합산. 무료 일일 쿼터(도보 1,000·대중교통 1,000·자동차 10,000)보다 보수적이다.
# - 일일 예산은 KST 자정에 새로 시작하며, DB `route_directions_daily_quota`에 날짜·수단별로
#   원자적으로 차감해 서버 재시작·다중 프로세스·동시 요청에서도 합산이 유지된다.
ROUTE_CALL_LIMIT_PER_MINUTE = 20
ROUTE_RATE_WINDOW_SECONDS = 60.0
ROUTE_DAILY_BUDGET: dict[str, int] = {"walk": 800, "transit": 800, "car": 5000}
RATE_LIMITED_REASON = "rate_limited"
DAILY_BUDGET_REASON = "daily_budget_exceeded"
LIMIT_FAILURE_REASONS: frozenset[str] = frozenset({RATE_LIMITED_REASON, DAILY_BUDGET_REASON})
KST = timezone(timedelta(hours=9))

TRANSIT_TYPE_LABELS: dict[str, str] = {
    "BUS": "버스",
    "SUBWAY": "지하철",
    "BUS_AND_SUBWAY": "버스+지하철",
    "TRAIN": "기차",
    "EXPRESSBUS": "고속버스",
    "FERRY": "배",
    "AIRPLANE": "항공",
}

TRANSIT_STEP_TYPES: dict[str, str] = {
    "WALKING": "walk",
    "BUS": "bus",
    "SUBWAY": "subway",
    "TRAIN": "train",
    "EXPRESSBUS": "express_bus",
    "FERRY": "ferry",
    "AIRPLANE": "airplane",
}

# 카카오모빌리티 길찾기 안내(guides[].type) → 화면 아이콘용 짧은 이름.
CAR_GUIDE_TYPES: dict[int, str] = {
    100: "start",
    101: "end",
    1: "left",
    2: "right",
    3: "straight",
    4: "u_turn",
    10: "highway_in",
    11: "highway_out",
    15: "underpass_in",
    16: "underpass_out",
    17: "overpass_in",
    18: "overpass_out",
    19: "tollgate",
}

_CLOCK: Callable[[], float] = time.monotonic
_WALL_CLOCK: Callable[[], datetime] = lambda: datetime.now(KST)  # noqa: E731 — 테스트가 날짜를 바꿔 끼운다.
_CACHE: dict[tuple[str, float, float, float, float], tuple[float, dict[str, Any]]] = {}
_CACHE_LOCK = threading.Lock()
# 분당 한도 버킷(계정·IP)별 실제 호출 시도 시각(monotonic). 일일 예산은 DB가 센다.
_MINUTE_CALLS: dict[str, list[float]] = {}
_RATE_LOCK = threading.Lock()
# 이 프로세스가 예산 표를 보장해 둔 DB(환경) 표식. 재시작·테스트 초기화 시 다시 확인한다.
_QUOTA_TABLE_READY_FOR: str | None = None


class DirectionsUnavailable(Exception):
    """`KAKAO_REST_API_KEY`가 없어 실제 길찾기를 부를 수 없다."""


class DirectionsFailed(Exception):
    """모든 구간의 실제 길찾기를 불러오지 못했다."""

    def __init__(self, reasons: list[str]) -> None:
        super().__init__(", ".join(reasons) or "directions_failed")
        self.reasons = reasons


class DirectionsRequestError(Exception):
    """구간 하나를 불러오지 못한 이유(짧은 코드)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class _CallBudgetExceeded(Exception):
    """분당 한도·일일 예산에 닿아 이번 호출 시도를 보내지 않았다."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def kakao_rest_api_key() -> str:
    """서버 환경변수의 카카오 REST API 키. 비어 있으면 빈 문자열."""
    return os.environ.get("KAKAO_REST_API_KEY", "").strip()


def clear_cache() -> None:
    """테스트·수동 점검용 캐시 비우기."""
    with _CACHE_LOCK:
        _CACHE.clear()


def reset_rate_limits() -> None:
    """테스트·수동 점검용 프로세스 메모리 한도 카운터(분당) 비우기.

    일일 예산은 DB(`route_directions_daily_quota`)에 남으므로 여기서 지우지 않는다.
    서버 재시작을 모의할 때 이 함수를 불러도 DB 합산은 그대로 유지된다.
    """
    global _QUOTA_TABLE_READY_FOR
    with _RATE_LOCK:
        _MINUTE_CALLS.clear()
        _QUOTA_TABLE_READY_FOR = None


def _cache_key(mode: str, start: dict[str, Any], end: dict[str, Any]) -> tuple[str, float, float, float, float]:
    """캐시 구분 키 — 이동 수단과 출발·도착 좌표(소수점 5자리 ≈ 1.1m).

    - GPS 1m 안팎의 미세한 흔들림은 같은 버킷이라 재조회하지 않는다.
    - 2m 이상 떨어진 다른 지점은 버킷이 달라 따로 조회한다(직전 경로 끝점이 남지 않는다).
    """
    return (
        mode,
        round(float(start["lat"]), CACHE_COORD_DECIMALS),
        round(float(start["lng"]), CACHE_COORD_DECIMALS),
        round(float(end["lat"]), CACHE_COORD_DECIMALS),
        round(float(end["lng"]), CACHE_COORD_DECIMALS),
    )


def _anchor_endpoints(leg: dict[str, Any], start: dict[str, Any], end: dict[str, Any]) -> dict[str, Any]:
    """캐시로 답한 경로의 첫·끝점을 이번 요청의 원래 좌표로 맞춘다(≈1m 보정)."""
    path = leg.get("path")
    if isinstance(path, list) and len(path) >= 2:
        path[0] = [float(start["lat"]), float(start["lng"])]
        path[-1] = [float(end["lat"]), float(end["lng"])]
    return leg


def _today_kst() -> str:
    now = _WALL_CLOCK()
    if now.tzinfo is None:
        now = now.replace(tzinfo=KST)
    return now.astimezone(KST).date().isoformat()


def _minute_bucket_keys(owner_id: str | None, client_ip: str | None) -> list[str]:
    """분당 한도를 셀 버킷 — 계정이 있으면 계정별, 그리고 항상 IP별로 센다."""
    keys: list[str] = []
    if owner_id:
        keys.append(f"owner:{owner_id}")
    keys.append(f"ip:{client_ip or 'unknown'}")
    return keys


def _quota_target() -> str:
    """지금 꺼진 DB 환경 표식(재시작·다른 DB 경로 모의를 구분한다)."""
    return db.database_url() or str(db.db_path())


def _claim_daily_budget(today: str, mode: str, limit: int) -> bool:
    """DB에서 오늘·수단 일일 예산 1회를 원자적으로 차감한다(한도를 넘으면 False)."""
    global _QUOTA_TABLE_READY_FOR
    target = _quota_target()
    if _QUOTA_TABLE_READY_FOR != target:
        db.ensure_route_directions_quota_table()
        _QUOTA_TABLE_READY_FOR = target
    return db.claim_route_directions_daily_quota(today, mode, limit, 1)


def _consume_call_budget(mode: str, *, owner_id: str | None, client_ip: str | None) -> None:
    """카카오 실제 호출 시도 1회(재시도 포함)를 한도에 센다. 한도를 넘으면 `_CallBudgetExceeded`.

    - 캐시로 답한 구간은 이 함수를 부르지 않는다.
    - 일일 예산은 수단별 전체 합산이고 KST 자정이 지나면 새로 시작한다. 같은 프로세스
      안에서는 `_RATE_LOCK`으로, 프로세스 밖에서는 DB의 조건부 UPDATE 한 문장으로
      원자적으로 차감한다(`INSERT ... ON CONFLICT DO NOTHING` 뒤 `used + 1 <= 한도`).
      그래서 서버 재시작·다중 프로세스·동시 요청에서도 한도를 넘지 않는다.
    - 분당 한도는 계정(owner_id)별·IP별 슬라이딩 60초 창이다.
    """
    now = _CLOCK()
    today = _today_kst()
    daily_limit = int(ROUTE_DAILY_BUDGET.get(mode, 0))
    minute_limit = int(ROUTE_CALL_LIMIT_PER_MINUTE)
    buckets = _minute_bucket_keys(owner_id, client_ip)
    with _RATE_LOCK:
        if minute_limit > 0:
            for bucket in buckets:
                events = [stamp for stamp in _MINUTE_CALLS.get(bucket, []) if now - stamp < ROUTE_RATE_WINDOW_SECONDS]
                _MINUTE_CALLS[bucket] = events
                if len(events) >= minute_limit:
                    raise _CallBudgetExceeded(RATE_LIMITED_REASON)
        if daily_limit > 0 and not _claim_daily_budget(today, mode, daily_limit):
            raise _CallBudgetExceeded(DAILY_BUDGET_REASON)
        if minute_limit > 0:
            for bucket in buckets:
                _MINUTE_CALLS.setdefault(bucket, []).append(now)


def _cache_get(key: tuple[str, float, float, float, float]) -> dict[str, Any] | None:
    now = _CLOCK()
    with _CACHE_LOCK:
        entry = _CACHE.get(key)
        if entry is None:
            return None
        saved_at, leg = entry
        if now - saved_at >= CACHE_TTL_SECONDS:
            _CACHE.pop(key, None)
            return None
        return copy.deepcopy(leg)


def _cache_put(key: tuple[str, float, float, float, float], leg: dict[str, Any]) -> None:
    now = _CLOCK()
    with _CACHE_LOCK:
        # 만료된 항목을 먼저 털고, 그래도 넘치면 가장 오래된 것부터 버린다.
        for stale in [item for item, (saved_at, _) in _CACHE.items() if now - saved_at >= CACHE_TTL_SECONDS]:
            _CACHE.pop(stale, None)
        if len(_CACHE) >= CACHE_MAX_ENTRIES and key not in _CACHE:
            oldest = next(iter(_CACHE))
            _CACHE.pop(oldest, None)
        _CACHE[key] = (now, copy.deepcopy(leg))


def _to_int(value: Any) -> int:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(number):
        return 0
    return max(0, int(round(number)))


def _minutes(seconds: int) -> int:
    if seconds <= 0:
        return 0
    return max(1, int(round(seconds / 60.0)))


def _coord(value: Any, *, lat: bool) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    limit = 90.0 if lat else 180.0
    if not (-limit <= number <= limit):
        return None
    return number


def _lnglat_points_to_latlng(points: Any) -> list[list[float]]:
    """카카오 `[[경도, 위도], …]` → `[[위도, 경도], …]`."""
    if not isinstance(points, list):
        return []
    out: list[list[float]] = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            continue
        lng = _coord(point[0], lat=False)
        lat = _coord(point[1], lat=True)
        if lat is None or lng is None:
            continue
        out.append([lat, lng])
    return out


def _vertexes_to_latlng(vertexes: Any) -> list[list[float]]:
    """자동차 길찾기 `road.vertexes`(`[경도, 위도, 경도, 위도, …]`) → `[[위도, 경도], …]`."""
    if not isinstance(vertexes, list):
        return []
    out: list[list[float]] = []
    for index in range(0, len(vertexes) - 1, 2):
        lng = _coord(vertexes[index], lat=False)
        lat = _coord(vertexes[index + 1], lat=True)
        if lat is None or lng is None:
            continue
        out.append([lat, lng])
    return out


def _simplify_path(points: list[list[float]], max_points: int = MAX_PATH_POINTS) -> list[list[float]]:
    """점이 너무 많으면 처음·끝을 남기고 고르게 솎아 낸다(지도 선 굵기에 영향 없는 수준)."""
    if len(points) <= max_points or max_points < 2:
        return points
    span = len(points) - 1
    last = max_points - 1
    picked: list[int] = []
    for index in range(max_points):
        point_index = int(round(index * span / last))
        if not picked or picked[-1] != point_index:
            picked.append(point_index)
    return [points[index] for index in picked]


def _join_paths(
    parts: list[list[list[float]]], start: dict[str, Any], end: dict[str, Any]
) -> list[list[float]]:
    """단계별 경로를 이어 붙이고, 번호 핀과 선이 떨어지지 않게 시작·끝 좌표를 맞춘다."""
    merged: list[list[float]] = []
    for part in parts:
        for point in part:
            if merged and abs(merged[-1][0] - point[0]) < 1e-7 and abs(merged[-1][1] - point[1]) < 1e-7:
                continue
            merged.append([point[0], point[1]])
    start_point = [float(start["lat"]), float(start["lng"])]
    end_point = [float(end["lat"]), float(end["lng"])]
    if not merged:
        return [start_point, end_point]
    if abs(merged[0][0] - start_point[0]) > 1e-7 or abs(merged[0][1] - start_point[1]) > 1e-7:
        merged.insert(0, start_point)
    if abs(merged[-1][0] - end_point[0]) > 1e-7 or abs(merged[-1][1] - end_point[1]) > 1e-7:
        merged.append(end_point)
    return _simplify_path(merged)


def _call_json(
    url: str,
    params: dict[str, Any],
    key: str,
    *,
    mode: str,
    owner_id: str | None,
    client_ip: str | None,
) -> dict[str, Any]:
    """카카오 API 한 번 호출 → JSON 사전. 실패는 짧은 사유 코드로 바꾼다.

    실제 전송 시도(첫 시도·재시도 포함)마다 `_consume_call_budget`으로 한도에 센다.
    한도를 넘으면 요청을 보내지 않고 `rate_limited`/`daily_budget_exceeded`로 실패 처리한다.
    """

    def _count_attempt() -> None:
        _consume_call_budget(mode, owner_id=owner_id, client_ip=client_ip)

    try:
        response = get_with_retry(
            url,
            params=params,
            headers={"Authorization": f"KakaoAK {key}"},
            timeout=TIMEOUT_SECONDS,
            on_attempt=_count_attempt,
        )
    except _CallBudgetExceeded as exc:
        raise DirectionsRequestError(exc.reason) from exc
    except httpx.HTTPError as exc:
        raise DirectionsRequestError("network") from exc
    except Exception as exc:  # 대역·예상 밖 오류도 구간 실패로 격리한다(전체 500 방지).
        raise DirectionsRequestError("network") from exc
    status = getattr(response, "status_code", 0)
    if status != 200:
        raise DirectionsRequestError(f"http_{status}")
    try:
        data = response.json()
    except Exception as exc:
        raise DirectionsRequestError("invalid_json") from exc
    if not isinstance(data, dict):
        raise DirectionsRequestError("bad_payload")
    return data


def _step(
    *,
    guidance: Any,
    step_type: str,
    distance: Any,
    seconds: Any,
    stops: list[str] | None = None,
    vehicles: list[dict[str, str | None]] | None = None,
) -> dict[str, Any]:
    item: dict[str, Any] = {
        "guidance": str(guidance or "").strip() or "이동",
        "type": step_type,
        "distance_m": _to_int(distance),
        "duration_sec": _to_int(seconds),
    }
    if stops:
        item["stops"] = stops
    if vehicles:
        item["vehicles"] = vehicles
    return item


def _parse_walk(payload: dict[str, Any], start: dict[str, Any], end: dict[str, Any]) -> dict[str, Any]:
    if str(payload.get("status") or "").upper() != "OK":
        raise DirectionsRequestError("no_route")
    route = payload.get("route")
    if not isinstance(route, dict):
        raise DirectionsRequestError("bad_payload")
    legs = route.get("legs")
    if not isinstance(legs, list) or not legs or not isinstance(legs[0], dict):
        raise DirectionsRequestError("no_route")
    leg = legs[0]
    leg_props = leg.get("properties") if isinstance(leg.get("properties"), dict) else {}
    route_props = route.get("properties") if isinstance(route.get("properties"), dict) else {}
    distance = _to_int(route_props.get("totalDistance", leg_props.get("distance")))
    duration = _to_int(route_props.get("totalTime", leg_props.get("time")))
    if distance <= 0 and duration <= 0:
        raise DirectionsRequestError("no_route")
    steps: list[dict[str, Any]] = []
    parts: list[list[list[float]]] = []
    for raw in leg.get("steps") or []:
        if not isinstance(raw, dict):
            continue
        props = raw.get("properties") if isinstance(raw.get("properties"), dict) else {}
        path = raw.get("path") if isinstance(raw.get("path"), dict) else {}
        parts.append(_lnglat_points_to_latlng(path.get("points")))
        steps.append(
            _step(
                guidance=props.get("guidance") or "걸어서 이동",
                step_type="walk",
                distance=props.get("distance"),
                seconds=props.get("time"),
            )
        )
    return {
        "distance_m": distance,
        "duration_sec": duration,
        "summary": f"도보 {_minutes(duration)}분 · {distance_label(distance)}",
        "steps": steps,
        "path": _join_paths(parts, start, end),
        "source": "kakao",
    }


def _parse_transit(payload: dict[str, Any], start: dict[str, Any], end: dict[str, Any]) -> dict[str, Any]:
    if str(payload.get("status") or "").upper() != "OK":
        raise DirectionsRequestError("no_route")
    routes = payload.get("routes")
    if not isinstance(routes, list) or not routes or not isinstance(routes[0], dict):
        raise DirectionsRequestError("no_route")
    route = routes[0]
    props = route.get("properties") if isinstance(route.get("properties"), dict) else {}
    distance = _to_int(props.get("totalDistance"))
    duration = _to_int(props.get("totalTime"))
    if distance <= 0 and duration <= 0:
        raise DirectionsRequestError("no_route")
    transfers = _to_int(props.get("transfers"))
    fare_box = props.get("fare") if isinstance(props.get("fare"), dict) else {}
    fare = _to_int(fare_box.get("value"))
    raw_type = str(props.get("type") or "").upper()
    type_label = TRANSIT_TYPE_LABELS.get(raw_type, "대중교통")
    steps: list[dict[str, Any]] = []
    parts: list[list[list[float]]] = []
    for raw in route.get("steps") or []:
        if not isinstance(raw, dict):
            continue
        step_props = raw.get("properties") if isinstance(raw.get("properties"), dict) else {}
        path = raw.get("path") if isinstance(raw.get("path"), dict) else {}
        parts.append(_lnglat_points_to_latlng(path.get("points")))
        raw_step_type = str(step_props.get("type") or "").upper()
        step_type = TRANSIT_STEP_TYPES.get(raw_step_type, raw_step_type.lower() or "transit")
        stop_names = [
            str(stop.get("name")).strip()
            for stop in (step_props.get("stops") or [])
            if isinstance(stop, dict) and str(stop.get("name") or "").strip()
        ]
        vehicles: list[dict[str, str | None]] = []
        for vehicle in step_props.get("vehicles") or []:
            if not isinstance(vehicle, dict):
                continue
            name = str(vehicle.get("name") or "").strip()
            if not name:
                continue
            kind = str(vehicle.get("type") or "").strip() or None
            vehicles.append({"name": name, "type": kind})
        steps.append(
            _step(
                guidance=step_props.get("guidance") or f"{type_label} 이동",
                step_type=step_type,
                distance=step_props.get("distance"),
                seconds=step_props.get("time"),
                stops=stop_names,
                vehicles=vehicles,
            )
        )
    transfer_text = "환승 없음" if transfers <= 0 else f"환승 {transfers}회"
    parts_summary = [type_label, f"{_minutes(duration)}분", transfer_text]
    if fare > 0:
        parts_summary.append(f"{fare:,}원")
    return {
        "distance_m": distance,
        "duration_sec": duration,
        "summary": " · ".join(parts_summary),
        "steps": steps,
        "path": _join_paths(parts, start, end),
        "source": "kakao",
    }


def _parse_car(payload: dict[str, Any], start: dict[str, Any], end: dict[str, Any]) -> dict[str, Any]:
    routes = payload.get("routes")
    if not isinstance(routes, list) or not routes or not isinstance(routes[0], dict):
        raise DirectionsRequestError("no_route")
    route = routes[0]
    result_code = route.get("result_code", 0)
    if result_code not in (0, "0", None):
        raise DirectionsRequestError(f"result_{result_code}")
    summary_box = route.get("summary") if isinstance(route.get("summary"), dict) else {}
    distance = _to_int(summary_box.get("distance"))
    duration = _to_int(summary_box.get("duration"))
    if distance <= 0 and duration <= 0:
        raise DirectionsRequestError("no_route")
    fare_box = summary_box.get("fare") if isinstance(summary_box.get("fare"), dict) else {}
    taxi = _to_int(fare_box.get("taxi"))
    toll = _to_int(fare_box.get("toll"))
    steps: list[dict[str, Any]] = []
    parts: list[list[list[float]]] = []
    for section in route.get("sections") or []:
        if not isinstance(section, dict):
            continue
        for guide in section.get("guides") or []:
            if not isinstance(guide, dict):
                continue
            try:
                guide_code = int(guide.get("type"))
            except (TypeError, ValueError):
                guide_code = -1
            steps.append(
                _step(
                    guidance=guide.get("guidance") or guide.get("name") or "길 안내",
                    step_type=CAR_GUIDE_TYPES.get(guide_code, "car"),
                    distance=guide.get("distance"),
                    seconds=guide.get("duration"),
                )
            )
        for road in section.get("roads") or []:
            if not isinstance(road, dict):
                continue
            parts.append(_vertexes_to_latlng(road.get("vertexes")))
    summary_parts = ["자동차", f"{_minutes(duration)}분", distance_label(distance)]
    if taxi > 0:
        summary_parts.append(f"택시 약 {taxi:,}원")
    if toll > 0:
        summary_parts.append(f"통행료 {toll:,}원")
    return {
        "distance_m": distance,
        "duration_sec": duration,
        "summary": " · ".join(summary_parts),
        "steps": steps,
        "path": _join_paths(parts, start, end),
        "source": "kakao",
    }


def _fetch_leg(
    mode: str,
    start: dict[str, Any],
    end: dict[str, Any],
    *,
    owner_id: str | None = None,
    client_ip: str | None = None,
) -> dict[str, Any]:
    """구간 하나를 카카오에 묻는다(캐시 히트면 호출하지 않고 한도에도 세지 않는다)."""
    key = kakao_rest_api_key()
    if not key:
        raise DirectionsUnavailable()
    cache_key = _cache_key(mode, start, end)
    cached = _cache_get(cache_key)
    if cached is not None:
        return _anchor_endpoints(cached, start, end)

    start_lat, start_lng = float(start["lat"]), float(start["lng"])
    end_lat, end_lng = float(end["lat"]), float(end["lng"])
    if mode == "walk":
        payload = _call_json(
            WALK_URL,
            {
                "start_x": f"{start_lng:.7f}",
                "start_y": f"{start_lat:.7f}",
                "end_x": f"{end_lng:.7f}",
                "end_y": f"{end_lat:.7f}",
            },
            key,
            mode=mode,
            owner_id=owner_id,
            client_ip=client_ip,
        )
        leg = _parse_walk(payload, start, end)
    elif mode == "transit":
        payload = _call_json(
            TRANSIT_URL,
            {
                "start_x": f"{start_lng:.7f}",
                "start_y": f"{start_lat:.7f}",
                "end_x": f"{end_lng:.7f}",
                "end_y": f"{end_lat:.7f}",
            },
            key,
            mode=mode,
            owner_id=owner_id,
            client_ip=client_ip,
        )
        leg = _parse_transit(payload, start, end)
    elif mode == "car":
        payload = _call_json(
            CAR_URL,
            {
                "origin": f"{start_lng:.7f},{start_lat:.7f}",
                "destination": f"{end_lng:.7f},{end_lat:.7f}",
                "priority": "RECOMMEND",
            },
            key,
            mode=mode,
            owner_id=owner_id,
            client_ip=client_ip,
        )
        leg = _parse_car(payload, start, end)
    else:
        raise ValueError(f"알 수 없는 이동 수단: {mode}")

    _cache_put(cache_key, leg)
    return leg


def _limit_warning(failed: list[dict[str, Any]]) -> str:
    """모든 구간이 한도로 실패했을 때의 안내(화면은 직선 거리 추정을 유지한다)."""
    reasons = {item.get("reason") for item in failed}
    if DAILY_BUDGET_REASON in reasons:
        return "오늘 실시간 길찾기 호출 한도에 닿아 지금은 직선 거리로 안내할게요."
    return "실시간 길찾기 요청이 잠시 많아 지금은 직선 거리로 안내할게요. 잠시 뒤 다시 불러와 주세요."


def _partial_warning(failed: list[dict[str, Any]]) -> str:
    """일부 구간만 실패했을 때의 안내."""
    reasons = {item.get("reason") for item in failed}
    if reasons & LIMIT_FAILURE_REASONS:
        if DAILY_BUDGET_REASON in reasons:
            return "일부 구간은 오늘 실시간 길찾기 호출 한도에 닿아 직선 거리로 안내할게요."
        return "일부 구간은 실시간 길찾기 요청이 잠시 많아 직선 거리로 안내할게요. 잠시 뒤 다시 불러와 주세요."
    return "일부 구간은 실시간 길찾기를 불러오지 못했어요. 그 구간은 직선 거리로 안내할게요."


def directions_for_stops(
    mode: str,
    stops: list[dict[str, Any]],
    *,
    owner_id: str | None = None,
    client_ip: str | None = None,
) -> dict[str, Any]:
    """`stops[i] → stops[i+1]` 구간별 실제 길찾기를 모아 하나의 응답으로 만든다.

    - `stops`는 `{name, lat, lng}` 2~6개(호출부에서 검증).
    - 키가 없으면 `DirectionsUnavailable`.
    - 일부만 실패하면 `status: "partial"` + `failed_legs`, 성공한 구간만 `legs`에 담는다.
    - 한도(계정·IP별 분당, 수단별 일일 예산)에 닿은 구간은 `rate_limited`/`daily_budget_exceeded`로
      실패 처리한다. 모든 구간이 한도로 실패하면 오류 대신 `status: "limited"`, `legs: []`를
      돌려줘 화면이 직선 거리 추정을 유지할 수 있게 한다.
    - 한도가 아닌 실패로 모든 구간이 실패하면 `DirectionsFailed`.
    """
    if mode not in MODE_LABELS:
        raise ValueError(f"알 수 없는 이동 수단: {mode}")
    if len(stops) < 2:
        raise ValueError("동선 길찾기는 장소가 두 곳 이상이어야 해요.")
    if not kakao_rest_api_key():
        raise DirectionsUnavailable()

    legs: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    reasons: list[str] = []
    for index in range(len(stops) - 1):
        start = stops[index]
        end = stops[index + 1]
        try:
            leg = _fetch_leg(mode, start, end, owner_id=owner_id, client_ip=client_ip)
        except DirectionsRequestError as exc:
            failed.append({"from_index": index, "to_index": index + 1, "reason": exc.reason})
            reasons.append(exc.reason)
            continue
        legs.append({**leg, "from_index": index, "to_index": index + 1})

    if not legs:
        if failed and all(item["reason"] in LIMIT_FAILURE_REASONS for item in failed):
            return {
                "mode": mode,
                "mode_label": MODE_LABELS[mode],
                "provider": "kakao",
                "status": "limited",
                "legs": [],
                "total": {"distance_m": 0, "duration_sec": 0, "leg_count": 0},
                "failed_legs": failed,
                "warning": _limit_warning(failed),
            }
        raise DirectionsFailed(reasons)

    total_distance = sum(int(leg["distance_m"]) for leg in legs)
    total_duration = sum(int(leg["duration_sec"]) for leg in legs)
    result: dict[str, Any] = {
        "mode": mode,
        "mode_label": MODE_LABELS[mode],
        "provider": "kakao",
        "status": "ok" if not failed else "partial",
        "legs": legs,
        "total": {
            "distance_m": total_distance,
            "duration_sec": total_duration,
            "leg_count": len(legs),
        },
        "warning": None if not failed else _partial_warning(failed),
    }
    if failed:
        result["failed_legs"] = failed
    return result
