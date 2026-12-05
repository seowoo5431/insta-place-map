"""영업시간 안내: 확실한 한 지점만, 모호하면 숨김, 6시간 캐시."""

from __future__ import annotations

import httpx
import pytest

from app.services import venue_hours

PLACE = {"name": "레시피제과", "address": "대전 대덕구 계족로489번길 84", "lat": 36.4, "lng": 127.4,
         "coord_accuracy": "exact"}


@pytest.fixture()
def hours_key(monkeypatch):
    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "test-hours-key")
    venue_hours.clear_cache()
    yield
    venue_hours.clear_cache()


def _google(payload: dict, calls: list | None = None):
    def post(*_args, **kwargs):
        if calls is not None:
            calls.append(kwargs)
        return httpx.Response(200, json=payload)

    return post


def test_opening_hours_returns_weekly_periods_and_today_state(client, hours_key, monkeypatch):
    calls: list = []
    monkeypatch.setattr(httpx, "post", _google({"places": [{
        "id": "ChIJ_test",
        "displayName": {"text": "레시피제과"},
        "formattedAddress": "대전 대덕구 계족로489번길 84",
        "businessStatus": "OPERATIONAL",
        "utcOffsetMinutes": 540,
        "regularOpeningHours": {
            "periods": [
                {"open": {"day": 0, "hour": 11, "minute": 0}, "close": {"day": 0, "hour": 21, "minute": 0}},
                {"open": {"day": 6, "hour": 11, "minute": 0}, "close": {"day": 0, "hour": 2, "minute": 0}},
            ],
            "weekdayDescriptions": ["월요일: 오전 11:00 – 오후 9:00", "토요일: 오전 11:00 – 오전 2:00"],
        },
        "currentOpeningHours": {"openNow": True},
    }]}, calls))
    saved = client.post("/api/places", json=PLACE).json()

    response = client.get(f"/api/places/{saved['id']}/opening-hours")
    assert response.status_code == 200
    hours = response.json()["opening_hours"]
    assert hours["source"] == "google_places"
    assert hours["business_status"] == "OPERATIONAL"
    assert hours["open_now"] is True
    assert hours["utc_offset_minutes"] == 540
    assert hours["periods"][0] == {"open_day": 0, "open_minute": 660, "close_day": 0, "close_minute": 1260}
    # 자정을 넘기는 토요일 영업은 닫는 요일이 일요일(0)로 남는다.
    assert hours["periods"][1]["close_day"] == 0
    assert hours["periods"][1]["close_minute"] == 120
    assert hours["weekday_descriptions"][0].startswith("월요일")
    assert "regularOpeningHours" in calls[0]["headers"]["X-Goog-FieldMask"]
    assert response.headers["Cache-Control"] == "private, no-store"

    # 두 번째 요청은 캐시에서 답한다(제공처 호출 없음).
    client.get(f"/api/places/{saved['id']}/opening-hours")
    assert len(calls) == 1


def test_opening_hours_hidden_for_a_different_branch(client, hours_key, monkeypatch):
    monkeypatch.setattr(httpx, "post", _google({"places": [{
        "id": "ChIJ_other",
        "displayName": {"text": "레시피제과"},
        "formattedAddress": "대전 대덕구 계족로489번길 90",
        "businessStatus": "OPERATIONAL",
        "regularOpeningHours": {"periods": [{"open": {"day": 0, "hour": 11, "minute": 0},
                                             "close": {"day": 0, "hour": 21, "minute": 0}}]},
    }]}))
    saved = client.post("/api/places", json=PLACE).json()
    assert client.get(f"/api/places/{saved['id']}/opening-hours").json() == {"opening_hours": None}


def test_opening_hours_hidden_without_a_server_key(client, monkeypatch):
    monkeypatch.setattr(venue_hours, "lookup_key", lambda: "")
    saved = client.post("/api/places", json=PLACE).json()
    assert client.get(f"/api/places/{saved['id']}/opening-hours").json() == {"opening_hours": None}


def test_opening_hours_ignores_malformed_periods(client, hours_key, monkeypatch):
    monkeypatch.setattr(httpx, "post", _google({"places": [{
        "id": "ChIJ_test",
        "displayName": {"text": "레시피제과"},
        "formattedAddress": "대전 대덕구 계족로489번길 84",
        "businessStatus": "CLOSED_TEMPORARILY",
        "utcOffsetMinutes": 9999,
        "regularOpeningHours": {"periods": [
            {"open": {"day": 9, "hour": 11}, "close": {"day": 0, "hour": 21}},
            {"open": {"day": 1, "hour": 25}, "close": {"day": 1, "hour": 21}},
            {"open": {"day": 1, "hour": 9, "minute": 30}, "close": None},
        ]},
    }]}))
    saved = client.post("/api/places", json=PLACE).json()
    hours = client.get(f"/api/places/{saved['id']}/opening-hours").json()["opening_hours"]
    assert hours["business_status"] == "CLOSED_TEMPORARILY"
    assert hours["utc_offset_minutes"] == 540
    # 잘못된 요일·시각은 버리고, 닫는 시각이 없는(24시간) 영업만 남긴다.
    assert hours["periods"] == [{"open_day": 1, "open_minute": 570, "close_day": None, "close_minute": None}]


def test_opening_hours_scope_and_missing_place(client, login, bearer, hours_key):
    headers = bearer(login()["access_token"])
    saved = client.post("/api/places", json=PLACE, headers=headers).json()
    assert client.get("/api/places/pl_missing/opening-hours", headers=headers).status_code == 404
    other = bearer(login()["access_token"])
    assert client.get(f"/api/places/{saved['id']}/opening-hours", headers=other).status_code == 404
