"""외부 HTTP 재시도(`app.http_retry`) 테스트.

`httpx.get`만 대역으로 바꿔 네트워크 없이 돌린다. 재시도 대기는 0으로 줄이고,
백오프 총합만 따로 실측한다.
"""

from __future__ import annotations

import httpx
import pytest

from app import auth, http_retry
from app.services import extractor, geocode

URL = "https://example.test/api"


def _response(status_code: int, **kwargs) -> httpx.Response:
    return httpx.Response(status_code, request=httpx.Request("GET", URL), **kwargs)


@pytest.fixture()
def fast_retry(monkeypatch):
    """재시도 대기를 0으로 줄이고, 잠든 시간을 기록한다."""
    slept: list[float] = []
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MULTIPLIER", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MAX", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_JITTER", 0)
    monkeypatch.setattr(http_retry, "_SLEEP", slept.append)
    return slept


def _fake_get(monkeypatch, effects: list) -> list[int]:
    """`httpx.get` 대역. `effects`를 차례로 돌려주며 호출 횟수를 기록한다."""
    calls: list[int] = []
    queue = list(effects)

    def fake_get(url, **kwargs):
        calls.append(len(calls) + 1)
        effect = queue.pop(0) if queue else effects[-1]
        if isinstance(effect, Exception):
            raise effect
        return effect

    monkeypatch.setattr(httpx, "get", fake_get)
    return calls


# --------------------------------------------------------------------------- #
# 공통 헬퍼
# --------------------------------------------------------------------------- #
def test_retries_once_after_503_then_returns_success(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(503), _response(200, json={"ok": True})])

    response = http_retry.get_with_retry(URL)

    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert len(calls) == 2
    assert len(fast_retry) == 1  # 503 -> 성공 사이에 한 번만 쉰다


def test_retries_transport_error_then_returns_success(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [httpx.ConnectTimeout("timed out"), _response(200, json={"ok": True})])

    response = http_retry.get_with_retry(URL)

    assert response.status_code == 200
    assert len(calls) == 2


@pytest.mark.parametrize("status_code", [400, 401, 403, 404, 429])
def test_does_not_retry_4xx(fast_retry, monkeypatch, status_code):
    calls = _fake_get(monkeypatch, [_response(status_code)])

    response = http_retry.get_with_retry(URL)

    assert response.status_code == status_code
    assert len(calls) == 1
    assert fast_retry == []


def test_exhausted_5xx_returns_last_response(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(503), _response(502), _response(500)])

    response = http_retry.get_with_retry(URL)

    assert response.status_code == 500
    assert len(calls) == 3
    assert len(fast_retry) == 2


def test_exhausted_transport_error_is_reraised(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [httpx.ConnectError("boom")])

    with pytest.raises(httpx.TransportError):
        http_retry.get_with_retry(URL)
    assert len(calls) == 3


def test_backoff_total_stays_under_two_seconds(monkeypatch):
    """기본 설정 그대로일 때 재시도 대기 합계가 2초를 넘지 않는다(스레드 블로킹 최소화)."""
    slept: list[float] = []
    monkeypatch.setattr(http_retry, "_SLEEP", slept.append)
    _fake_get(monkeypatch, [_response(503), _response(503), _response(200, json={})])

    response = http_retry.get_with_retry(URL)

    assert response.status_code == 200
    assert len(slept) == 2
    assert sum(slept) < 2.0


# --------------------------------------------------------------------------- #
# 호출부: 지오코딩(카카오/네이버/Nominatim 공통 경로)
# --------------------------------------------------------------------------- #
def test_geocode_http_get_json_retries_503_then_succeeds(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(503), _response(200, json={"documents": []})])

    data = geocode._http_get_json(URL, params={}, headers={})

    assert data == {"documents": []}
    assert len(calls) == 2


def test_geocode_http_get_json_does_not_retry_404(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(404)])

    with pytest.raises(geocode.ProviderError) as exc:
        geocode._http_get_json(URL, params={}, headers={})

    assert exc.value.reason == "bad_request"
    assert len(calls) == 1


# --------------------------------------------------------------------------- #
# 호출부: 추출기(og 메타 HTML fetch)
# --------------------------------------------------------------------------- #
META_HTML = (
    '<html><head><meta property="og:title" content="어니언 성수">'
    '<meta property="og:description" content="성수동 오래된 공장을 고친 카페, 팡도르가 시그니처예요.">'
    "</head><body>본문</body></html>"
)


def test_extractor_fetch_page_meta_retries_503_then_succeeds(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(503), _response(200, text=META_HTML)])

    meta = extractor.fetch_page_meta(URL)

    assert meta["ok"] is True
    assert meta["meta"]["og:title"] == "어니언 성수"
    assert len(calls) == 2


def test_extractor_fetch_page_meta_does_not_retry_404(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(404, text="not found")])

    meta = extractor.fetch_page_meta(URL)

    assert meta["ok"] is False
    assert meta["reason"] == "http"
    assert meta["status"] == 404
    assert len(calls) == 1


# --------------------------------------------------------------------------- #
# 호출부: 인증(JWKS 공개키 조회)
# --------------------------------------------------------------------------- #
def test_fetch_jwks_retries_500_then_succeeds(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(500), _response(200, json={"keys": [{"kid": "k1"}]})])

    body = auth._fetch_jwks(URL)

    assert body["keys"][0]["kid"] == "k1"
    assert len(calls) == 2


def test_fetch_jwks_does_not_retry_403(fast_retry, monkeypatch):
    calls = _fake_get(monkeypatch, [_response(403)])

    with pytest.raises(httpx.HTTPStatusError):
        auth._fetch_jwks(URL)
    assert len(calls) == 1
