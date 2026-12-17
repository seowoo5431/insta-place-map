"""앱 '의견 보내기'(POST /api/feedback)와 장소 1곳 공유 웹페이지(/p/{slug}) 2026-12-17 개편.

- 피드백: 로그인 전에도 한 줄을 남길 수 있고, DB에 쌓이며, 계정을 지우면 작성자 연결만 끊긴다.
- 공유 웹페이지: 앱이 없는 친구가 봐도 사진·카테고리·주소·지도 버튼·'땅콩 앱으로 보기'가 보인다.
"""

from __future__ import annotations

import base64

from app import db, share_page


def _create(client, headers, **payload):
    response = client.post("/api/places", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _png_bytes() -> str:
    """1×1 PNG(사진 업로드 테스트용)."""
    return base64.b64encode(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
            "0000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082"
        )
    ).decode()


# --------------------------------------------------------------------------- #
# POST /api/feedback
# --------------------------------------------------------------------------- #
def test_feedback_saved_without_login(client):
    response = client.post(
        "/api/feedback",
        json={"category": "bug", "message": "  저장 버튼이 안 눌려요  ", "app_version": "0.2.0", "platform": "ios"},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["ok"] is True and body["id"].startswith("fb_")

    rows = db.list_feedback(limit=5)
    assert len(rows) == 1
    assert rows[0]["id"] == body["id"]
    assert rows[0]["category"] == "bug"
    # 앞뒤 공백은 떼고 저장한다.
    assert rows[0]["message"] == "저장 버튼이 안 눌려요"
    assert rows[0]["platform"] == "ios"
    # 로그인하지 않았으니 작성자 연결은 없다.
    assert rows[0]["user_id"] is None


def test_feedback_records_author_but_never_returns_it(client, login, bearer):
    session = login("apple", "feedback-user")
    headers = bearer(session["access_token"])
    response = client.post(
        "/api/feedback", json={"category": "idea", "message": "폴더 색을 더 늘려 주세요"}, headers=headers
    )
    assert response.status_code == 201, response.text
    # 응답에는 계정 id를 넣지 않는다.
    assert "us_" not in response.text
    rows = db.list_feedback(limit=5)
    assert rows[0]["user_id"] == session["user"]["id"]


def test_feedback_validates_category_and_message(client):
    bad_category = client.post("/api/feedback", json={"category": "spam", "message": "안녕"})
    assert bad_category.status_code == 422
    blank = client.post("/api/feedback", json={"category": "etc", "message": "   "})
    assert blank.status_code == 422
    too_long = client.post("/api/feedback", json={"category": "etc", "message": "가" * 1001})
    assert too_long.status_code == 422
    # 실제로 저장된 건 없다.
    assert db.list_feedback(limit=5) == []


def test_feedback_is_rate_limited(client, monkeypatch):
    monkeypatch.setenv("FEEDBACK_RATE_LIMIT", "2")
    for index in range(2):
        ok = client.post("/api/feedback", json={"category": "etc", "message": f"의견 {index}"})
        assert ok.status_code == 201, ok.text
    blocked = client.post("/api/feedback", json={"category": "etc", "message": "세 번째"})
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"


def test_deleting_account_detaches_feedback(client, login, bearer):
    session = login("apple", "feedback-delete")
    headers = bearer(session["access_token"])
    client.post("/api/feedback", json={"category": "bug", "message": "사진이 안 떠요"}, headers=headers)
    assert db.list_feedback(limit=5)[0]["user_id"] == session["user"]["id"]

    assert client.delete("/api/auth/me", headers=headers).status_code == 200
    rows = db.list_feedback(limit=5)
    # 글은 제품 개선에 남기고, 누가 썼는지만 끊는다.
    assert len(rows) == 1 and rows[0]["user_id"] is None


# --------------------------------------------------------------------------- #
# 공유 웹페이지 /p/{slug}
# --------------------------------------------------------------------------- #
def test_share_page_shows_photo_category_address_and_map_buttons(client, login, bearer):
    headers = bearer(login("apple", "share-page")["access_token"])
    place = _create(
        client,
        headers,
        name="성수 팡도르",
        region="성수동",
        address="서울 성동구 아차산로9길 8",
        category="카페",
        lat=37.5445,
        lng=127.0557,
        coord_accuracy="manual",
    )
    photo = client.post(
        f"/api/places/{place['id']}/photos", json={"data_base64": _png_bytes(), "mime": "image/png"}, headers=headers
    )
    assert photo.status_code == 201, photo.text
    photo_id = photo.json()["photos"][0]["id"]

    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    page = client.get(f"/p/{share['slug']}")
    assert page.status_code == 200
    body = page.text

    # 이름·카테고리·주소가 한 화면에 있다.
    assert "성수 팡도르" in body
    assert "카페" in body
    assert "서울 성동구 아차산로9길 8" in body
    # 내가 올린 사진이 히어로로 쓰인다.
    assert f"/api/photos/{photo_id}?w=800" in body
    # 앱이 없어도 지도로 넘어갈 수 있다.
    assert "네이버 지도" in body and "map.naver.com" in body
    assert "카카오 지도" in body and "map.kakao.com" in body
    # 앱 CTA와 카톡 미리보기 카드는 그대로다.
    assert "땅콩 앱으로 보기" in body and f"pinmap://p/{share['slug']}" in body
    assert f"/og/place/{share['slug']}/card.png" in body


def test_share_page_escapes_user_text_and_works_without_photo(client, login, bearer):
    headers = bearer(login("apple", "share-page-escape")["access_token"])
    place = _create(
        client,
        headers,
        name="<script>alert(1)</script> 고기집",
        region="연남동",
        category="맛집",
        lat=37.5620,
        lng=126.9250,
        coord_accuracy="manual",
    )
    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    page = client.get(f"/p/{share['slug']}")
    assert page.status_code == 200
    assert "<script>alert(1)</script>" not in page.text
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in page.text
    # 사진이 없으면 땅콩 자리로 그린다(빈 <img> 를 만들지 않는다).
    assert "hero-empty" in page.text


def test_share_page_map_links_are_quoted():
    naver = share_page.naver_map_url("성수 팡도르", 37.5, 127.0)
    kakao = share_page.kakao_map_url("성수 팡도르", 37.5445, 127.0557)
    assert naver.startswith("https://map.naver.com/p/search/")
    assert " " not in naver
    assert kakao.startswith("https://map.kakao.com/link/map/")
    assert kakao.endswith(",37.5445000,127.0557000")
    # 좌표가 없으면 이름 검색으로 물러선다.
    assert share_page.kakao_map_url("성수 팡도르", None, None).startswith("https://map.kakao.com/link/search/")


def test_share_page_uses_cached_naver_photo_without_calling_provider(client, login, bearer, monkeypatch):
    """링크를 여는 사람마다 네이버를 새로 부르지 않는다 — 캐시에 담긴 사진만 쓴다."""
    import json

    headers = bearer(login("apple", "share-page-cache")["access_token"])
    place = _create(
        client,
        headers,
        name="연남 카페", region="연남동", category="카페",
        lat=37.5620, lng=126.9250, coord_accuracy="manual",
    )
    key = db.venue_cache_key(db.get_place_any_owner(place["id"]), "photos")
    db.venue_cache_put(
        key,
        "naver",
        "naver-123456",
        json.dumps({"items": [{"url": "https://search.pstatic.net/common/?src=cafe.jpg"}], "total": 1}),
    )
    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    page = client.get(f"/p/{share['slug']}")
    assert page.status_code == 200
    # 앱 카드용 썸네일 크기로 바뀌어 들어간다(`&type=f400_300`).
    assert "search.pstatic.net/common/?src=cafe.jpg" in page.text
    assert 'class="hero hero-empty"' not in page.text
