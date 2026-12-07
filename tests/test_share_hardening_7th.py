"""7차 점검(2026-12-07) 중간 2건 수정 회귀 테스트.

- ① 공유 지도 '열람' 수: 앱의 30초 폴링(`GET /api/collections/{slug}` 반복)으로 부풀지 않는다.
      같은 사람(같은 기기 키)은 하루 한 번만, 다른 사람은 따로 센다. 소유자 미리보기는 세지 않는다.
- ② 공개 코멘트·좋아요: 비로그인 스팸을 막는 레이트리밋이 있다.
"""

from __future__ import annotations

import re

from app import db, main

SLUG_PATTERN = re.compile(r"^[23456789abcdefghjkmnpqrstuvwxyz]{8}$")


def _owner_with_shared_map(client, login, bearer, name: str = "열람 테스트"):
    user = login("apple", name.replace(" ", "-"))
    headers = bearer(user["access_token"])
    saved = client.post(
        "/api/places", json={"name": "어니언 성수", "region": "성수동", "category": "카페"}, headers=headers
    )
    assert saved.status_code == 201, saved.text
    place = saved.json()
    shared = client.post("/api/collections", json={"title": "성수동 코스"}, headers=headers)
    assert shared.status_code == 201, shared.text
    return headers, place, shared.json()["slug"]


# --------------------------------------------------------------------------- #
# ① 열람 수: 폴링·새로고침으로 부풀지 않는다
# --------------------------------------------------------------------------- #
def test_app_polling_counts_one_view_per_viewer_per_day(client, login, bearer):
    headers, _place, slug = _owner_with_shared_map(client, login, bearer, "view_poll")

    # 처음 연다.
    first = client.get(f"/api/collections/{slug}", params={"viewer_key": "device_A"})
    assert first.status_code == 200 and first.json()["view_count"] == 1

    # 앱이 30초마다 다시 부르는 폴링(같은 기기 키) — 열람 수가 오르지 않는다.
    for _ in range(5):
        polled = client.get(f"/api/collections/{slug}", params={"viewer_key": "device_A"})
        assert polled.status_code == 200
        assert polled.json()["view_count"] == 1

    # 다른 사람이 열면 한 번 더 센다.
    other = client.get(f"/api/collections/{slug}", params={"viewer_key": "device_B"})
    assert other.json()["view_count"] == 2

    # 소유자가 자기 링크를 미리 보면 세지 않는다.
    owner = client.get(f"/api/collections/{slug}", headers=headers)
    assert owner.json()["view_count"] == 2 and owner.json()["mine"] is True


def test_web_visitor_without_device_key_counts_once_per_day(client, login, bearer):
    """viewer_key 가 없는 웹 열람도 새로고침마다 오르지 않는다(IP 단위, 원문은 저장하지 않는다)."""
    _headers, _place, slug = _owner_with_shared_map(client, login, bearer, "view_web")

    assert client.get(f"/api/collections/{slug}").json()["view_count"] == 1
    assert client.get(f"/api/collections/{slug}").json()["view_count"] == 1
    assert client.get(f"/api/collections/{slug}").json()["view_count"] == 1

    with db.get_conn() as conn:
        rows = conn.execute("SELECT viewer_key FROM shared_view_days WHERE target = ?", (f"c:{slug}",)).fetchall()
    assert len(rows) == 1
    assert rows[0]["viewer_key"].startswith("ip:")
    assert "127.0.0.1" not in rows[0]["viewer_key"]  # IP 원문은 남기지 않는다.


def test_view_counts_reset_next_day(client, login, bearer):
    """같은 사람이라도 날이 바뀌면 다시 한 번 센다."""
    _headers, _place, slug = _owner_with_shared_map(client, login, bearer, "view_day")
    assert client.get(f"/api/collections/{slug}", params={"viewer_key": "day_A"}).json()["view_count"] == 1

    # 오늘 기록을 지우는 대신 하루 전 날짜로 바꿔 '어제 센 열람'을 만든다.
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE shared_view_days SET day = '2000-01-01' WHERE target = ? AND viewer_key = 'k:day_A'",
            (f"c:{slug}",),
        )
        conn.commit()
    assert client.get(f"/api/collections/{slug}", params={"viewer_key": "day_A"}).json()["view_count"] == 2


