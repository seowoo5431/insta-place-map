"""3차 점검(2026-12-06) 수정 고정 테스트.

`handoffs/🛠️-땅콩-3차-점검-6종-수정-및-실서버-반영` 의 서버 쪽 두 항목이 다시 열리지
않도록 확인한다.

- #4: 30초 폴링에서 사진 주소(`e=`·`s=`)가 매번 바뀌어 사진을 전부 다시 받던 문제
- #5: 게스트 계정을 계속 찍어내 AI 무료 한도를 새로 받던 문제
"""

from __future__ import annotations

import base64
import time
from datetime import UTC, datetime
from urllib.parse import parse_qsl, urlparse

from app import auth, db
from app.main import GUEST_LOGIN_DAILY_LIMIT, GUEST_LOGIN_LIMIT_PER_MINUTE

PNG = base64.b64encode(
    base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
).decode()

PHOTO = {
    "id": "ph_3rd_pass_photo",
    "kind": "place",
    "caption": None,
    "width": 1,
    "height": 1,
    "byte_size": 67,
    "created_at": "2026-12-06T12:00:00+09:00",
}


def _ticket(url: str) -> dict[str, str]:
    return dict(parse_qsl(urlparse(url).query))


# --------------------------------------------------------------------------- #
# #4 사진 주소는 같은 버킷 안에서 그대로다(캐시 유지) + 만료는 그대로 동작한다
# --------------------------------------------------------------------------- #
def test_photo_url_is_stable_inside_bucket_and_still_expires(monkeypatch):
    """30초 폴링이 같은 창에 있으면 같은 주소를 받는다. 창이 넘어가고 만료가 지나면 막힌다."""
    base = 1_800_000_000  # 300의 배수라 버킷 경계에서 시작한다.
    monkeypatch.setattr(db.time, "time", lambda: base)

    first = db.photo_view(PHOTO, ttl=600)  # 공유·파티 사진(기본 10분)
    monkeypatch.setattr(db.time, "time", lambda: base + 30)
    second = db.photo_view(PHOTO, ttl=600)
    monkeypatch.setattr(db.time, "time", lambda: base + 120)
    third = db.photo_view(PHOTO, ttl=600)
    assert first["url"] == second["url"] == third["url"]
    assert first["thumb_url"] == second["thumb_url"] == third["thumb_url"]

    ticket = _ticket(first["url"])
    expires = int(ticket["e"])
    # 남은 유효 시간은 항상 TTL의 절반 이상, TTL을 넘지 않는다.
    assert base + 300 <= expires <= base + 600
    # 서명은 만료 전에는 유효하고, 만료가 지나면 거부된다.
    assert auth.photo_signature_valid(PHOTO["id"], ticket["s"], expires, now=datetime.fromtimestamp(base, UTC))
    assert not auth.photo_signature_valid(
        PHOTO["id"], ticket["s"], expires, now=datetime.fromtimestamp(expires + 1, UTC)
    )

    # 창이 넘어가면 새 주소를 준다(티켓은 계속 짧게 유지된다).
    monkeypatch.setattr(db.time, "time", lambda: base + 300)
    later = db.photo_view(PHOTO, ttl=600)
    assert later["url"] != first["url"]


def test_photo_view_keeps_ttl_bounds_for_private_ttl():
    """내 사진(기본 1시간)도 남은 시간이 TTL/2 이상·TTL 이하다."""
    now = int(time.time())
    expires = db.photo_url_expires(now, 3600)
    assert now + 1800 <= expires <= now + 3600
    assert db.photo_url_expires(now, 3600) == db.photo_url_expires(now + 1, 3600)


def test_polling_place_detail_returns_same_photo_url(client):
    """파티·공유 지도가 30초마다 다시 불러도 사진 주소가 그대로다(이미지 재다운로드 방지)."""
    signed = client.post("/api/auth/guest", json={})
    assert signed.status_code == 200, signed.text
    token = signed.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    created = client.post(
        "/api/places", json={"name": "사진 붙일 카페", "region": "성수동", "category": "카페"}, headers=headers
    )
    assert created.status_code == 201, created.text
    place_id = created.json()["id"]
    uploaded = client.post(
        f"/api/places/{place_id}/photos",
        json={"data_base64": PNG, "mime": "image/png"},
        headers=headers,
    )
    assert uploaded.status_code == 201, uploaded.text
    first = client.get(f"/api/places/{place_id}", headers=headers).json()["photos"][0]
    second = client.get(f"/api/places/{place_id}", headers=headers).json()["photos"][0]
    third = client.get("/api/places", headers=headers).json()["items"][0]["photos"][0]
    assert first["url"] == second["url"] == third["url"]
    assert first["thumb_url"] == second["thumb_url"] == third["thumb_url"]
    # 주소는 그대로여도 실제로 사진이 열린다.
    assert client.get(first["url"]).status_code == 200


# --------------------------------------------------------------------------- #
# #5 게스트 계정 발급은 IP 기준으로 제한된다
# --------------------------------------------------------------------------- #
def _guest(client, ip: str):
    return client.post("/api/auth/guest", json={}, headers={"x-forwarded-for": ip})


def test_guest_login_is_rate_limited_per_ip(client):
    ip = "203.0.113.50"
    for index in range(GUEST_LOGIN_LIMIT_PER_MINUTE):
        response = _guest(client, ip)
        assert response.status_code == 200, f"{index + 1}번째: {response.text}"
    blocked = _guest(client, ip)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"
    assert int(blocked.headers["Retry-After"]) >= 1
    # 같은 순간에도 다른 IP는 그대로 게스트로 시작할 수 있다.
    assert _guest(client, "203.0.113.51").status_code == 200


def test_guest_login_has_daily_cap(client, monkeypatch):
    monkeypatch.setenv("GUEST_LOGIN_DAILY_LIMIT", "2")
    ip = "198.51.100.40"
    assert _guest(client, ip).status_code == 200
    assert _guest(client, ip).status_code == 200
    blocked = _guest(client, ip)
    assert blocked.status_code == 429
    assert "로그인해 주세요" in blocked.json()["error"]["message"]


def test_quick_login_guest_also_counts(client):
    """/api/auth/quick 의 게스트 경로도 같은 IP 한도를 쓴다(우회 경로가 없다)."""
    ip = "198.51.100.41"
    for index in range(GUEST_LOGIN_LIMIT_PER_MINUTE):
        response = client.post(
            "/api/auth/quick", json={"provider": "guest"}, headers={"x-forwarded-for": ip}
        )
        assert response.status_code == 200, f"{index + 1}번째: {response.text}"
    assert client.post(
        "/api/auth/quick", json={"provider": "guest"}, headers={"x-forwarded-for": ip}
    ).status_code == 429


def test_guest_daily_limit_constant_is_reasonable():
    # 분당 한도가 하루 한도보다 크면 하루 한도가 의미가 없다.
    assert 0 < GUEST_LOGIN_LIMIT_PER_MINUTE <= GUEST_LOGIN_DAILY_LIMIT
