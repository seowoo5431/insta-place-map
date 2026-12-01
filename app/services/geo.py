"""좌표 거리 계산 (issue #12: 저장 장소 근처 알림).

서버는 사용자의 현재 위치를 **저장하지 않는다**. 요청에 실려 온 좌표는 거리 계산에만
쓰고 버린다. 이 모듈은 그 계산을 순수 함수로 모아 두어, 반경 필터·정렬을 테스트로 고정한다.

- `distance_meters`: Haversine(지구를 구로 본 대권 거리). 오차는 수 km 거리에서 0.5% 이내.
- `distance_label`: 알림·카드에 쓰는 사람이 읽는 거리 표기(`350m`, `1.2km`).
- `clamp_radius`: 설정·쿼리에서 온 반경을 허용 범위로 자른다.
"""

from __future__ import annotations

import math

EARTH_RADIUS_M = 6_371_000.0
RADIUS_DEFAULT_M = 500
RADIUS_MIN_M = 50
RADIUS_MAX_M = 5_000


def distance_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """두 좌표 사이의 대권 거리(미터). 같은 점이면 0."""
    phi1 = math.radians(float(lat1))
    phi2 = math.radians(float(lat2))
    d_phi = phi2 - phi1
    d_lambda = math.radians(float(lng2) - float(lng1))
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    # 부동소수 오차로 a가 1을 살짝 넘으면 asin이 정의역을 벗어난다.
    a = min(1.0, max(0.0, a))
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(a))


def clamp_radius(radius_m: float | int | None, default: int = RADIUS_DEFAULT_M) -> int:
    """반경을 `RADIUS_MIN_M`~`RADIUS_MAX_M` 사이 정수로 맞춘다. 값이 없으면 기본값."""
    if radius_m is None:
        return int(default)
    try:
        value = int(round(float(radius_m)))
    except (TypeError, ValueError):
        return int(default)
    return max(RADIUS_MIN_M, min(RADIUS_MAX_M, value))


def distance_label(meters: float | None) -> str:
    """사람이 읽는 거리: 1km 미만은 10m 단위, 그 이상은 소수 한 자리 km."""
    if meters is None:
        return "거리 없음"
    value = max(0.0, float(meters))
    if value < 1_000:
        # 10m 단위로 반올림하되 0m는 '곧 도착' 느낌이 나도록 10m로 올린다.
        rounded = max(10, int(round(value / 10.0)) * 10)
        if rounded < 1_000:
            return f"{rounded}m"
        value = float(rounded)
    km = value / 1_000
    if km >= 10:
        return f"{int(round(km))}km"
    return f"{km:.1f}km"
