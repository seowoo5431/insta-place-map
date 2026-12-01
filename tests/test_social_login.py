"""카카오·네이버 소셜 로그인 테스트 (네트워크 없이 `httpx` 대역).

`app/http_retry` 가 부르는 `httpx.get`/`httpx.post` 를 대역으로 바꿔 끼우고,
재시도 대기는 0으로 줄여 실제 대기 없이 돌린다.
"""

from __future__ import annotations

import httpx
import pytest

from app import auth, http_retry

KAKAO_ID = 123456789
KAKAO_EMAIL = "seowoo@kakao.example"
KAKAO_NICKNAME = "서우"
NAVER_ID = "naver-user-1"
NAVER_EMAIL = "seowoo@naver.example"
NAVER_NAME = "김서우"

ACCESS_TOKEN = "provider-access-token"
REFRESH_TOKEN = "provider-refresh-token"


# --------------------------------------------------------------------------- #
# httpx 대역
# --------------------------------------------------------------------------- #
def _response(status_code: int, body: dict | None = None, url: str = "https://example.test") -> httpx.Response:
    return httpx.Response(
        status_code,
        request=httpx.Request("GET", url),
        json=body if body is not None else {},
    )


class FakeProvider:
    """URL별로 미리 정한 응답을 차례로 돌려주고, 호출 인자를 기록한다."""

    def __init__(self) -> None:
        self.routes: dict[str, list[httpx.Response]] = {}
        self.calls: list[dict] = []

    def route(self, url: str, *responses: httpx.Response) -> FakeProvider:
        self.routes[url] = list(responses)
        return self

    def _handle(self, method: str, url: str, **kwargs):
        self.calls.append({"method": method, "url": url, **kwargs})
        queue = self.routes.get(url)
        if not queue:
            raise AssertionError(f"예상하지 못한 외부 호출: {method} {url} {kwargs}")
        return queue.pop(0) if len(queue) > 1 else queue[0]

    def get(self, url, **kwargs):
        return self._handle("GET", url, **kwargs)

    def post(self, url, **kwargs):
        return self._handle("POST", url, **kwargs)

    def calls_to(self, url: str) -> list[dict]:
        return [call for call in self.calls if call["url"] == url]


@pytest.fixture()
def provider(monkeypatch):
    fake = FakeProvider()
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MULTIPLIER", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_MAX", 0)
    monkeypatch.setattr(http_retry, "RETRY_WAIT_JITTER", 0)
    monkeypatch.setattr(http_retry, "_SLEEP", lambda _seconds: None)
    monkeypatch.setattr(httpx, "get", fake.get)
    monkeypatch.setattr(httpx, "post", fake.post)
    return fake


@pytest.fixture()
def kakao_env(monkeypatch):
    monkeypatch.setenv(auth.KAKAO_CLIENT_ID_ENV, "kakao-rest-api-key")
    monkeypatch.setenv(auth.KAKAO_CLIENT_SECRET_ENV, "kakao-client-secret")
    return "kakao-rest-api-key"


@pytest.fixture()
def naver_env(monkeypatch):
    monkeypatch.setenv(auth.NAVER_CLIENT_ID_ENV, "naver-client-id")
    monkeypatch.setenv(auth.NAVER_CLIENT_SECRET_ENV, "naver-client-secret")
    return "naver-client-id"


def kakao_userinfo_body(*, email: str | None = KAKAO_EMAIL, nickname: str | None = KAKAO_NICKNAME) -> dict:
    account: dict = {}
    if email:
        account["email"] = email
    if nickname:
        account["profile"] = {"nickname": nickname}
    return {"id": KAKAO_ID, "kakao_account": account}


def naver_userinfo_body(*, email: str | None = NAVER_EMAIL, name: str | None = NAVER_NAME) -> dict:
    payload: dict = {"id": NAVER_ID}
    if email:
        payload["email"] = email
    if name:
        payload["name"] = name
    return {"resultcode": "00", "message": "success", "response": payload}


# --------------------------------------------------------------------------- #
# 카카오
# --------------------------------------------------------------------------- #
def test_kakao_access_token_login_creates_user_and_reuses_id(client, provider, kakao_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))

    first = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN})
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["access_token"]
    assert body["token_type"] == "Bearer"
    assert body["user"]["provider"] == "kakao"
    assert body["user"]["email"] == KAKAO_EMAIL
    assert body["user"]["display_name"] == KAKAO_NICKNAME
    assert "provider_sub" not in body["user"]

    # 카카오 API 에는 Bearer 로 액세스 토큰을 보낸다.
    call = provider.calls_to(auth.KAKAO_USERINFO_URL)[0]
    assert call["headers"]["Authorization"] == f"Bearer {ACCESS_TOKEN}"

    # 다시 로그인하면 같은 사용자(user_id 유지)를 돌려준다.
    second = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN})
    assert second.status_code == 200
    assert second.json()["user"]["id"] == body["user"]["id"]


