"""2차 보안·개인정보·기능 점검(2026-12-06) 수정 고정 테스트.

`handoffs/🔍-땅콩-보안-개인정보-기능-워크플로우-2차-심층-점검` 의 재현 항목(C1–C5, H1–H7,
P1–P2, F1/F5/F8, B3)이 다시 열리지 않도록 여기서 한 번에 확인한다.
"""

from __future__ import annotations

import base64

import pytest

from app import auth, db
from app.services import extractor, url_safety

# 1x1 투명 PNG.
PNG = base64.b64encode(
    base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
).decode()


def _save(client, headers, **payload):
    body = {"name": "어니언 성수", "region": "성수동", "category": "카페", **payload}
    response = client.post("/api/places", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _photo(client, place_id, headers, *, caption=None, kind="place"):
    response = client.post(
        f"/api/places/{place_id}/photos",
        json={"data_base64": PNG, "mime": "image/png", "caption": caption, "kind": kind},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["photo"]


# --------------------------------------------------------------------------- #
# C1. SSRF — 서버가 내부망 주소를 열지 않는다
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8000/health",
        "http://localhost/admin",
        "http://10.0.0.5/",
        "http://192.168.0.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/",
        "file:///etc/passwd",
        "ftp://example.com/file",
        "http://user:pass@example.com/",
    ],
)
def test_ssrf_guard_blocks_internal_addresses(url):
    with pytest.raises(url_safety.UnsafeURL):
        url_safety.validate_public_url(url)


def test_ssrf_guard_allows_public_address():
    # 공인 IP 리터럴은 DNS 없이도 통과한다(예: Cloudflare 1.1.1.1).
    assert url_safety.validate_public_url("https://1.1.1.1/path") == "https://1.1.1.1/path"


def test_fetch_page_meta_does_not_fetch_loopback():
    result = extractor.fetch_page_meta("http://127.0.0.1:9/og")
    assert result["ok"] is False
    assert result["reason"] == "unsafe_url"


