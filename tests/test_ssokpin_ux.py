"""땅콩 쏙핀급 UX: 티맵 길찾기 · 방문 사진 · 폴더 색/공동 편집 · 한 게시물 여러 장소."""

from __future__ import annotations

from app.services import map_links, multi_place

PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def _place(client, headers, name="성심당", **extra):
    response = client.post("/api/places", headers=headers, json={"name": name, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def _folder(client, headers, **fields):
    response = client.post("/api/folders", headers=headers, json={"title": "데이트", **fields})
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 1) 티맵 길찾기
# --------------------------------------------------------------------------- #
def test_tmap_route_links_use_lng_lat_and_store_fallback():
    links = map_links.tmap_route_links("성심당 본점", 36.3275, 127.4273)
    assert links is not None
    assert links["app"].startswith("tmap://route?goalx=127.4273&goaly=36.3275")
    assert "goalname=%EC%84%B1%EC%8B%AC%EB%8B%B9%20%EB%B3%B8%EC%A0%90" in links["app"]
    assert links["web"].startswith("https://play.google.com/store/apps/details?id=com.skt.tmap.ku")
    assert links["ios_store"].startswith("https://apps.apple.com/kr/app/id431589174")


def test_route_links_include_three_providers_and_need_coords(client, login, bearer):
    headers = bearer(login()["access_token"])
    place = _place(client, headers, lat=36.3275, lng=127.4273, coord_accuracy="exact")
    links = place["route_links"]
    assert set(links) == {"kakao", "naver", "tmap"}
    assert links["tmap"]["app"].startswith("tmap://route?")
    assert map_links.tmap_route_links("성심당", None, 127.4) is None


# --------------------------------------------------------------------------- #
# 2) 다녀왔어요: 방문 사진 · 방문 날짜
# --------------------------------------------------------------------------- #
def test_visit_photos_are_separate_from_place_photos(client, login, bearer):
    headers = bearer(login()["access_token"])
    place = _place(client, headers)
    place_id = place["id"]
    body = {"data_base64": PNG_B64, "mime": "image/png"}

    normal = client.post(f"/api/places/{place_id}/photos", headers=headers, json=body)
    assert normal.status_code == 201, normal.text
    assert normal.json()["photo_count"] == 1 and normal.json()["visit_photo_count"] == 0

    visit = client.post(f"/api/places/{place_id}/photos", headers=headers, json={**body, "kind": "visit"})
    assert visit.status_code == 201, visit.text
    payload = visit.json()
    assert payload["photo"]["kind"] == "visit"
    assert payload["photo_count"] == 1 and payload["visit_photo_count"] == 1

    saved = client.patch(f"/api/places/{place_id}", headers=headers, json={
        "visited": True, "visited_at": "2026-11-30", "visit_verdict": "love", "visit_note": "팡도르 최고",
    }).json()
    assert saved["visited_at"] == "2026-11-30"
    assert saved["visit_verdict"] == "love" and saved["visit_note"] == "팡도르 최고"
    detail = client.get(f"/api/places/{place_id}", headers=headers).json()
    assert detail["visit_photos"][0]["kind"] == "visit"
    assert detail["photos"][0]["kind"] == "place"

    deleted = client.delete(f"/api/places/{place_id}/photos/{payload['photo']['id']}", headers=headers).json()
    assert deleted["visit_photo_count"] == 0 and deleted["photo_count"] == 1


def test_visit_photo_limit_counts_each_kind(client, login, bearer):
    headers = bearer(login()["access_token"])
    place_id = _place(client, headers)["id"]
    body = {"data_base64": PNG_B64, "mime": "image/png", "caption": None}
    for _ in range(5):
        assert client.post(f"/api/places/{place_id}/photos", headers=headers, json={**body, "kind": "visit"}).status_code == 201
    over = client.post(f"/api/places/{place_id}/photos", headers=headers, json={**body, "kind": "visit"})
    assert over.status_code == 400 and over.json()["error"]["code"] == "photo_limit"
    assert "방문 사진" in over.json()["error"]["message"]
    # 일반 사진은 따로 5장까지.
    assert client.post(f"/api/places/{place_id}/photos", headers=headers, json=body).status_code == 201


# --------------------------------------------------------------------------- #
# 3) 폴더 색 + 공동 편집
# --------------------------------------------------------------------------- #
def test_folder_color_is_saved_and_validated(client, login, bearer):
    headers = bearer(login()["access_token"])
    folder = _folder(client, headers, color="rose")
    assert folder["color"] == "rose" and folder["is_owner"] is True and folder["role"] == "owner"
    changed = client.patch(f"/api/folders/{folder['id']}", headers=headers, json={"color": "sky"}).json()
    assert changed["color"] == "sky"
    assert client.patch(f"/api/folders/{folder['id']}", headers=headers, json={"color": "rainbow"}).status_code == 422


def test_place_carries_first_folder_color_for_map_pins(client, login, bearer):
    headers = bearer(login()["access_token"])
    place = _place(client, headers)
    folder = _folder(client, headers, color="mint", place_ids=[place["id"]])
    listed = {item["id"]: item for item in client.get("/api/places", headers=headers).json()["items"]}
    assert listed[place["id"]]["folder_id"] == folder["id"]
    assert listed[place["id"]]["folder_color"] == "mint"
    detail = client.get(f"/api/places/{place['id']}", headers=headers).json()
    assert detail["folder_color"] == "mint"


def test_shared_folder_join_gives_edit_access(client, login, bearer):
    owner = bearer(login("apple", "folder-owner")["access_token"])
    friend = bearer(login("apple", "folder-friend")["access_token"])
    other = bearer(login("apple", "folder-other")["access_token"])
    mine = _place(client, owner, "주인 카페")
    folder = _folder(client, owner, place_ids=[mine["id"]], color="peach")
    code = client.post(f"/api/folders/{folder['id']}/share", headers=owner).json()["share_code"]

    shared = client.get(f"/api/shared-folders/{code}", headers=friend).json()
    assert shared["joined"] is False and shared["role"] is None
    joined = client.post(f"/api/shared-folders/{code}/join", headers=friend)
    assert joined.status_code == 200, joined.text
    body = joined.json()
    assert body["joined"] is True and body["role"] == "editor" and body["is_owner"] is False
    assert [item["id"] for item in body["items"]] == [mine["id"]]

    # 참여한 폴더는 내 폴더 목록에 함께 나오고, 내 장소를 담을 수 있다.
    friend_place = _place(client, friend, "친구 카페")
    added = client.post(f"/api/folders/{folder['id']}/places", headers=friend, json={"place_id": friend_place["id"]})
    assert added.status_code == 200, added.text
    assert set(added.json()["place_ids"]) == {mine["id"], friend_place["id"]}
    titles = {item["id"]: item for item in client.get("/api/folders", headers=friend).json()["items"]}
    assert titles[folder["id"]]["role"] == "editor"

    # 남의 장소는 메모·방문 기록이 보이지 않는다.
    client.patch(f"/api/places/{mine['id']}", headers=owner, json={
        "visited": True, "visit_note": "주인만 보는 메모", "note": "개인 메모",
    })
    view = client.get(f"/api/folders/{folder['id']}", headers=friend).json()
    mine_view = next(item for item in view["items"] if item["id"] == mine["id"])
    assert mine_view["note"] is None and mine_view["visit_note"] is None
    assert mine_view["editable"] is False
    friend_view = next(item for item in view["items"] if item["id"] == friend_place["id"])
    assert friend_view["id"] == friend_place["id"] and friend_view["editable"] is True

    # 이름·색은 함께 바꿀 수 있지만 공유 코드/삭제는 주인만.
    assert client.patch(f"/api/folders/{folder['id']}", headers=friend, json={"title": "같이 쓰는 폴더"}).json()["title"] == "같이 쓰는 폴더"
    client.patch(f"/api/folders/{folder['id']}", headers=friend, json={"share_code": None})
    assert client.get(f"/api/folders/{folder['id']}", headers=owner).json()["share_code"] == code
    assert client.delete(f"/api/folders/{folder['id']}", headers=friend).status_code == 404

    assert client.post(f"/api/shared-folders/{code}/join", headers=other).json()["role"] == "editor"
    left = client.delete(f"/api/shared-folders/{code}/join", headers=friend)
    assert left.json() == {"left": True, "removed": True}
    assert client.get(f"/api/folders/{folder['id']}", headers=friend).status_code == 404
    assert client.delete(f"/api/shared-folders/{code}/join", headers=owner).status_code == 400


def test_share_text_adds_join_hint(client, login, bearer):
    headers = bearer(login()["access_token"])
    folder = _folder(client, headers)
    share = client.post(f"/api/folders/{folder['id']}/share", headers=headers).json()
    assert "함께 담기" in share["join_text"]
    assert share["share_text"].startswith("땅콩 · ")


# --------------------------------------------------------------------------- #
# 4) 한 게시물에서 여러 장소
# --------------------------------------------------------------------------- #
CAPTION = """대전 당일치기 맛집 리스트
1. 성심당 본점 - 대전 중구 대종로480번길 15
2. 어니언 성수 - 서울 성동구 아차산로9길 8
- 연남동 카페 거리
"""


def test_split_blocks_keeps_numbered_places_only():
    blocks = multi_place.split_blocks(CAPTION)
    assert len(blocks) == 3
    assert blocks[0].startswith("성심당 본점")
    assert "대종로480번길" in blocks[0]
    assert "어니언 성수" in blocks[1]
    assert "연남동" in blocks[2]


def test_extract_many_returns_place_drafts(client, login, bearer):
    headers = bearer(login()["access_token"])
    response = client.post("/api/places/extract-many", headers=headers, json={"text": CAPTION})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["count"] >= 2
    names = [item["draft"]["name"] for item in body["items"]]
    assert "성심당 본점" in names
    assert all(item["draft"]["source_url"] is None for item in body["items"])


def test_extract_many_needs_two_places(client, login, bearer):
    headers = bearer(login()["access_token"])
    body = client.post("/api/places/extract-many", headers=headers, json={"text": "성수동 카페 추천"}).json()
    assert body["count"] <= 1 and body["reason"] == "single"


def test_shared_job_remembers_folder_and_saves_into_it(client, login, bearer):
    headers = bearer(login()["access_token"])
    folder = _folder(client, headers, color="lavender")
    created = client.post("/api/place-analysis-jobs", headers=headers, json={
        "url": "https://www.instagram.com/p/Cabcdef/",
        "idempotency_key": "folder-job-1",
        "manual_save": True,
        "folder_id": folder["id"],
    })
    assert created.status_code == 202, created.text
    job = created.json()["job"]
    assert job["folder_id"] == folder["id"]
    saved = client.post(f"/api/place-analysis-jobs/{job['id']}/save", headers=headers, json={
        "name": "폴더에 바로 담는 카페", "region": "성수동", "category": "카페",
    })
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["folder"]["id"] == folder["id"]
    assert body["place"]["id"] in client.get(f"/api/folders/{folder['id']}", headers=headers).json()["place_ids"]


def test_ios_share_folders_use_extension_credential(client):
    """iOS 공유 확장은 일반 API 토큰이 아니라 공유 전용 토큰으로 폴더 목록을 읽는다."""
    from app import auth, db

    user = db.upsert_user("guest", "ios-folder-tester")
    login = auth.create_access_token(user["id"])["access_token"]
    headers = {"Authorization": f"Bearer {login}"}
    folder = client.post("/api/folders", headers=headers, json={"title": "주말", "color": "rose"}).json()
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration", headers=headers, json={"push_token": None},
    ).json()["credential"]
    extension = {"Authorization": f"Bearer {credential}"}
    listed = client.get("/api/place-analysis-jobs/ios-share/folders", headers=extension)
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    # 2026-12-21: 시트의 'N개 장소'·'최근' 표시를 위해 장소 수·수정 시각·소유 여부를 함께 준다.
    assert len(items) == 1
    assert {key: items[0][key] for key in ("id", "title", "emoji", "color", "place_count", "is_owner")} == {
        "id": folder["id"], "title": "주말", "emoji": None, "color": "rose", "place_count": 0, "is_owner": True,
    }
    assert items[0]["updated_at"]
    assert client.get("/api/place-analysis-jobs/ios-share/folders").status_code == 401
