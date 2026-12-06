"""지도(#2): 200곳 상한 없이 offset 으로 이어 받는다.

앱은 기본 목록을 `limit=200&offset=0` 으로 받고 `next_offset` 이 null 이 될 때까지
다음 페이지를 이어 받아 지도 핀을 끝까지 그린다. 서버는 그 흐름을 그대로 지원한다.
"""

from __future__ import annotations

from app import db


def test_place_list_pages_past_two_hundred_for_the_map(client, login, bearer):
    account = login(sub="map-pages")
    headers = bearer(account["access_token"])
    owner = account["user"]["id"]
    with db.get_conn() as conn:
        for index in range(235):
            db._insert(  # 테스트 픽스처를 빠르게: HTTP 대신 DB 직접 삽입(같은 삽입 경로).
                conn,
                {"name": f"지도 핀 {index:03d}", "lat": 37.5, "lng": 127.0, "owner_id": owner},
                commit=False,
            )
        conn.commit()

    seen: list[str] = []
    offset: int | None = 0
    pages = 0
    while offset is not None:
        body = client.get("/api/places", params={"limit": 200, "offset": offset}, headers=headers).json()
        assert len(body["items"]) <= 200
        seen.extend(place["id"] for place in body["items"])
        offset = body["next_offset"]
        pages += 1
        assert pages <= 5

    assert pages == 2
    assert len(seen) == len(set(seen)) == 235


def test_place_list_without_offset_still_has_no_next_offset(client):
    """offset 을 안 보내는 옛 경로는 그대로다(한 번에 limit 만큼)."""
    body = client.get("/api/places").json()
    assert "next_offset" not in body