def test_extract_endpoint_rate_limited(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PLACE_EXTRACT_RATE_LIMIT", "2")
    user = login("apple", "extract-limit")
    headers = bearer(user["access_token"])
    for _ in range(2):
        response = client.post("/api/places/extract", json={"text": "성수동 카페 어니언 방문 후기"}, headers=headers)
        assert response.status_code == 200, response.text
    blocked = client.post("/api/places/extract", json={"text": "성수동 카페 어니언 방문 후기"}, headers=headers)
    assert blocked.status_code == 429, blocked.text


# --------------------------------------------------------------------------- #
# C2. 파티 캘린더 티켓은 액세스 토큰이 아니다
# --------------------------------------------------------------------------- #
def test_calendar_ticket_is_not_a_bearer_access_token(client, login, bearer):
    owner = login("apple", "ticket-owner")
    headers = bearer(owner["access_token"])
    party = client.post("/api/parties", json={"title": "티켓 테스트"}, headers=headers).json()
    detail = client.get(f"/api/parties/{party['invite_code']}", headers=headers).json()
    ticket = detail["calendar_url"].split("t=", 1)[1]

    me = client.get("/api/auth/me", headers=bearer(ticket))
    assert me.status_code == 401, me.text

    places = client.get("/api/places", headers=bearer(ticket))
    assert places.status_code == 401, places.text


# --------------------------------------------------------------------------- #
# C3. 랭킹·1탭 담기에 개인 기록이 실리지 않는다
# --------------------------------------------------------------------------- #
def test_rankings_hide_personal_fields_and_reject_arbitrary_keys(client, login, bearer):
    users = [login("apple", f"rank-{index}") for index in range(3)]
    key = None
    for user in users:
        saved = _save(
            client,
            bearer(user["access_token"]),
            summary="오늘 남자친구랑 성수동 데이트하다가 들른 카페",
            tags=["남친이랑", "브런치"],
            source_url="https://www.instagram.com/p/private-post/",
        )
        key = saved["canonical_place_key"]

    body = client.get("/api/rankings").json()
    item = next(row for row in body["items"] if row["key"] == key)
    for private in ("summary", "tags", "source_url", "place_id"):
        assert private not in item, private
    assert "남자친구" not in str(body)

    # 랭킹에 없던 키는 1탭 담기로 복사할 수 없다.
    me = login("apple", "rank-copier")
    headers = bearer(me["access_token"])
    missing = client.post("/api/rankings/norm:없는가게:성수동/save", headers=headers)
    assert missing.status_code == 404, missing.text

    copied = client.post(f"/api/rankings/{key}/save", headers=headers)
    assert copied.status_code == 201, copied.text
    place = copied.json()["place"]
    assert place["summary"] is None
    assert place["source_url"] is None
    assert place["tags"] == []


# --------------------------------------------------------------------------- #
# C4. 공개 피드·공유·폴더·파티에 캡션 요약·자유 태그가 나가지 않는다
# --------------------------------------------------------------------------- #
def test_public_discovery_uses_neutral_summary(client, login, bearer):
    savers = [login("apple", f"disc-{index}") for index in range(3)]
    key = None
    for user in savers:
        saved = _save(
            client,
            bearer(user["access_token"]),
            summary="오늘 남자친구랑 성수동 데이트하다가 들른 카페",
            tags=["남친이랑", "브런치"],
        )
        key = saved["canonical_place_key"]

    viewer = login("apple", "disc-viewer")
    headers = bearer(viewer["access_token"])
    feed = client.get("/api/discover", headers=headers).json()
    cards = [*feed["hot"], *feed["new"]]
    card = next(row for row in cards if row.get("key") == key)
    assert card["summary"] == "성수동 · 카페"
    assert "남자친구" not in str(feed)
    assert card["tags"] == ["브런치"]


def test_single_place_share_hides_caption_unless_notes_included(client, login, bearer):
    owner = login("apple", "share-summary")
    headers = bearer(owner["access_token"])
    place = _save(client, headers, summary="오늘 남자친구랑 들른 곳", tags=["남친이랑", "브런치"])

    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers)
    assert share.status_code == 201, share.text
    slug = share.json()["slug"]
    shared = client.get(f"/api/shared-places/{slug}").json()
    assert shared["summary"] is None
    assert shared["tags"] == []

    with_notes = client.post(f"/api/places/{place['id']}/share", json={"include_notes": True}, headers=headers)
    shared_notes = client.get(f"/api/shared-places/{with_notes.json()['slug']}").json()
    assert shared_notes["summary"] == "오늘 남자친구랑 들른 곳"


def test_shared_folder_import_does_not_copy_private_caption(client, login, bearer):
    owner = login("apple", "folder-owner")
    headers = bearer(owner["access_token"])
    place = _save(client, headers, summary="사적인 캡션 문장", tags=["남친이랑"], source_url="https://instagram.com/p/x/")
    folder = client.post("/api/folders", json={"title": "성수"}, headers=headers).json()
    client.post(f"/api/folders/{folder['id']}/places", json={"place_ids": [place["id"]]}, headers=headers)
    code = client.post(f"/api/folders/{folder['id']}/share", headers=headers).json()["share_code"]

    other = login("apple", "folder-joiner")
    other_headers = bearer(other["access_token"])
    shared = client.get(f"/api/shared-folders/{code}", headers=other_headers).json()
    item = shared["items"][0]
    assert item["summary"] == "성수동 · 카페"
    assert item["tags"] == []
    assert "ai_summary" in item and item["ai_summary"] is None

    imported = client.post(f"/api/shared-folders/{code}/import", headers=other_headers)
    assert imported.status_code == 200, imported.text
    copied = imported.json()["places"][0]
    assert copied["summary"] is None
    assert copied["source_url"] is None


# --------------------------------------------------------------------------- #
# C5. 파티 갤러리에는 일반 장소 사진만, 설명 없이
# --------------------------------------------------------------------------- #
def test_party_gallery_excludes_visit_photos_and_captions(client, login, bearer):
    owner = login("apple", "party-photo-owner")
    owner_headers = bearer(owner["access_token"])
    place = _save(client, owner_headers, name="사진집 성수")
    place_photo = _photo(client, place["id"], owner_headers, caption="일반 사진 비밀설명")
    _photo(client, place["id"], owner_headers, caption="방문 사진 비밀설명", kind="visit")

    party = client.post("/api/parties", json={"title": "사진 파티"}, headers=owner_headers).json()
    client.post(f"/api/parties/{party['invite_code']}/places", json={"place_id": place["id"]}, headers=owner_headers)

    guest = login("google", "party-photo-guest")
    guest_headers = bearer(guest["access_token"])
    client.post(f"/api/parties/{party['invite_code']}/join", json={}, headers=guest_headers)

    detail = client.get(f"/api/parties/{party['invite_code']}", headers=guest_headers).json()
    assert [photo["id"] for photo in detail["photos"]] == [place_photo["id"]]
    assert "caption" not in detail["photos"][0]
    assert "비밀설명" not in str(detail)
    assert detail["photo_count"] == 1