def test_kakao_code_login_exchanges_code_and_verifies_user(client, provider, kakao_env):
    redirect_uri = "pinmap://auth/kakao"
    provider.route(auth.KAKAO_TOKEN_URL, _response(200, {"access_token": ACCESS_TOKEN, "refresh_token": REFRESH_TOKEN}))
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))

    response = client.post(
        "/api/auth/kakao",
        json={"code": "auth-code-1", "redirect_uri": redirect_uri, "display_name": "앱이 넘긴 이름"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["user"]["provider"] == "kakao"

    token_call = provider.calls_to(auth.KAKAO_TOKEN_URL)[0]
    assert token_call["method"] == "POST"
    data = token_call["data"]
    assert data["grant_type"] == "authorization_code"
    assert data["client_id"] == kakao_env
    assert data["client_secret"] == "kakao-client-secret"
    assert data["code"] == "auth-code-1"
    assert data["redirect_uri"] == redirect_uri


def test_kakao_code_login_without_client_secret_works(client, provider, kakao_env, monkeypatch):
    """클라이언트 시크릿은 선택(카카오 콘솔에서 끈 앱)."""
    monkeypatch.delenv(auth.KAKAO_CLIENT_SECRET_ENV, raising=False)
    provider.route(auth.KAKAO_TOKEN_URL, _response(200, {"access_token": ACCESS_TOKEN}))
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))

    response = client.post("/api/auth/kakao", json={"code": "c", "redirect_uri": "pinmap://auth/kakao"})
    assert response.status_code == 200
    assert "client_secret" not in provider.calls_to(auth.KAKAO_TOKEN_URL)[0]["data"]