def test_deleting_shared_map_clears_view_records(client, login, bearer):
    headers, _place, slug = _owner_with_shared_map(client, login, bearer, "view_delete")
    client.get(f"/api/collections/{slug}", params={"viewer_key": "delete_A"})
    assert client.delete(f"/api/collections/{slug}", headers=headers).status_code == 200
    with db.get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM shared_view_days WHERE target = ?", (f"c:{slug}",)).fetchone()
    assert row["n"] == 0


def test_shared_place_view_also_counts_once_per_viewer(client, login, bearer):
    headers = bearer(login("apple", "place-share")["access_token"])
    place = client.post(
        "/api/places", json={"name": "성수 카페", "region": "성수동"}, headers=headers
    ).json()
    slug = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()["slug"]

    assert client.get(f"/api/shared-places/{slug}", params={"viewer_key": "p_A"}).json()["view_count"] == 1
    assert client.get(f"/api/shared-places/{slug}", params={"viewer_key": "p_A"}).json()["view_count"] == 1
    assert client.get(f"/api/shared-places/{slug}", params={"viewer_key": "p_B"}).json()["view_count"] == 2


# --------------------------------------------------------------------------- #
# ② 공개 코멘트·좋아요 레이트리밋
# --------------------------------------------------------------------------- #
def _limit(name: str, monkeypatch, value: int) -> None:
    monkeypatch.setitem(main.RATE_LIMIT_PER_BUCKET, name, value)


def test_public_comments_are_rate_limited_without_login(client, login, bearer, monkeypatch):
    _headers, _place, slug = _owner_with_shared_map(client, login, bearer, "rate_comment")
    place_id = client.get(f"/api/collections/{slug}").json()["items"][0]["id"]
    url = f"/api/collections/{slug}/places/{place_id}/comments"
    _limit("pin_comment", monkeypatch, 2)

    ok = client.post(url, json={"body": "여기 데이트 코스로 좋아요", "viewer_key": "v_spam"})
    assert ok.status_code == 201, ok.text
    assert client.post(url, json={"body": "두 번째 메모", "viewer_key": "v_spam"}).status_code == 201
    blocked = client.post(url, json={"body": "세 번째부터는 막혀요", "viewer_key": "v_spam"})
    assert blocked.status_code == 429, blocked.text
    assert "rate_limited" in blocked.text

    with db.get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS n FROM pin_comments WHERE collection_slug = ? AND place_id = ?", (slug, place_id)
        ).fetchone()["n"]
    assert count == 2


def test_public_likes_are_rate_limited_without_login(client, login, bearer, monkeypatch):
    _headers, _place, slug = _owner_with_shared_map(client, login, bearer, "rate_like")
    place_id = client.get(f"/api/collections/{slug}").json()["items"][0]["id"]
    url = f"/api/collections/{slug}/places/{place_id}/like"
    _limit("pin_like", monkeypatch, 2)

    assert client.post(url, json={"liked": True, "viewer_key": "v_like"}).status_code == 200
    assert client.post(url, json={"liked": False, "viewer_key": "v_like"}).status_code == 200
    blocked = client.post(url, json={"liked": True, "viewer_key": "v_like"})
    assert blocked.status_code == 429, blocked.text


def test_rate_limit_does_not_block_reading_shared_map(client, login, bearer, monkeypatch):
    """반응만 막고 열람(폴링 포함)은 그대로 둔다."""
    _headers, _place, slug = _owner_with_shared_map(client, login, bearer, "rate_read")
    _limit("pin_comment", monkeypatch, 1)
    place_id = client.get(f"/api/collections/{slug}").json()["items"][0]["id"]
    url = f"/api/collections/{slug}/places/{place_id}/comments"
    assert client.post(url, json={"body": "첫 코멘트", "viewer_key": "v_read"}).status_code == 201
    assert client.post(url, json={"body": "둘째 코멘트", "viewer_key": "v_read"}).status_code == 429

    for _ in range(3):
        assert client.get(f"/api/collections/{slug}", params={"viewer_key": "v_read"}).status_code == 200


def test_owner_view_preview_has_no_view_side_effect(client, login, bearer):
    headers, _place, slug = _owner_with_shared_map(client, login, bearer, "owner_preview")
    assert client.get(f"/api/collections/{slug}", headers=headers).json()["view_count"] == 0
    with db.get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM shared_view_days WHERE target = ?", (f"c:{slug}",)).fetchone()
    assert row["n"] == 0