# --------------------------------------------------------------------------- #
# H1. 계정 삭제는 분석 작업·푸시 기록까지 지운다
# --------------------------------------------------------------------------- #
def test_account_deletion_removes_analysis_jobs_and_push_deliveries(client, login, bearer):
    user = login("apple", "delete-jobs")
    headers = bearer(user["access_token"])
    job = client.post(
        "/api/place-analysis-jobs",
        json={"url": None, "text": "내 개인 캡션 비밀문장", "idempotency_key": "del-1"},
        headers=headers,
    ).json()["job"]
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt, attempts) "
            "VALUES (?, ?, ?, ?, 0)",
            (job["id"], "receipt-1", "push-secret-token", 0),
        )
        conn.commit()

    assert client.delete("/api/auth/me", headers=headers).status_code == 200
    with db.get_conn() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM place_analysis_jobs").fetchone()["n"] == 0
        assert conn.execute("SELECT COUNT(*) AS n FROM analysis_push_deliveries").fetchone()["n"] == 0


# --------------------------------------------------------------------------- #
# H2. 장소를 지우면 1곳 공유 링크도 폐기된다
# --------------------------------------------------------------------------- #
def test_deleting_place_revokes_share_link(client, login, bearer):
    user = login("apple", "delete-share")
    headers = bearer(user["access_token"])
    place = _save(client, headers, note="공유에 포함된 개인메모")
    share = client.post(f"/api/places/{place['id']}/share", json={"include_notes": True}, headers=headers).json()
    assert client.get(f"/api/shared-places/{share['slug']}").status_code == 200

    assert client.delete(f"/api/places/{place['id']}", headers=headers).status_code == 200
    assert client.get(f"/api/shared-places/{share['slug']}").status_code == 404


# --------------------------------------------------------------------------- #
# H3·F8. 폴더 공유 끄기는 기존 편집자 권한을 회수하고, 나가기는 항상 된다
# --------------------------------------------------------------------------- #
def test_unshare_folder_revokes_members_and_leave_works_by_id(client, login, bearer):
    owner = login("apple", "folder-revoke-owner")
    member = login("google", "folder-revoke-member")
    owner_headers = bearer(owner["access_token"])
    member_headers = bearer(member["access_token"])

    folder = client.post("/api/folders", json={"title": "함께 담기"}, headers=owner_headers).json()
    code = client.post(f"/api/folders/{folder['id']}/share", headers=owner_headers).json()["share_code"]
    joined = client.post(f"/api/shared-folders/{code}/join", headers=member_headers)
    assert joined.status_code == 200, joined.text
    assert client.get(f"/api/folders/{folder['id']}", headers=member_headers).status_code == 200

    client.delete(f"/api/folders/{folder['id']}/share", headers=owner_headers)
    assert client.get(f"/api/folders/{folder['id']}", headers=member_headers).status_code == 404
    assert client.patch(
        f"/api/folders/{folder['id']}", json={"title": "몰래 바꾸기"}, headers=member_headers
    ).status_code == 404

    # 공유 중에도 폴더 id 로 나갈 수 있고,
    code = client.post(f"/api/folders/{folder['id']}/share", headers=owner_headers).json()["share_code"]
    client.post(f"/api/shared-folders/{code}/join", headers=member_headers)
    left = client.delete(f"/api/folders/{folder['id']}/leave", headers=member_headers)
    assert left.status_code == 200, left.text
    assert left.json()["left"] is True
    # 공유를 끈 뒤에도 나가기 요청 자체는 실패하지 않는다(이미 회수됐으면 left=False).
    code = client.post(f"/api/folders/{folder['id']}/share", headers=owner_headers).json()["share_code"]
    client.post(f"/api/shared-folders/{code}/join", headers=member_headers)
    client.delete(f"/api/folders/{folder['id']}/share", headers=owner_headers)
    again = client.delete(f"/api/folders/{folder['id']}/leave", headers=member_headers)
    assert again.status_code == 200, again.text
    assert again.json()["left"] is False


