"""동선 실제 길찾기(카카오 도보·대중교통·차) — 파싱·캐시·오류 폴백·엔드포인트.

외부 네트워크 없이 `route_directions.get_with_retry`를 대역으로 바꿔 끼워 검증한다.
샘플 응답 모양은 2026-12-21 카카오 API 실응답(대전 한남로 ~ 대전역)을 줄인 것이다.
"""

from __future__ import annotations

import httpx
import pytest

from app.services import route_directions

STOPS_A_B = [
    {"name": "출발", "lat": 36.3542, "lng": 127.4285},
    {"name": "도착", "lat": 36.3325, "lng": 127.4342},
]
STOPS_A_B_C = [
    *STOPS_A_B,
    {"name": "셋째", "lat": 36.3258, "lng": 127.4392},
]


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
    """`get_with_retry` 대역. 호출 기록을 돌려준다."""
    calls: list[dict] = []

    def fake_get(url: str, **kwargs):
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
    yield
    route_directions.clear_cache()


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
def test_cache_reuses_exact_coords_and_expires(monkeypatch):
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
    # 인접한 다른 목적지는 해당 지점까지 다시 조회한다.
    nearby = [STOPS_A_B[0], {"name": "도착", "lat": 36.33252, "lng": 127.43418}]
    second = route_directions.directions_for_stops("walk", nearby)
    assert len(calls) == 2
    assert second["legs"][0]["path"][-1] == [nearby[1]["lat"], nearby[1]["lng"]]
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
