"""레이트리밋: 사용자별 분리 · 서버 전체 별도 버킷 · 캐시 히트 제외."""

from __future__ import annotations

from fastapi import HTTPException

from app.main import _rate_limit, reset_rate_limits


def _limited(client, headers=None, ip: str | None = None):
    extra = dict(headers or {})
    if ip:
        extra["x-forwarded-for"] = ip
    return client.get("/api/places/search", params={"q": "성수동"}, headers=extra)


def test_rate_limit_is_per_user(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "2")
    monkeypatch.setenv("PLACE_SEARCH_GLOBAL_RATE_LIMIT", "1000")
    reset_rate_limits()
    first = bearer(login("apple", "rate-a")["access_token"])
    second = bearer(login("apple", "rate-b")["access_token"])

    assert _limited(client, first).status_code == 200
    assert _limited(client, first).status_code == 200
    blocked = _limited(client, first)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) >= 1

    # 다른 사람은 같은 순간에도 그대로 쓸 수 있다(예전에는 버킷이 하나라 함께 막혔다).
    assert _limited(client, second).status_code == 200


def test_rate_limit_anonymous_is_per_ip(client, monkeypatch):
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "1")
    reset_rate_limits()
    assert _limited(client, ip="203.0.113.10").status_code == 200
    assert _limited(client, ip="203.0.113.10").status_code == 429
    assert _limited(client, ip="203.0.113.11").status_code == 200


def test_cached_search_does_not_count(client, monkeypatch):
    from app.services import geocode

    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "1")
    reset_rate_limits()
    monkeypatch.setattr(
        geocode,
        "cached_search",
        lambda query, **kwargs: {"query": query, "provider": "kakao", "items": [], "warnings": [], "cached": True},
    )
    # 캐시 히트는 외부 API를 쓰지 않으므로 한도(1회)와 무관하게 계속 응답한다.
    for _ in range(3):
        response = _limited(client, ip="198.51.100.7")
        assert response.status_code == 200
        assert response.json()["cached"] is True


def test_global_bucket_is_separate_and_generous(monkeypatch):
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "50")
    reset_rate_limits()
    # 사용자 한도는 넉넉하지만 서버 전체 한도를 2로 낮춰 보면 세 번째에서 막힌다.
    _rate_limit("place_search", owner_id="us_a", global_limit=2)
    _rate_limit("place_search", owner_id="us_b", global_limit=2)
    try:
        _rate_limit("place_search", owner_id="us_c", global_limit=2)
    except HTTPException as exc:
        assert exc.status_code == 429
        assert "지금 접속이 많아요" in exc.detail["error"]["message"]
    else:  # pragma: no cover
        raise AssertionError("서버 전체 한도가 동작하지 않는다")


def test_zero_limit_disables(monkeypatch):
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "0")
    reset_rate_limits()
    for _ in range(5):
        _rate_limit("place_search", owner_id="us_off")
