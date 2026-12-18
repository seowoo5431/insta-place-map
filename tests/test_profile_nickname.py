"""Private profile nickname changes use the authenticated owner, never the login name."""

import pytest

from app import db

URL = "/api/auth/me/nickname"


def test_nickname_is_preserved_on_social_login_and_private_to_own_profile(client, login, bearer):
    original = login("google", "nickname-profile-sub", email="tester@example.invalid", name="로그인 이름")
    other = login("google", "nickname-other-sub", name="다른 계정")
    headers = bearer(original["access_token"])
    response = client.patch(URL, headers=headers, json={"nickname": "  별빛 산책 🥜  "})
    assert response.status_code == 200
    assert response.json() == {"nickname": "별빛 산책 🥜"}
    own = client.get("/api/auth/me", headers=headers).json()["user"]
    assert (own["nickname"], own["display_name"], own["email"]) == (
        "별빛 산책 🥜", "로그인 이름", "tester@example.invalid"
    )
    assert own["id"] == original["user"]["id"]
    assert "nickname" not in client.get("/api/auth/me", headers=bearer(other["access_token"])).json()["user"]
    fresh = login("google", "nickname-profile-sub", name="바뀐 소셜 이름")["user"]
    assert fresh["id"] == original["user"]["id"]
    assert fresh["display_name"] == "바뀐 소셜 이름"
    assert fresh["nickname"] == "별빛 산책 🥜"
    assert db.owner_display_name(fresh["id"]) == "바뀐 소셜 이름"


def test_nickname_requires_auth_and_does_not_accept_another_account_id(client, login, bearer):
    assert client.patch(URL, json={"nickname": "익명"}).status_code == 401
    first = login()
    other = login()
    response = client.patch(
        URL, headers=bearer(first["access_token"]),
        json={"nickname": "변경", "id": other["user"]["id"]},
    )
    assert response.status_code == 422
    assert "nickname" not in client.get("/api/auth/me", headers=bearer(other["access_token"])).json()["user"]


@pytest.mark.parametrize("nickname", ["   ", "가" * 25, "여러\n줄", "제어\u202e문자", "\u200b", 123])
def test_nickname_rejects_invalid_values(client, login, bearer, nickname):
    logged = login()
    response = client.patch(URL, headers=bearer(logged["access_token"]), json={"nickname": nickname})
    assert response.status_code == 422
