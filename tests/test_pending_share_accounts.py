"""공유 대기 링크의 계정 혼입·중복 접수 고정 테스트(4차 점검).

- 같은 `idempotency_key` 로 다시 보내도 분석 작업은 **하나**만 생긴다(확장·앱이 동시에 보내거나
  응답이 중간에 끊겨 다시 보낼 때).
- 분석 작업을 만드는 것만으로는 **장소 핀이 생기지 않는다**(사용자가 저장을 눌러야 생긴다).
- 다른 계정은 같은 키를 써도 서로의 작업을 보지 못한다(계정 경계).
"""

from __future__ import annotations

LINK = "https://www.instagram.com/p/Cp3anutLatte/"


def _guest(client, ip: str) -> str:
    response = client.post("/api/auth/guest", json={}, headers={"x-forwarded-for": ip})
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _jobs(client, token: str) -> dict:
    return client.get("/api/place-analysis-jobs", headers=_auth(token)).json()


def _places(client, token: str) -> dict:
    return client.get("/api/places", headers=_auth(token)).json()


def _start(client, token: str, key: str = "share-key-1"):
    return client.post(
        "/api/place-analysis-jobs",
        json={"url": LINK, "text": None, "idempotency_key": key},
        headers=_auth(token),
    )


def test_same_idempotency_key_creates_one_job(client):
    token = _guest(client, "203.0.113.61")
    first = _start(client, token, "share-key-1")
    assert first.status_code == 202, first.text
    job_id = first.json()["job"]["id"]

    # 응답이 유실돼 같은 키로 다시 보낸 상황.
    again = _start(client, token, "share-key-1")
    assert again.status_code == 200
    assert again.json()["job"]["id"] == job_id
    assert again.json()["duplicate"] is True

    assert _jobs(client, token)["total"] == 1


def test_retry_does_not_create_a_place_pin(client):
    token = _guest(client, "203.0.113.62")
    before = _places(client, token)["total"]
    assert _start(client, token, "share-key-2").status_code == 202
    assert _start(client, token, "share-key-2").status_code == 200
    after = _places(client, token)["total"]
    assert after == before == 0


def test_other_account_gets_its_own_job(client):
    a = _guest(client, "203.0.113.63")
    b = _guest(client, "203.0.113.64")
    job_a = _start(client, a, "same-key").json()["job"]["id"]
    job_b = _start(client, b, "same-key").json()["job"]["id"]
    assert job_a != job_b
    assert _jobs(client, a)["total"] == 1
    assert _jobs(client, b)["total"] == 1
    # B 는 A 의 작업을 열 수 없다.
    assert client.get(f"/api/place-analysis-jobs/{job_a}", headers=_auth(b)).status_code == 404


def test_extension_and_app_send_same_link_once(client):
    """확장(iosshare_키)과 앱(원래 키)이 같은 링크를 각각 보내도 작업은 하나다."""
    token = _guest(client, "203.0.113.65")
    first = _start(client, token, "iosshare_abc123")
    assert first.status_code == 202, first.text
    second = _start(client, token, "abc123")
    assert second.status_code == 200
    assert second.json()["duplicate"] is True
    assert second.json()["job"]["id"] == first.json()["job"]["id"]
    assert _jobs(client, token)["total"] == 1