def test_kakao_invalid_token_is_401(client, provider, kakao_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(401, {"msg": "invalid token", "code": -401}))

    response = client.post("/api/auth/kakao", json={"access_token": "tampered"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_kakao_bad_authorization_code_is_401(client, provider, kakao_env):
    provider.route(auth.KAKAO_TOKEN_URL, _response(400, {"error": "invalid_grant"}))

    response = client.post("/api/auth/kakao", json={"code": "used-code", "redirect_uri": "pinmap://auth/kakao"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_kakao_without_keys_is_503(client, provider):
    response = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "provider_not_configured"
    assert provider.calls == []


def test_kakao_missing_code_and_token_is_400(client, provider, kakao_env):
    response = client.post("/api/auth/kakao", json={"display_name": "이름만"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"


def test_kakao_payload_without_redirect_uri_is_400(client, provider, kakao_env):
    response = client.post("/api/auth/kakao", json={"code": "auth-code"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"


def test_kakao_5xx_is_retried_once(client, provider, kakao_env):
    """일시 오류(5xx)는 `http_retry` 정책대로 다시 시도한다."""
    provider.route(
        auth.KAKAO_USERINFO_URL,
        _response(503, {"error": "temporarily unavailable"}),
        _response(200, kakao_userinfo_body()),
    )

    response = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 200
    assert len(provider.calls_to(auth.KAKAO_USERINFO_URL)) == 2


def test_kakao_4xx_is_not_retried(client, provider, kakao_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(401, {"code": -401}))

    response = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 401
    assert len(provider.calls_to(auth.KAKAO_USERINFO_URL)) == 1


def test_kakao_login_keeps_existing_name_when_provider_omits_it(client, provider, kakao_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))
    first = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN}).json()

    # 두 번째에는 카카오가 이메일·닉네임을 주지 않는다(동의 항목 변경 등).
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, {"id": KAKAO_ID}))
    second = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN}).json()

    assert second["user"]["id"] == first["user"]["id"]
    assert second["user"]["display_name"] == KAKAO_NICKNAME
    assert second["user"]["email"] == KAKAO_EMAIL


# --------------------------------------------------------------------------- #
# 네이버
# --------------------------------------------------------------------------- #
def test_naver_code_login_creates_user(client, provider, naver_env):
    provider.route(auth.NAVER_TOKEN_URL, _response(200, {"access_token": ACCESS_TOKEN, "refresh_token": REFRESH_TOKEN}))
    provider.route(auth.NAVER_USERINFO_URL, _response(200, naver_userinfo_body()))

    response = client.post(
        "/api/auth/naver",
        json={"code": "naver-code", "state": "state-abc", "redirect_uri": "pinmap://auth/naver"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["user"]["provider"] == "naver"
    assert body["user"]["email"] == NAVER_EMAIL
    assert body["user"]["display_name"] == NAVER_NAME

    token_call = provider.calls_to(auth.NAVER_TOKEN_URL)[0]
    params = token_call["params"]
    assert params["grant_type"] == "authorization_code"
    assert params["client_id"] == naver_env
    assert params["client_secret"] == "naver-client-secret"
    assert params["code"] == "naver-code"
    assert params["state"] == "state-abc"

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200
    assert me.json()["user"]["id"] == body["user"]["id"]

    # 재로그인해도 같은 사용자다.
    again = client.post("/api/auth/naver", json={"code": "naver-code-2", "state": "s", "redirect_uri": "pinmap://auth/naver"})
    assert again.json()["user"]["id"] == body["user"]["id"]


def test_naver_access_token_login(client, provider, naver_env):
    provider.route(auth.NAVER_USERINFO_URL, _response(200, naver_userinfo_body()))

    response = client.post("/api/auth/naver", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 200
    assert response.json()["user"]["provider"] == "naver"


def test_naver_error_in_200_body_is_401(client, provider, naver_env):
    """네이버는 오류도 HTTP 200 + `error` 필드로 돌려줄 수 있다."""
    provider.route(auth.NAVER_TOKEN_URL, _response(200, {"error": "invalid_request", "error_description": "bad code"}))

    response = client.post("/api/auth/naver", json={"code": "bad", "state": "s", "redirect_uri": "pinmap://auth/naver"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_naver_requires_state_with_code(client, provider, naver_env):
    response = client.post("/api/auth/naver", json={"code": "naver-code", "redirect_uri": "pinmap://auth/naver"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_request"


def test_naver_userinfo_resultcode_error_is_401(client, provider, naver_env):
    provider.route(auth.NAVER_USERINFO_URL, _response(200, {"resultcode": "024", "message": "Authentication failed"}))

    response = client.post("/api/auth/naver", json={"access_token": "expired"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_token"


def test_naver_without_keys_is_503(client, provider):
    response = client.post("/api/auth/naver", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "provider_not_configured"


def test_naver_needs_both_id_and_secret(client, provider, monkeypatch):
    monkeypatch.setenv(auth.NAVER_CLIENT_ID_ENV, "naver-client-id")
    monkeypatch.delenv(auth.NAVER_CLIENT_SECRET_ENV, raising=False)
    assert auth.naver_configured() is False

    response = client.post("/api/auth/naver", json={"access_token": ACCESS_TOKEN})
    assert response.status_code == 503


# --------------------------------------------------------------------------- #
# 계정 삭제 후 재가입 · 사용자별 데이터 격리
# --------------------------------------------------------------------------- #
def test_deleted_social_account_can_sign_up_again(client, provider, kakao_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))
    first = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN}).json()
    old_id = first["user"]["id"]

    created = client.post(
        "/api/places",
        json={"name": "어니언 성수", "category": "카페"},
        headers={"Authorization": f"Bearer {first['access_token']}"},
    )
    assert created.status_code == 201, created.text

    deleted = client.delete("/api/auth/me", headers={"Authorization": f"Bearer {first['access_token']}"})
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    # 지운 토큰은 더 이상 통하지 않는다.
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {first['access_token']}"}).status_code == 401

    # 같은 카카오 계정으로 다시 로그인하면 새 사용자로 가입된다(옛 장소는 돌아오지 않는다).
    second = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN}).json()
    assert second["user"]["id"] != old_id
    places = client.get("/api/places", headers={"Authorization": f"Bearer {second['access_token']}"}).json()
    assert places["total"] == 0


def test_places_are_isolated_between_kakao_and_naver(client, provider, kakao_env, naver_env):
    provider.route(auth.KAKAO_USERINFO_URL, _response(200, kakao_userinfo_body()))
    provider.route(auth.NAVER_USERINFO_URL, _response(200, naver_userinfo_body()))
    kakao = client.post("/api/auth/kakao", json={"access_token": ACCESS_TOKEN}).json()
    naver = client.post("/api/auth/naver", json={"access_token": ACCESS_TOKEN}).json()
    assert kakao["user"]["id"] != naver["user"]["id"]

    created = client.post(
        "/api/places",
        json={"name": "성수동 카페", "category": "카페"},
        headers={"Authorization": f"Bearer {kakao['access_token']}"},
    )
    assert created.status_code == 201

    mine = client.get("/api/places", headers={"Authorization": f"Bearer {kakao['access_token']}"}).json()
    assert mine["total"] == 1
    theirs = client.get("/api/places", headers={"Authorization": f"Bearer {naver['access_token']}"}).json()
    assert theirs["total"] == 0

    # 남의 장소 id로는 조회·삭제가 안 된다.
    place_id = created.json()["id"]
    assert (
        client.get(f"/api/places/{place_id}", headers={"Authorization": f"Bearer {naver['access_token']}"}).status_code
        == 404
    )
    assert (
        client.delete(f"/api/places/{place_id}", headers={"Authorization": f"Bearer {naver['access_token']}"}).status_code
        == 404
    )


# --------------------------------------------------------------------------- #
# /api/meta 의 로그인 방식 노출
# --------------------------------------------------------------------------- #
def test_meta_lists_auth_providers_without_secrets(client, monkeypatch, kakao_env, naver_env):
    monkeypatch.setenv(auth.GOOGLE_CLIENT_ID_ENV, "google-client-id.apps.googleusercontent.com")

    response = client.get("/api/meta")
    assert response.status_code == 200
    body = response.json()

    assert body["auth_providers"] == {"apple": False, "google": True, "kakao": True, "naver": True}
    # 비밀값(클라이언트 시크릿·REST 키 원문)은 응답 어디에도 없다.
    text = response.text
    for secret in ("kakao-client-secret", "naver-client-secret", "kakao-rest-api-key", "naver-client-id"):
        assert secret not in text


def test_meta_reports_false_when_nothing_configured(client):
    body = client.get("/api/meta").json()
    assert body["auth_providers"] == {"apple": False, "google": False, "kakao": False, "naver": False}