# --------------------------------------------------------------------------- #
# H4. 사진 주소는 만료가 있고, 만료된 주소는 다시 열리지 않는다
# --------------------------------------------------------------------------- #
def test_photo_url_ticket_expires(client, login, bearer, monkeypatch):
    user = login("apple", "photo-ttl")
    headers = bearer(user["access_token"])
    place = _save(client, headers, name="사진 만료")
    photo = _photo(client, place["id"], headers)
    assert "e=" in photo["url"] and "s=" in photo["url"]
    assert client.get(photo["url"], headers=headers).status_code == 200

    # 만료 시각을 과거로 바꾸고 서명도 그에 맞추면 열리지 않는다(가짜 서명).
    base, _, query = photo["url"].partition("?")
    parts = dict(part.split("=", 1) for part in query.split("&"))
    expired = client.get(f"{base}?e={int(parts['e']) - 7200}&s={parts['s']}")
    assert expired.status_code == 404


# --------------------------------------------------------------------------- #
# H5. 공유 지도 코멘트 삭제 IDOR 차단
# --------------------------------------------------------------------------- #
def test_comment_delete_requires_matching_collection(client, login, bearer):
    a = login("apple", "comment-a")
    b = login("google", "comment-b")
    a_headers = bearer(a["access_token"])
    b_headers = bearer(b["access_token"])

    place_a = _save(client, a_headers, name="A 장소")
    map_a = client.post("/api/collections", json={"title": "A 지도", "place_ids": [place_a["id"]]}, headers=a_headers).json()

    place_b = _save(client, b_headers, name="B 장소")
    map_b = client.post("/api/collections", json={"title": "B 지도", "place_ids": [place_b["id"]]}, headers=b_headers).json()
    comment = client.post(
        f"/api/collections/{map_b['slug']}/places/{place_b['id']}/comments",
        json={"body": "B 지도 코멘트"},
        headers=b_headers,
    ).json()["comment"]

    attack = client.delete(f"/api/collections/{map_a['slug']}/comments/{comment['id']}", headers=a_headers)
    assert attack.status_code == 404, attack.text
    remaining = client.get(f"/api/collections/{map_b['slug']}", headers=b_headers).json()
    assert remaining["items"][0]["comments"][0]["id"] == comment["id"]


# --------------------------------------------------------------------------- #
# H6. 게스트→로그인 이관이 중복 투표에서 실패하지 않는다
# --------------------------------------------------------------------------- #
def test_guest_link_handles_duplicate_party_vote(client, login, bearer):
    owner = login("apple", "vote-owner")
    owner_headers = bearer(owner["access_token"])
    party = client.post("/api/parties", json={"title": "투표 파티"}, headers=owner_headers).json()
    place = _save(client, owner_headers, name="투표할 곳")
    listed = client.post(
        f"/api/parties/{party['invite_code']}/places", json={"place_id": place["id"]}, headers=owner_headers
    ).json()
    item = next(row for row in listed["items"] if row["name"] == place["name"])

    guest = client.post("/api/auth/guest", json={}).json()
    guest_headers = bearer(guest["access_token"])
    client.post(f"/api/parties/{party['invite_code']}/join", json={}, headers=guest_headers)
    assert client.post(
        f"/api/parties/{party['invite_code']}/places/{item['id']}/vote", json={"liked": True}, headers=guest_headers
    ).status_code == 200

    # 이어 붙일 계정도 같은 후보에 이미 투표해 둔다(PK 충돌 재현).
    target = login("google", "vote-target")
    target_identity = auth.make_dev_identity_token("google", "vote-target")
    client.post(f"/api/parties/{party['invite_code']}/join", json={}, headers=bearer(target["access_token"]))
    assert client.post(
        f"/api/parties/{party['invite_code']}/places/{item['id']}/vote",
        json={"liked": True},
        headers=bearer(target["access_token"]),
    ).status_code == 200

    linked = client.post(
        "/api/auth/link", json={"provider": "google", "id_token": target_identity}, headers=guest_headers
    )
    assert linked.status_code == 200, linked.text


