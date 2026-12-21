"""동선 실제 길찾기(카카오 도보·대중교통·차) — 파싱·캐시·호출량 제한·오류 폴백·엔드포인트.

외부 네트워크 없이 `route_directions.get_with_retry`를 대역으로 바꿔 끼워 검증한다.
샘플 응답 모양은 2026-12-21 카카오 API 실응답(대전 한남로 ~ 대전역)을 줄인 것이다.
실제 카카오 API를 재호출하는 테스트는 없다(재시도 횟수 테스트도 `httpx.get` 대역).
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import httpx
import pytest

from app import db, http_retry
from app.services import route_directions

STOPS_A_B = [
    {"name": "출발", "lat": 36.3542, "lng": 127.4285},
    {"name": "도착", "lat": 36.3325, "lng": 127.4342},
]
STOPS_A_B_C = [
    *STOPS_A_B,
    {"name": "셋째", "lat": 36.3258, "lng": 127.4392},
]
STOP_D = {"name": "넷째", "lat": 36.3185, "lng": 127.4441}
STOP_E = {"name": "다섯째", "lat": 36.3105, "lng": 127.4502}
STOP_NEARBY = {"name": "가까운 도착", "lat": 36.33252, "lng": 127.43418}  # B에서 약 2m
STOP_JITTER = {"name": "흔들린 도착", "lat": 36.332504, "lng": 127.434201}  # B에서 1m 안팎


class FakeResponse:
    def __init__(self, status_code: int = 200, payload: object = None, *, bad_json: bool = False) -> None:
        self.status_code = status_code
        self._payload = payload
        self._bad_json = bad_json

    def json(self) -> object:
        if self._bad_json:
            raise ValueError("not json")
        return self._payload


def _fake_transport(monkeypatch: pytest.MonkeyPatch, handler):
    """`get_with_retry` 대역. 호출 기록을 돌려준다.

    실제 전송 시도마다 불리는 `on_attempt`(호출량 한도) 콜백도 대신 불러 준다.
    """
    calls: list[dict] = []

    def fake_get(url: str, **kwargs):
        # 실제 get_with_retry처럼 전송 직전에 on_attempt(한도 카운트)를 먼저 부른다.
        on_attempt = kwargs.get("on_attempt")
        if callable(on_attempt):
            on_attempt()
        calls.append({"url": url, **kwargs})
        result = handler(url, kwargs, len(calls))
        if isinstance(result, Exception):
            raise result
        if isinstance(result, FakeResponse):
            return result
        return FakeResponse(200, result)

    monkeypatch.setattr(route_directions, "get_with_retry", fake_get)
    return calls


@pytest.fixture(autouse=True)
def _clean_cache():
    route_directions.clear_cache()
    route_directions.reset_rate_limits()
    yield
    route_directions.clear_cache()
    route_directions.reset_rate_limits()


@pytest.fixture(autouse=True)
def _isolated_route_quota_db(tmp_path, monkeypatch):
    """일일 예산을 세는 DB를 테스트마다 새 임시 SQLite로 격리한다(작업 DB를 건드리지 않는다)."""
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "route-directions.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.init_db(seed=False)
    yield


WALK_PAYLOAD = {
    "status": "OK",
    "route": {
        "properties": {
            "landingUrl": "https://map.kakao.com/link/by/walk/출발/도착",
            "totalDistance": 3367,
            "totalTime": 3112,
        },
        "legs": [
            {
                "properties": {"distance": 3367, "time": 3112},
                "steps": [
                    {
                        "path": {
                            "points": [
                                [127.42848356, 36.35432124],
                                [127.42818058, 36.35429436],
                            ]
                        },
                        "properties": {"distance": 117, "guidance": "117m 이동", "time": 105},
                    },
                    {
                        "path": {
                            "points": [
                                [127.42818058, 36.35429436],
                                [127.4342, 36.3325],
                            ]
                        },
                        "properties": {
                            "distance": 3250,
                            "guidance": "한남로삼거리까지 왼쪽길로 이동",
                            "time": 3007,
                        },
                    },
                ],
            }
        ],
    },
}

TRANSIT_PAYLOAD = {
    "status": "OK",
    "properties": {"total": 1, "bus": 0, "subway": 0, "busAndSubway": 1},
    "routes": [
        {
            "properties": {
                "type": "BUS_AND_SUBWAY",
                "totalDistance": 4920,
                "totalTime": 2283,
                "transfers": 1,
                "fare": {"value": 1550},
            },
            "steps": [
                {
                    "path": {"points": [[127.4285, 36.3542], [127.4300, 36.3500]]},
                    "properties": {
                        "guidance": "일반 616 (효촌마을아파트 > 대동역3번출구)",
                        "type": "BUS",
                        "distance": 2305,
                        "time": 557,
                        "stops": [{"name": "효촌마을아파트"}, {"name": "대동역3번출구"}],
                        "vehicles": [{"name": "616", "type": "일반"}],
                    },
                },
                {
                    "path": {"points": [[127.4300, 36.3500], [127.4320, 36.3450]]},
                    "properties": {
                        "guidance": "대동(우송대)대동역까지 도보로 이동 (3번 출구)",
                        "type": "WALKING",
                        "distance": 190,
                        "time": 252,
                        "stops": [{"name": "대동역3번출구"}, {"name": "대동(우송대)"}],
                    },
                },
                {
                    "path": {"points": [[127.4320, 36.3450], [127.4342, 36.3325]]},
                    "properties": {
                        "guidance": "1호선 (대동(우송대) > 대전역)",
                        "type": "SUBWAY",
                        "distance": 1000,
                        "time": 110,
                        "stops": [{"name": "대동(우송대)"}, {"name": "대전역"}],
                        "vehicles": [{"name": "1호선", "type": "일반"}],
                    },
                },
            ],
        }
    ],
}

CAR_PAYLOAD = {
    "trans_id": "test",
    "routes": [
        {
            "result_code": 0,
            "result_msg": "길찾기 성공",
            "summary": {
                "origin": {"name": "", "x": 127.4285, "y": 36.3542},
                "destination": {"name": "", "x": 127.4342, "y": 36.3325},
                "fare": {"taxi": 8600, "toll": 500},
                "distance": 5302,
                "duration": 858,
            },
            "sections": [
                {
                    "distance": 5302,
                    "duration": 858,
                    "roads": [
                        {
                            "name": "",
                            "distance": 30,
                            "duration": 7,
                            "vertexes": [127.4285, 36.3542, 127.4285, 36.3544, 127.4342, 36.3325],
                        }
                    ],
                    "guides": [
                        {"name": "출발지", "x": 127.4285, "y": 36.3542, "distance": 0, "duration": 0, "type": 100, "guidance": "출발지"},
                        {"name": "", "x": 127.43, "y": 36.35, "distance": 120, "duration": 30, "type": 2, "guidance": "우회전"},
                        {"name": "대전역지하차도", "x": 127.432, "y": 36.34, "distance": 300, "duration": 50, "type": 15, "guidance": "지하차도 진입"},
                        {"name": "목적지", "x": 127.4342, "y": 36.3325, "distance": 0, "duration": 0, "type": 101, "guidance": "목적지"},
                    ],
                }
            ],
        }
    ],
}


# --------------------------------------------------------------------------- #
# 서비스: 파싱
# --------------------------------------------------------------------------- #
def test_walk_parsing_steps_summary_and_path_order(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    result = route_directions.directions_for_stops("walk", STOPS_A_B)

    assert len(calls) == 1
    assert calls[0]["url"] == route_directions.WALK_URL
    assert calls[0]["headers"] == {"Authorization": "KakaoAK test-key"}
    params = calls[0]["params"]
    assert float(params["start_x"]) == 127.4285
    assert float(params["start_y"]) == 36.3542
    assert float(params["end_x"]) == 127.4342
    assert float(params["end_y"]) == 36.3325

    assert result["status"] == "ok"
    assert result["mode"] == "walk"
    assert result["mode_label"] == "도보"
    leg = result["legs"][0]
    assert leg["from_index"] == 0 and leg["to_index"] == 1
    assert leg["distance_m"] == 3367
    assert leg["duration_sec"] == 3112
    assert leg["summary"] == "도보 52분 · 3.4km"
    assert [step["type"] for step in leg["steps"]] == ["walk", "walk"]
    assert leg["steps"][0]["guidance"] == "117m 이동"
    assert leg["steps"][0]["distance_m"] == 117
    assert leg["steps"][0]["duration_sec"] == 105
    # 카카오 원본 [경도, 위도] → 앱 [위도, 경도]. 시작·끝은 장소 좌표와 맞춘다.
    assert leg["path"][0] == [36.3542, 127.4285]
    assert leg["path"][1] == [36.35432124, 127.42848356]
    assert leg["path"][-1] == [36.3325, 127.4342]
    assert all(30 <= point[0] <= 40 and 120 <= point[1] <= 135 for point in leg["path"])
    assert result["total"] == {"distance_m": 3367, "duration_sec": 3112, "leg_count": 1}
    assert "failed_legs" not in result
    assert result["warning"] is None


def test_transit_parsing_includes_transfers_fare_stops_and_vehicles(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: TRANSIT_PAYLOAD)

    result = route_directions.directions_for_stops("transit", STOPS_A_B)

    assert calls[0]["url"] == route_directions.TRANSIT_URL
    assert float(calls[0]["params"]["start_x"]) == 127.4285
    assert float(calls[0]["params"]["start_y"]) == 36.3542
    assert result["mode_label"] == "대중교통"
    leg = result["legs"][0]
    assert leg["distance_m"] == 4920
    assert leg["duration_sec"] == 2283
    assert leg["summary"] == "버스+지하철 · 38분 · 환승 1회 · 1,550원"
    assert [step["type"] for step in leg["steps"]] == ["bus", "walk", "subway"]
    bus = leg["steps"][0]
    assert bus["guidance"].startswith("일반 616")
    assert bus["stops"] == ["효촌마을아파트", "대동역3번출구"]
    assert bus["vehicles"] == [{"name": "616", "type": "일반"}]
    assert "vehicles" not in leg["steps"][1]
    assert leg["steps"][2]["stops"] == ["대동(우송대)", "대전역"]
    assert leg["steps"][2]["vehicles"] == [{"name": "1호선", "type": "일반"}]
    assert len(leg["path"]) >= 4
    assert leg["path"][0] == [36.3542, 127.4285]
    assert leg["path"][-1] == [36.3325, 127.4342]


def test_transit_zero_transfers_and_no_fare(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    payload = {
        "status": "OK",
        "routes": [
            {
                "properties": {"type": "BUS", "totalDistance": 1500, "totalTime": 600, "transfers": 0, "fare": {}},
                "steps": [
                    {
                        "path": {"points": [[127.4285, 36.3542], [127.4342, 36.3325]]},
                        "properties": {"guidance": "일반 314", "type": "BUS", "distance": 1500, "time": 600, "stops": [], "vehicles": []},
                    }
                ],
            }
        ],
    }
    _fake_transport(monkeypatch, lambda url, kwargs, index: payload)
    result = route_directions.directions_for_stops("transit", STOPS_A_B)
    assert result["legs"][0]["summary"] == "버스 · 10분 · 환승 없음"
    step = result["legs"][0]["steps"][0]
    assert "stops" not in step and "vehicles" not in step


def test_car_parsing_summary_taxi_toll_and_guides(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: CAR_PAYLOAD)

    result = route_directions.directions_for_stops("car", STOPS_A_B)

    assert calls[0]["url"] == route_directions.CAR_URL
    params = calls[0]["params"]
    assert params["origin"] == "127.4285000,36.3542000"
    assert params["destination"] == "127.4342000,36.3325000"
    leg = result["legs"][0]
    assert leg["distance_m"] == 5302
    assert leg["duration_sec"] == 858
    assert leg["summary"] == "자동차 · 14분 · 5.3km · 택시 약 8,600원 · 통행료 500원"
    assert [step["type"] for step in leg["steps"]] == ["start", "right", "underpass_in", "end"]
    assert leg["steps"][1]["guidance"] == "우회전"
    assert leg["steps"][1]["distance_m"] == 120
    assert leg["steps"][1]["duration_sec"] == 30
    # vertexes [경도, 위도, …] → [[위도, 경도], …]
    assert leg["path"][:3] == [[36.3542, 127.4285], [36.3544, 127.4285], [36.3325, 127.4342]]


def test_large_path_is_simplified_but_keeps_endpoints(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    points = []
    for index in range(500):
        ratio = index / 499
        points.append([127.4285 + (127.4342 - 127.4285) * ratio, 36.3542 + (36.3325 - 36.3542) * ratio])
    payload = {
        "status": "OK",
        "route": {
            "properties": {"totalDistance": 3000, "totalTime": 2400},
            "legs": [
                {
                    "properties": {"distance": 3000, "time": 2400},
                    "steps": [
                        {
                            "path": {"points": points},
                            "properties": {"distance": 3000, "guidance": "걸어서", "time": 2400},
                        }
                    ],
                }
            ],
        },
    }
    _fake_transport(monkeypatch, lambda url, kwargs, index: payload)
    leg = route_directions.directions_for_stops("walk", STOPS_A_B)["legs"][0]
    assert len(leg["path"]) <= route_directions.MAX_PATH_POINTS
    assert leg["path"][0] == [36.3542, 127.4285]
    assert leg["path"][-1] == [36.3325, 127.4342]


# --------------------------------------------------------------------------- #
# 캐시
# --------------------------------------------------------------------------- #
def test_cache_reuses_rounded_coords_with_exact_endpoints_and_expires(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    clock = [1000.0]
    monkeypatch.setattr(route_directions, "_CLOCK", lambda: clock[0])
    calls = _fake_transport(
        monkeypatch,
        lambda url, kwargs, index: TRANSIT_PAYLOAD if url == route_directions.TRANSIT_URL else WALK_PAYLOAD,
    )

    first = route_directions.directions_for_stops("walk", STOPS_A_B)
    again = route_directions.directions_for_stops("walk", STOPS_A_B)
    assert again == first
    assert len(calls) == 1

    # GPS 1m 안팎 흔들림(소수점 5자리 버킷 안)은 재조회하지 않는다.
    # 대신 반환 path의 첫·끝점은 이번 요청의 원래 좌표로 맞춘다.
    jittered = [STOPS_A_B[0], STOP_JITTER]
    second = route_directions.directions_for_stops("walk", jittered)
    assert len(calls) == 1
    assert second["legs"][0]["path"][0] == [STOPS_A_B[0]["lat"], STOPS_A_B[0]["lng"]]
    assert second["legs"][0]["path"][-1] == [STOP_JITTER["lat"], STOP_JITTER["lng"]]
    assert second["legs"][0]["distance_m"] == first["legs"][0]["distance_m"]

    # 2m 이상 떨어진 인접 목적지는 버킷이 달라 따로 조회한다.
    # (A→B→A 재현: 직전에 고른 B의 경로 끝점이 새 목적지 B'의 경로에 남지 앉는다.)
    nearby = [STOPS_A_B[0], STOP_NEARBY]
    third = route_directions.directions_for_stops("walk", nearby)
    assert len(calls) == 2
    assert third["legs"][0]["path"][0] == [STOPS_A_B[0]["lat"], STOPS_A_B[0]["lng"]]
    assert third["legs"][0]["path"][-1] == [STOP_NEARBY["lat"], STOP_NEARBY["lng"]]
    assert third["legs"][0]["path"][-1] != first["legs"][0]["path"][-1]
    # 원래 목적지(A→B)로 돌아오면 새로 부르지 않고 원래 경로를 그대로 돌려준다.
    assert route_directions.directions_for_stops("walk", STOPS_A_B) == first
    assert len(calls) == 2

    # 다른 이동 수단은 캐시를 나누어 쓴다.
    route_directions.directions_for_stops("transit", STOPS_A_B)
    assert len(calls) == 3

    # 10분이 지나면 다시 부른다.
    clock[0] += route_directions.CACHE_TTL_SECONDS + 1
    route_directions.directions_for_stops("walk", STOPS_A_B)
    assert len(calls) == 4


# --------------------------------------------------------------------------- #
# 호출량 제한 — 캐시 적중은 세지 않고 실제 호출 시도(재시도 포함)만 센다
# --------------------------------------------------------------------------- #
def test_minute_limit_per_account_counts_only_cache_misses(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 2)
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    # 계정 A: 새 구간 1회차 → 같은 구간 재요청은 캐시 적중이라 세지 않는다 → 새 구간 2회차
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-a", client_ip="1.1.1.1")["status"]
        == "ok"
    )
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-a", client_ip="2.2.2.2")["status"]
        == "ok"
    )
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B_C, owner_id="u-a", client_ip="3.3.3.3")["status"]
        == "ok"
    )
    assert len(calls) == 2  # A→B 1회 + B→C 1회. 캐시 적중은 호출·카운트 0

    # 계정 A는 3회째(다른 IP여도 계정 한도 2회 소진) → 보내지 않고 rate_limited
    blocked = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-a", client_ip="4.4.4.4"
    )
    assert blocked["status"] == "limited"
    assert blocked["legs"] == []
    assert blocked["failed_legs"] == [{"from_index": 0, "to_index": 1, "reason": "rate_limited"}]
    assert blocked["total"] == {"distance_m": 0, "duration_sec": 0, "leg_count": 0}
    assert "직선 거리" in blocked["warning"]
    assert len(calls) == 2

    # 다른 계정은 자기 분당 한도를 따로 쓴다.
    other = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-b", client_ip="5.5.5.5"
    )
    assert other["status"] == "ok"
    assert len(calls) == 3


def test_minute_limit_per_ip_spans_accounts(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 2)
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    # 같은 IP에서 서로 다른 계정이 새 구간을 하나씩 부른다(합계 2회).
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-1", client_ip="9.9.9.9")["status"]
        == "ok"
    )
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B_C, owner_id="u-2", client_ip="9.9.9.9")["status"]
        == "ok"
    )
    assert len(calls) == 2  # u-2의 A→B는 캐시 적중

    # 새 계정(u-3)이라도 같은 IP라 세 번째 호출은 막힌다.
    blocked = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-3", client_ip="9.9.9.9"
    )
    assert blocked["status"] == "limited"
    assert blocked["failed_legs"][0]["reason"] == "rate_limited"
    assert len(calls) == 2


def test_daily_budget_per_mode_and_kst_midnight_reset(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 2, "transit": 1, "car": 2})
    wall = [datetime(2026, 12, 21, 23, 59, tzinfo=route_directions.KST)]
    monkeypatch.setattr(route_directions, "_WALL_CLOCK", lambda: wall[0])
    calls = _fake_transport(
        monkeypatch,
        lambda url, kwargs, index: TRANSIT_PAYLOAD if url == route_directions.TRANSIT_URL else WALK_PAYLOAD,
    )

    # 도보 예산 2회를 A→B, B→C로 소진한다.
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-1", client_ip="1.1.1.1")["status"]
        == "ok"
    )
    assert (
        route_directions.directions_for_stops("walk", STOPS_A_B_C, owner_id="u-1", client_ip="1.1.1.1")["status"]
        == "ok"
    )
    assert len(calls) == 2

    # 다른 계정·IP라도 수단별 전체 예산이 소진되면 보내지 않고 daily_budget_exceeded
    blocked = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-2", client_ip="2.2.2.2"
    )
    assert blocked["status"] == "limited"
    assert blocked["legs"] == []
    assert blocked["failed_legs"] == [{"from_index": 0, "to_index": 1, "reason": "daily_budget_exceeded"}]
    assert "한도" in blocked["warning"]
    assert len(calls) == 2

    # 다른 수단(대중교통)은 예산이 따로다.
    transit = route_directions.directions_for_stops("transit", STOPS_A_B, owner_id="u-2", client_ip="2.2.2.2")
    assert transit["status"] == "ok"
    assert len(calls) == 3

    # KST 자정이 지나면 도보 예산이 새로 시작한다.
    wall[0] = datetime(2026, 12, 22, 0, 0, tzinfo=route_directions.KST)
    after_midnight = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-2", client_ip="2.2.2.2"
    )
    assert after_midnight["status"] == "ok"
    assert len(calls) == 4


def test_daily_budget_persists_across_restart_simulation(monkeypatch):
    """서버 재시작 모의(메모리 캐시·카운터 초기화) 뒤에도 DB 합산이 이어져 한도를 지킨다."""
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 3, "transit": 3, "car": 3})
    monkeypatch.setattr(
        route_directions, "_WALL_CLOCK", lambda: datetime(2026, 12, 21, 10, 0, tzinfo=route_directions.KST)
    )
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    first = route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-r", client_ip="1.1.1.1")
    second = route_directions.directions_for_stops(
        "walk", [STOPS_A_B[1], STOPS_A_B_C[2]], owner_id="u-r", client_ip="1.1.1.1"
    )
    assert first["status"] == "ok" and second["status"] == "ok"
    assert len(calls) == 2
    assert db.route_directions_daily_used("2026-12-21", "walk") == 2

    # 서버 재시작 모의: 프로세스 메모리(캐시·분당 카운터)만 비우고 DB는 그대로 둔다.
    route_directions.clear_cache()
    route_directions.reset_rate_limits()
    assert db.route_directions_daily_used("2026-12-21", "walk") == 2

    # 재시작 뒤에도 남은 예산은 1회뿐이다.
    third = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-r", client_ip="2.2.2.2"
    )
    assert third["status"] == "ok"
    assert len(calls) == 3
    assert db.route_directions_daily_used("2026-12-21", "walk") == 3

    # 네 번째 새 구간은 재시작 전 사용량까지 합쳐 한도 초과 → 호출하지 않고 추정 폴백.
    blocked = route_directions.directions_for_stops(
        "walk", [STOP_D, STOP_E], owner_id="u-other", client_ip="3.3.3.3"
    )
    assert blocked["status"] == "limited"
    assert blocked["legs"] == []
    assert blocked["failed_legs"] == [{"from_index": 0, "to_index": 1, "reason": "daily_budget_exceeded"}]
    assert "한도" in blocked["warning"] and "직선 거리" in blocked["warning"]
    assert len(calls) == 3
    assert db.route_directions_daily_used("2026-12-21", "walk") == 3


def test_daily_budget_concurrent_requests_never_exceed_limit(monkeypatch):
    """동시 다발 요청(스레드 병렬)에서도 일일 예산을 넘겨 통과하는 요청이 없어야 한다."""
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 3, "transit": 3, "car": 3})
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 1000)
    monkeypatch.setattr(
        route_directions, "_WALL_CLOCK", lambda: datetime(2026, 12, 21, 12, 0, tzinfo=route_directions.KST)
    )
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    workers = 12
    barrier = threading.Barrier(workers)

    def request(index: int) -> dict:
        dest = {"name": f"목적지{index}", "lat": 36.30 + index * 0.001, "lng": 127.40 + index * 0.001}
        barrier.wait()  # 모든 요청을 같은 시점에 출발시킨다.
        return route_directions.directions_for_stops(
            "walk", [STOPS_A_B[0], dest], owner_id=f"u-{index}", client_ip=f"10.0.0.{index}"
        )

    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(request, range(workers)))

    ok = [result for result in results if result["status"] == "ok"]
    limited = [result for result in results if result["status"] == "limited"]
    assert len(ok) == 3
    assert len(limited) == 9
    assert all(result["legs"] == [] for result in limited)
    assert all(
        result["failed_legs"] == [{"from_index": 0, "to_index": 1, "reason": "daily_budget_exceeded"}]
        for result in limited
    )
    assert all("한도" in result["warning"] for result in limited)
    assert len(calls) == 3
    assert db.route_directions_daily_used("2026-12-21", "walk") == 3


def test_db_quota_claim_is_atomic_under_parallel_connections():
    """서비스 메모리 잠금 없이 DB 함수만 동시에 불러도 한도를 넘지 않는다(SQL 원자성)."""
    day = "2026-12-21"
    workers = 8
    attempts_per_worker = 5
    barrier = threading.Barrier(workers)

    def claim_many(_index: int) -> list[bool]:
        barrier.wait()
        return [db.claim_route_directions_daily_quota(day, "car", 7, 1) for _ in range(attempts_per_worker)]

    with ThreadPoolExecutor(max_workers=workers) as pool:
        outcomes = [granted for group in pool.map(claim_many, range(workers)) for granted in group]

    assert sum(1 for granted in outcomes if granted) == 7
    assert db.route_directions_daily_used(day, "car") == 7
    assert not db.claim_route_directions_daily_quota(day, "car", 7, 1)
    assert db.route_directions_daily_used(day, "car") == 7


def test_partial_when_later_leg_hits_daily_budget(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 1, "transit": 1, "car": 1})
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)

    result = route_directions.directions_for_stops("walk", STOPS_A_B_C, owner_id="u-p", client_ip="3.3.3.3")
    assert result["status"] == "partial"
    assert len(result["legs"]) == 1
    assert result["legs"][0]["from_index"] == 0
    assert result["failed_legs"] == [{"from_index": 1, "to_index": 2, "reason": "daily_budget_exceeded"}]
    assert "일부 구간" in result["warning"]
    assert "한도" in result["warning"]
    assert len(calls) == 1


def test_retry_attempts_count_toward_call_limit(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 2)
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 10, "transit": 10, "car": 10})
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MULTIPLIER", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MAX", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_JITTER", 0)
    monkeypatch.setattr(http_retry, "_SLEEP", lambda _seconds: None)
    attempts: list[str] = []

    def fake_httpx_get(url, **kwargs):
        attempts.append(url)
        if len(attempts) == 1:
            return FakeResponse(503, {})
        return FakeResponse(200, WALK_PAYLOAD)

    # 실제 get_with_retry 경로(httpx.get 대역): 첫 시도 503 → 재시도 성공
    monkeypatch.setattr(httpx, "get", fake_httpx_get)

    first = route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-r", client_ip="5.5.5.5")
    assert first["status"] == "ok"
    assert len(attempts) == 2  # 첫 시도 + 재시도 1회

    # 재시도를 포함해 2회를 썼으므로 다음 구간은 보내지 않고 rate_limited.
    # 이미 성공한 A→B(캐시 적중)는 살아 있어 partial로 돌아온다.
    blocked = route_directions.directions_for_stops("walk", STOPS_A_B_C, owner_id="u-r", client_ip="5.5.5.5")
    assert blocked["status"] == "partial"
    assert len(blocked["legs"]) == 1
    assert blocked["failed_legs"] == [{"from_index": 1, "to_index": 2, "reason": "rate_limited"}]
    assert len(attempts) == 2

    # 일일 예산도 같다: 재시도 포함 시도 2회가 예산 2회를 소진한다.
    # (일일 사용량은 DB에 남으므로 다음 시나리오는 DB 사용량도 비우고 시작한다.)
    route_directions.clear_cache()
    route_directions.reset_rate_limits()
    with db.get_conn() as conn:
        conn.execute("DELETE FROM route_directions_daily_quota")
        conn.commit()
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 20)
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 2, "transit": 10, "car": 10})
    attempts.clear()
    second = route_directions.directions_for_stops("walk", STOPS_A_B, owner_id="u-r2", client_ip="6.6.6.6")
    assert second["status"] == "ok"
    assert len(attempts) == 2
    budget_blocked = route_directions.directions_for_stops(
        "walk", [STOPS_A_B_C[2], STOP_D], owner_id="u-r2", client_ip="6.6.6.6"
    )
    assert budget_blocked["status"] == "limited"
    assert budget_blocked["failed_legs"][0]["reason"] == "daily_budget_exceeded"
    assert len(attempts) == 2


# --------------------------------------------------------------------------- #
# 오류 폴백
# --------------------------------------------------------------------------- #
def test_missing_key_raises_unavailable(monkeypatch):
    monkeypatch.delenv("KAKAO_REST_API_KEY", raising=False)
    with pytest.raises(route_directions.DirectionsUnavailable):
        route_directions.directions_for_stops("walk", STOPS_A_B)


@pytest.mark.parametrize(
    "failure",
    [
        FakeResponse(500),
        FakeResponse(401),
        FakeResponse(200, None, bad_json=True),
        httpx.ConnectError("boom"),
        {"status": "NOT_FOUND"},
    ],
)
def test_all_legs_failing_raises_directions_failed(monkeypatch, failure):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")

    def handler(url, kwargs, index):
        return failure

    _fake_transport(monkeypatch, handler)
    with pytest.raises(route_directions.DirectionsFailed) as excinfo:
        route_directions.directions_for_stops("walk", STOPS_A_B)
    assert excinfo.value.reasons


def test_partial_failure_keeps_successful_legs(monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")

    def handler(url, kwargs, index):
        return WALK_PAYLOAD if index == 1 else FakeResponse(503)

    _fake_transport(monkeypatch, handler)
    result = route_directions.directions_for_stops("walk", STOPS_A_B_C)
    assert result["status"] == "partial"
    assert len(result["legs"]) == 1
    assert result["legs"][0]["from_index"] == 0
    assert result["failed_legs"] == [{"from_index": 1, "to_index": 2, "reason": "http_503"}]
    assert "일부 구간" in result["warning"]


# --------------------------------------------------------------------------- #
# 엔드포인트
# --------------------------------------------------------------------------- #
def _request_body(mode: str = "walk", stops=None) -> dict:
    return {"mode": mode, "stops": stops or STOPS_A_B}


def test_endpoint_returns_503_when_key_missing(client):
    resp = client.post("/api/routes/directions", json=_request_body())
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "directions_unavailable"


def test_endpoint_walk_transit_car_with_guest_and_user_tokens(client, monkeypatch, login, bearer):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    _fake_transport(
        monkeypatch,
        lambda url, kwargs, index: (
            WALK_PAYLOAD
            if url == route_directions.WALK_URL
            else TRANSIT_PAYLOAD
            if url == route_directions.TRANSIT_URL
            else CAR_PAYLOAD
        ),
    )

    guest = client.post("/api/auth/guest", json={})
    assert guest.status_code == 200, guest.text
    guest_headers = bearer(guest.json()["access_token"])
    user_headers = bearer(login("apple", "route-directions-user")["access_token"])

    walk = client.post("/api/routes/directions", json=_request_body("walk"), headers=guest_headers)
    assert walk.status_code == 200, walk.text
    walk_body = walk.json()
    assert walk_body["mode"] == "walk" and walk_body["status"] == "ok"
    assert walk_body["legs"][0]["summary"].startswith("도보")
    assert walk_body["generated_at"]

    transit = client.post("/api/routes/directions", json=_request_body("transit"), headers=user_headers)
    assert transit.status_code == 200, transit.text
    assert transit.json()["mode_label"] == "대중교통"
    assert "환승 1회" in transit.json()["legs"][0]["summary"]

    car = client.post("/api/routes/directions", json=_request_body("car"))
    assert car.status_code == 200, car.text
    assert "택시" in car.json()["legs"][0]["summary"]


def test_endpoint_partial_and_all_failed(client, monkeypatch):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD if index == 1 else FakeResponse(500))
    partial = client.post("/api/routes/directions", json=_request_body("walk", STOPS_A_B_C))
    assert partial.status_code == 200, partial.text
    body = partial.json()
    assert body["status"] == "partial"
    assert body["failed_legs"][0]["to_index"] == 2

    route_directions.clear_cache()
    _fake_transport(monkeypatch, lambda url, kwargs, index: FakeResponse(500))
    failed = client.post("/api/routes/directions", json=_request_body("walk"))
    assert failed.status_code == 502
    assert failed.json()["error"]["code"] == "directions_failed"


@pytest.mark.parametrize(
    "payload",
    [
        {"mode": "walk", "stops": [STOPS_A_B[0]]},
        {"mode": "walk", "stops": [STOPS_A_B[0]] * 7},
        {"mode": "bike", "stops": STOPS_A_B},
        {"mode": "walk", "stops": [{"name": "밖", "lat": 91, "lng": 127}, STOPS_A_B[1]]},
        {"mode": "walk", "stops": [{"name": "밖", "lat": 36.3, "lng": 181}, STOPS_A_B[1]]},
    ],
)
def test_endpoint_rejects_invalid_request(client, payload):
    resp = client.post("/api/routes/directions", json=payload)
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_request"


def test_endpoint_returns_200_limited_when_minute_limit_reached(client, monkeypatch, login, bearer):
    """분당 한도에 닿아도 429/5xx가 아니라 200 limited — 화면은 직선 거리 추정을 유지한다."""
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_CALL_LIMIT_PER_MINUTE", 1)
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)
    headers = bearer(login("apple", "route-limit-user")["access_token"])

    first = client.post("/api/routes/directions", json=_request_body("walk"), headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "ok"

    nearby = [STOPS_A_B[0], STOP_NEARBY]
    limited = client.post("/api/routes/directions", json=_request_body("walk", nearby), headers=headers)
    assert limited.status_code == 200, limited.text
    body = limited.json()
    assert body["status"] == "limited"
    assert body["legs"] == []
    assert body["failed_legs"] == [{"from_index": 0, "to_index": 1, "reason": "rate_limited"}]
    assert body["total"] == {"distance_m": 0, "duration_sec": 0, "leg_count": 0}
    assert "직선 거리" in body["warning"]
    assert body["generated_at"]
    assert len(calls) == 1


def test_endpoint_returns_200_limited_when_daily_budget_exhausted(client, monkeypatch, login, bearer):
    monkeypatch.setenv("KAKAO_REST_API_KEY", "test-key")
    monkeypatch.setattr(route_directions, "ROUTE_DAILY_BUDGET", {"walk": 1, "transit": 1, "car": 1})
    calls = _fake_transport(monkeypatch, lambda url, kwargs, index: WALK_PAYLOAD)
    headers = bearer(login("apple", "route-budget-user")["access_token"])

    first = client.post("/api/routes/directions", json=_request_body("walk"), headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "ok"

    nearby = [STOPS_A_B[0], STOP_NEARBY]
    limited = client.post("/api/routes/directions", json=_request_body("walk", nearby), headers=headers)
    assert limited.status_code == 200, limited.text
    body = limited.json()
    assert body["status"] == "limited"
    assert body["failed_legs"][0]["reason"] == "daily_budget_exceeded"
    assert "한도" in body["warning"]
    assert len(calls) == 1
