"""추천코드(레퍼럴): 내 코드·초대한 친구 수·7일 패스·1회 제한·1초 진입."""

from __future__ import annotations

import re

from app import db

CODE_PATTERN = re.compile(r"^PN-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$")


def _me(client, headers):
    response = client.get("/api/referrals/me", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 내 추천코드
# --------------------------------------------------------------------------- #
def test_my_referral_creates_code_once(client, login, bearer):
    user = login("apple", "ref-own")
    headers = bearer(user["access_token"])

    first = _me(client, headers)
    assert CODE_PATTERN.match(first["code"]), first["code"]
    assert first["invited_count"] == 0
    assert first["applied_code"] is None
    assert first["reward"] == {
        "label": "초대 보상 땅콩 패스 7일",
        "days": 7,
        "status": "none",
        "active_until": None,
    }
    assert first["share_text"] == "내 코드 넣고 땅콩 시작하면 둘 다 혜택!"
    assert first["deep_link"] == f"pinmap://join?ref={first['code']}"
    assert first["invite_url"].endswith(f"/join?ref={first['code']}")
    # 계정 정보에도 코드가 붙는다(다시 열어도 같은 코드).
    assert first["code"] == _me(client, headers)["code"]
    assert db.get_user(user["user"]["id"])["referral_code"] == first["code"]


def test_referral_requires_login(client):
    assert client.get("/api/referrals/me").status_code == 401
    assert client.post("/api/referrals/apply", json={"code": "PN-AB3K"}).status_code == 401


# --------------------------------------------------------------------------- #
# 적용
# --------------------------------------------------------------------------- #
def test_apply_referral_gives_both_sides_seven_days(client, login, bearer):
    inviter = login("apple", "ref-inviter")
    friend = login("google", "ref-friend")
    inviter_headers = bearer(inviter["access_token"])
    friend_headers = bearer(friend["access_token"])
    code = _me(client, inviter_headers)["code"]

    applied = client.post("/api/referrals/apply", json={"code": code.lower()}, headers=friend_headers)
    assert applied.status_code == 200, applied.text
    body = applied.json()
    assert body["applied"] is True
    # 응답의 `code`는 내 코드, `applied_code`가 내가 넣은 친구 코드다.
    assert body["code"] != code
    assert body["applied_code"] == code
    assert body["reward"]["status"] == "active"
    assert body["reward"]["active_until"] is not None
    assert body["user"]["id"] == friend["user"]["id"]

    inviter_view = _me(client, inviter_headers)
    assert inviter_view["invited_count"] == 1
    assert inviter_view["reward"]["status"] == "active"


def test_apply_is_one_time(client, login, bearer):
    inviter = login("apple", "ref-once-inviter")
    friend = login("google", "ref-once-friend")
    code = _me(client, bearer(inviter["access_token"]))["code"]
    headers = bearer(friend["access_token"])
    assert client.post("/api/referrals/apply", json={"code": code}, headers=headers).status_code == 200

    again = client.post("/api/referrals/apply", json={"code": code}, headers=headers)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "already_applied"


def test_apply_rejects_own_code(client, login, bearer):
    headers = bearer(login("apple", "ref-self")["access_token"])
    code = _me(client, headers)["code"]
    response = client.post("/api/referrals/apply", json={"code": code}, headers=headers)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "own_code"


def test_apply_rejects_unknown_and_malformed_codes(client, login, bearer):
    headers = bearer(login("apple", "ref-bad")["access_token"])
    unknown = client.post("/api/referrals/apply", json={"code": "PN-ZZZZ"}, headers=headers)
    assert unknown.status_code == 400
    assert unknown.json()["error"]["code"] == "code_not_found"

    malformed = client.post("/api/referrals/apply", json={"code": "hello"}, headers=headers)
    assert malformed.status_code == 400
    assert malformed.json()["error"]["code"] == "invalid_code"


def test_reward_days_are_capped_not_stacked(client, login, bearer):
    """이미 7일이 남아 있으면 다시 적용해도 14일이 되지 않는다(같은 날 두 번 받지 않는다)."""
    inviter = login("apple", "ref-cap-inviter")
    inviter_headers = bearer(inviter["access_token"])
    code = _me(client, inviter_headers)["code"]
    for index in range(2):
        friend = login("google", f"ref-cap-friend-{index}")
        response = client.post(
            "/api/referrals/apply", json={"code": code}, headers=bearer(friend["access_token"])
        )
        assert response.status_code == 200
    view = _me(client, inviter_headers)
    assert view["invited_count"] == 2
    until = view["reward"]["active_until"]
    assert until is not None
    # 7일 + 여유(요청 처리 시간) 이내로 남아 있다.
    from datetime import datetime

    from app.db import KST

    remaining = datetime.fromisoformat(until) - datetime.now(KST)
    assert remaining.days == 6, remaining


# --------------------------------------------------------------------------- #
# 1초 진입
# --------------------------------------------------------------------------- #
def test_guest_login_can_apply_invite_and_join_party_at_once(client, login, bearer):
    inviter_headers = bearer(login("apple", "quick-inviter")["access_token"])
    code = _me(client, inviter_headers)["code"]
    party = client.post("/api/parties", json={"title": "금요일 모임"}, headers=inviter_headers).json()

    response = client.post(
        "/api/auth/guest",
        json={"display_name": "초대받은친구", "invite_code": code, "party_code": party["invite_code"]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["access_token"]
    assert body["user"]["display_name"] == "초대받은친구"
    assert body["referral"]["applied"] is True
    assert body["referral"]["reward"]["status"] == "active"
    assert body["party"]["joined"] is True
    assert body["party"]["title"] == "금요일 모임"

    # 파티 멤버가 됐으니 바로 투표할 수 있다.
    detail = client.get(
        f"/api/parties/{party['invite_code']}", headers={"Authorization": f"Bearer {body['access_token']}"}
    ).json()
    assert detail["is_member"] is True
    assert detail["viewer"]["can_vote"] is True


def test_guest_login_survives_broken_invite(client):
    response = client.post("/api/auth/guest", json={"invite_code": "PN-ZZZZ", "party_code": "zzzzzz"})
    assert response.status_code == 200
    body = response.json()
    assert body["access_token"]
    assert body["referral"]["applied"] is False
    assert body["referral"]["reason"] == "code_not_found"
    assert body["party"]["joined"] is False
    assert body["party"]["reason"] == "party_not_found"


def test_quick_login_guest_returns_token_and_referral(client, login, bearer):
    inviter_headers = bearer(login("apple", "quick-owner")["access_token"])
    code = _me(client, inviter_headers)["code"]
    response = client.post(
        "/api/auth/quick", json={"provider": "guest", "display_name": "빠른손님", "invite_code": code}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["token_type"] == "Bearer"
    assert body["expires_in"] > 0
    assert body["user"]["provider"] == "guest"
    assert body["referral"]["applied"] is True
    # 닉네임·약관 화면 없이도 바로 지도를 쓸 수 있다(토큰으로 내 장소 조회).
    listed = client.get(
        "/api/places", headers={"Authorization": f"Bearer {body['access_token']}"}
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 0


def test_quick_login_apple_without_token_is_422(client):
    response = client.post("/api/auth/quick", json={"provider": "apple"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