# --------------------------------------------------------------------------- #
# P1·B3. 헬스체크에 DB 호스트를 숨기고, app-ads.txt 를 제공한다
# --------------------------------------------------------------------------- #
def test_health_does_not_leak_db_host(client):
    health = client.get("/api/health").json()
    assert "pooler" not in str(health)
    assert "supabase" not in str(health)


def test_app_ads_txt_is_served(client):
    response = client.get("/app-ads.txt")
    assert response.status_code == 200
    assert response.text.strip() == "google.com, pub-3979420208130919, DIRECT, f08c47fec0942fa0"


# --------------------------------------------------------------------------- #
# F1. 파티 나가기·삭제·후보 빼기·멤버 내보내기
# --------------------------------------------------------------------------- #
def test_party_leave_delete_item_and_kick(client, login, bearer):
    owner = login("apple", "party-owner-f1")
    guest = login("google", "party-guest-f1")
    other = login("google", "party-other-f1")
    owner_headers = bearer(owner["access_token"])
    guest_headers = bearer(guest["access_token"])
    other_headers = bearer(other["access_token"])

    party = client.post("/api/parties", json={"title": "나가기 테스트"}, headers=owner_headers).json()
    code = party["invite_code"]
    client.post(f"/api/parties/{code}/join", json={"display_name": "손님"}, headers=guest_headers)
    client.post(f"/api/parties/{code}/join", json={"display_name": "다른손님"}, headers=other_headers)

    place = _save(client, guest_headers, name="손님이 올린 곳")
    listed = client.post(f"/api/parties/{code}/places", json={"place_id": place["id"]}, headers=guest_headers).json()
    item = next(row for row in listed["items"] if row["name"] == place["name"])

    assert client.delete(f"/api/parties/{code}/items/{item['id']}", headers=other_headers).status_code == 404
    assert client.delete(f"/api/parties/{code}/items/{item['id']}", headers=guest_headers).status_code == 200

    detail = client.get(f"/api/parties/{code}", headers=owner_headers).json()
    target = next(member for member in detail["members"] if member["name"] == "다른손님")
    kicked = client.delete(f"/api/parties/{code}/members/{target['member_id']}", headers=owner_headers)
    assert kicked.status_code == 200, kicked.text
    after = client.get(f"/api/parties/{code}", headers=owner_headers).json()
    assert target["member_id"] not in [member["member_id"] for member in after["members"]]

    assert client.post(f"/api/parties/{code}/leave", headers=owner_headers).status_code == 400
    assert client.post(f"/api/parties/{code}/leave", headers=guest_headers).json()["left"] is True
    # 내보내진 사람의 나가기는 실패하지 않고 left=False 로 돌려준다.
    assert client.post(f"/api/parties/{code}/leave", headers=other_headers).json()["left"] is False

    assert client.delete(f"/api/parties/{code}", headers=guest_headers).status_code == 403
    assert client.delete(f"/api/parties/{code}", headers=owner_headers).status_code == 200
    assert client.get(f"/api/parties/{code}", headers=owner_headers).status_code == 404


# --------------------------------------------------------------------------- #
# F5. 추천코드 7일 패스가 실제 혜택(광고 없음·AI 무제한)을 준다
# --------------------------------------------------------------------------- #
def test_referral_pass_grants_benefits(client, login, bearer):
    inviter = login("apple", "ref-inviter")
    invited = login("google", "ref-invited")
    code = client.get("/api/referrals/me", headers=bearer(inviter["access_token"])).json()["code"]

    applied = client.post("/api/referrals/apply", json={"code": code}, headers=bearer(invited["access_token"]))
    assert applied.status_code == 200, applied.text

    quota = client.get("/api/billing/quota", headers=bearer(invited["access_token"])).json()["quota"]
    assert quota["referral_pass"] is True
    assert quota["ad_free"] is True
    assert quota["unlimited"] is True
    me = client.get("/api/auth/me", headers=bearer(invited["access_token"])).json()
    assert me["user"]["referral_pass"] is True
    assert me["user"]["ad_free"] is True
