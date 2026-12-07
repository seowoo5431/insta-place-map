"""공유 지도·코스(#11): 생성·공개 열람·OG 미리보기·중복 없는 통째로 담기·개인정보 경계."""

from __future__ import annotations

import re

from app import db

SLUG_PATTERN = re.compile(r"^[23456789abcdefghjkmnpqrstuvwxyz]{8}$")


def _save(client, headers=None, **payload):
    body = {"name": "어니언 성수", "region": "성수동", "category": "카페", **payload}
    response = client.post("/api/places", json=body, headers=headers or {})
    assert response.status_code == 201, response.text
    return response.json()


def _share(client, headers=None, **payload):
    response = client.post("/api/collections", json={"title": "성수동 데이트 코스", **payload}, headers=headers or {})
    return response


# --------------------------------------------------------------------------- #
# 생성·목록
# --------------------------------------------------------------------------- #
def test_create_collection_from_whole_map(client, login, bearer):
    user = login("apple", "sharer")
    headers = bearer(user["access_token"])
    _save(client, headers, name="어니언 성수", tags=["데이트"])
    _save(client, headers, name="익선동 온천집", region="익선동", category="맛집")

    response = _share(client, headers)
    assert response.status_code == 201, response.text
    body = response.json()

    assert SLUG_PATTERN.match(body["slug"]), body["slug"]
    assert body["title"] == "성수동 데이트 코스"
    assert body["place_count"] == 2
    assert len(body["items"]) == 2
    # 만든 사람의 지도에는 이미 있으니 미리보기에서도 담긴 상태로 보인다.
    assert all(item["already_saved"] for item in body["items"])
    assert body["url"] == f"/m/{body['slug']}"
    assert body["share_url"] == f"http://testserver/m/{body['slug']}"
    assert body["deep_link"] == f"pinmap://m/{body['slug']}"
    # 지역을 안 줬지만 장소가 두 동네라 대표 지역은 비운다.
    assert body["region"] is None
    assert body["view_count"] == 0 and body["clone_count"] == 0

    listing = client.get("/api/collections", headers=headers).json()
    assert listing["total"] == 1
    assert listing["items"][0]["slug"] == body["slug"]
    assert listing["items"][0]["place_count"] == 2


def test_create_collection_infers_region_and_accepts_description(client, login, bearer):
    headers = bearer(login("apple", "one-region")["access_token"])
    _save(client, headers, name="카페 A")
    _save(client, headers, name="카페 B", category="카페")

    body = _share(client, headers, description="성수 골목 카페만 모았어요").json()
    assert body["region"] == "성수동"
    assert body["description"] == "성수 골목 카페만 모았어요"


def test_selected_place_ids_course(client, login, bearer):
    headers = bearer(login("apple", "picker")["access_token"])
    first = _save(client, headers, name="첫 번째")
    _save(client, headers, name="두 번째")
    _save(client, headers, name="세 번째")

    body = _share(client, headers, title="한 곳만", place_ids=[first["id"]]).json()
    assert body["place_count"] == 1
    assert [item["name"] for item in body["items"]] == ["첫 번째"]


def test_region_and_tag_filters(client, login, bearer):
    headers = bearer(login("apple", "filter")["access_token"])
    _save(client, headers, name="성수 카페", tags=["데이트"])
    _save(client, headers, name="성수 식당", category="맛집", tags=["혼밥"])
    _save(client, headers, name="연남 카페", region="연남동", tags=["데이트"])

    by_region = _share(client, headers, region="성수동").json()
    assert {item["name"] for item in by_region["items"]} == {"성수 카페", "성수 식당"}

    by_tag = _share(client, headers, tag="데이트").json()
    assert {item["name"] for item in by_tag["items"]} == {"성수 카페", "연남 카페"}

    by_category = _share(client, headers, category="맛집").json()
    assert [item["name"] for item in by_category["items"]] == ["성수 식당"]


def test_empty_collection_is_rejected(client, login, bearer):
    headers = bearer(login("apple", "empty")["access_token"])
    assert _share(client, headers).status_code == 400  # 저장한 장소가 없다
    _save(client, headers, name="성수 카페")

    other = bearer(login("apple", "other")["access_token"])
    foreign = _save(client, other, name="남의 카페")
    response = _share(client, headers, place_ids=[foreign["id"]])
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "empty_collection"


def test_validation_of_title_and_tag(client, login, bearer):
    headers = bearer(login("apple", "validation")["access_token"])
    _save(client, headers, name="성수 카페")

    assert client.post("/api/collections", json={"title": "   "}, headers=headers).status_code == 422
    assert client.post("/api/collections", json={"title": "x" * 61}, headers=headers).status_code == 422
    # 자유 태그: 사전 밖의 말도 공유 코스의 필터로 쓸 수 있다(빈 값·너무 긴 값만 422).
    assert client.post("/api/collections", json={"title": "코스", "tag": "없는태그"}, headers=headers).status_code in (201, 400)
    assert client.post("/api/collections", json={"title": "코스", "tag": "가" * 13}, headers=headers).status_code == 422


# --------------------------------------------------------------------------- #
# 공개 열람·개인정보 경계
# --------------------------------------------------------------------------- #
def test_public_view_without_login_and_no_identifiers(client, login, bearer):
    owner = login("apple", "owner", email="owner@example.com", name="서우")
    headers = bearer(owner["access_token"])
    place = _save(client, headers, name="어니언 성수", note="웨이팅 30분", rating=5, menus=[{"name": "팡도르", "price": 7000}])
    slug = _share(client, headers).json()["slug"]

    response = client.get(f"/api/collections/{slug}")  # 토큰 없이
    assert response.status_code == 200, response.text
    body = response.json()

    assert body["title"] == "성수동 데이트 코스"
    assert body["place_count"] == 1
    item = body["items"][0]
    assert item["name"] == "어니언 성수"
    assert item["menus"][0]["name"] == "팡도르"
    assert item["has_coords"] in (True, False)
    assert item["already_saved"] is False and item["my_place_id"] is None
    # 메모·별점은 기본으로 공유하지 않는다.
    assert item["note"] is None and item["rating"] is None
    assert body["view_count"] == 1

    dumped = str(body)
    for identifier in ("owner_id", "us_", "owner@example.com", "서우", "display_name"):
        assert identifier not in dumped, identifier

    # 같은 기기(같은 viewer_key)가 다시 열어도 하루 한 번만 센다(앱의 30초 폴링으로 부풀지 않게).
    assert client.get(f"/api/collections/{slug}", params={"viewer_key": "v_first"}).json()["view_count"] == 2
    assert client.get(f"/api/collections/{slug}", params={"viewer_key": "v_first"}).json()["view_count"] == 2
    # 다른 사람이 열면 한 번 더 센다.
    assert client.get(f"/api/collections/{slug}", params={"viewer_key": "v_second"}).json()["view_count"] == 3

    # 소유자가 자기 링크를 미리 볼 때는 열람 수를 올리지 않는다.
    assert client.get(f"/api/collections/{slug}", headers=headers).json()["view_count"] == 3
    # 담긴 상태는 요청자마다 다르다.
    assert client.get(f"/api/collections/{slug}", headers=headers).json()["items"][0]["already_saved"] is True
    assert place["id"]


def test_public_view_works_when_login_is_required(client, login, bearer, monkeypatch):
    """공유 링크는 로그인 필수가 켜진 배포에서도 열려야 한다(미리보기·열람)."""
    headers = bearer(login("apple", "gated")["access_token"])
    _save(client, headers, name="성수 카페")
    slug = _share(client, headers).json()["slug"]

    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    anonymous = client.get(f"/api/collections/{slug}")
    assert anonymous.status_code == 200, anonymous.text
    assert client.get(f"/m/{slug}").status_code == 200
    # 담기는 내 지도에 들어가는 일이라 로그인을 요구한다.
    assert client.post(f"/api/collections/{slug}/clone").status_code == 401


def test_include_notes_is_opt_in(client, login, bearer):
    headers = bearer(login("apple", "notes")["access_token"])
    _save(client, headers, name="어니언 성수", note="오픈런 추천", rating=5)

    quiet = _share(client, headers, title="메모 비공개").json()
    assert quiet["items"][0]["note"] is None and quiet["items"][0]["rating"] is None

    loud = _share(client, headers, title="메모 공개", include_notes=True).json()
    assert loud["items"][0]["note"] == "오픈런 추천"
    assert loud["items"][0]["rating"] == 5
    assert loud["include_notes"] is True
    # 열람 응답에서도 같은 규칙이 적용된다.
    public = client.get(f"/api/collections/{loud['slug']}").json()
    assert public["items"][0]["note"] == "오픈런 추천"


# --------------------------------------------------------------------------- #
# 웹 미리보기(OG)
# --------------------------------------------------------------------------- #
def test_share_page_has_open_graph_meta(client, login, bearer):
    headers = bearer(login("apple", "og")["access_token"])
    _save(client, headers, name="어니언 성수", region="성수동")
    _save(client, headers, name="익선동 온천집", region="성수동", category="맛집")
    body = _share(client, headers, title="성수동 데이트 코스").json()

    page = client.get(f"/m/{body['slug']}")
    assert page.status_code == 200
    assert page.headers["content-type"].startswith("text/html")
    html = page.text

    assert '<meta property="og:title" content="성수동 데이트 코스 · 2곳" />' in html
    assert 'property="og:description"' in html
    assert "장소 2곳" in html and "어니언 성수" in html
    # 3단계 #22: 코스마다 다른 동적 카드 주소가 들어간다(그리지 못하면 서버가 정적 카드로 넘긴다).
    assert 'property="og:image" content="http://testserver/og/collection/' in html
    assert 'property="og:url" content="http://testserver/m/' + body["slug"] + '"' in html
    assert '<meta name="twitter:card" content="summary_large_image" />' in html
    assert 'property="og:type" content="website"' in html
    # 페이지 안에 "통째로 담기" 버튼과 앱 딥링크가 있다.
    assert "통째로 내 지도에 담기" in html
    assert f'href="pinmap://m/{body["slug"]}"' in html
    # 셰어의 계정 정보는 페이지 어디에도 없다.
    assert "owner_id" not in html and "us_" not in html


def test_share_page_tells_viewer_when_host_added_places(client, login, bearer):
    """링크만 받은 사람도 '호스트가 N곳 더 담았어요'로 갱신을 안다(#13)."""
    headers = bearer(login("apple", "fresh")["access_token"])
    _save(client, headers, name="성수 카페")
    body = _share(client, headers, title="갱신되는 코스").json()

    html = client.get(f"/m/{body['slug']}").text
    assert 'id="freshNote"' in html
    assert "호스트가 " in html and "곳을 더 담았어요" in html
    # 지난 방문 때 본 장소 id와 비교한다(기기 저장소, 계정 정보 없음).
    assert "ttangkong.share." in html and "localStorage" in html
    # 앱이 없는 방문자는 웹 전용 게스트 담기를 쓴다(#13).
    assert "/web-clone" in html and "webToken" in html
    assert "30000" in html, "열어 둔 동안에도 갱신을 확인해야 한다"
    # 방문 기록은 브라우저에만 둔다(서버로 id 목록을 보내지 않는 GET).
    assert "/api/collections/' + encodeURIComponent(slug)" in html
    assert "us_" not in html


def test_missing_and_revoked_links_return_404(client, login, bearer):
    assert client.get("/api/collections/zzzzzzzz").status_code == 404
    missing_page = client.get("/m/zzzzzzzz")
    assert missing_page.status_code == 404
    assert "공유 링크를 찾을 수 없어요" in missing_page.text

    headers = bearer(login("apple", "revoke")["access_token"])
    _save(client, headers, name="성수 카페")
    slug = _share(client, headers).json()["slug"]

    assert client.delete(f"/api/collections/{slug}", headers=headers).status_code == 200
    assert client.get(f"/api/collections/{slug}").status_code == 404
    assert client.get(f"/m/{slug}").status_code == 404


# --------------------------------------------------------------------------- #
# 통째로 내 지도에 담기
# --------------------------------------------------------------------------- #
def test_clone_copies_all_places_once(client, login, bearer):
    owner = login("apple", "clone-owner")
    owner_headers = bearer(owner["access_token"])
    _save(client, owner_headers, name="어니언 성수", source_url="http://place.map.kakao.com/111", menus=[{"name": "팡도르", "price": 7000}])
    _save(client, owner_headers, name="익선동 온천집", region="익선동", category="맛집", note="웨이팅 30분")
    slug = _share(client, owner_headers).json()["slug"]

    me = login("apple", "clone-me")
    my_headers = bearer(me["access_token"])

    first = client.post(f"/api/collections/{slug}/clone", headers=my_headers)
    assert first.status_code == 200, first.text
    assert first.json()["created_count"] == 2
    assert first.json()["skipped_count"] == 0
    assert first.json()["message"] == "2곳을 내 지도에 담았어요"

    mine = client.get("/api/places", headers=my_headers).json()
    assert {place["name"] for place in mine["items"]} == {"어니언 성수", "익선동 온천집"}
    cloned = next(place for place in mine["items"] if place["name"] == "어니언 성수")
    assert cloned["menus"][0]["name"] == "팡도르"
    assert cloned["status"] == "before"
    assert cloned["canonical_place_key"] == "kakao:111"
    # 기본은 메모 비공개 → 담을 때도 메모를 가져오지 않는다.
    assert next(place for place in mine["items"] if place["name"] == "익선동 온천집")["note"] is None
    assert "owner_id" not in cloned

    # 같은 링크를 다시 담아도 중복이 생기지 않는다(멱등).
    second = client.post(f"/api/collections/{slug}/clone", headers=my_headers)
    assert second.status_code == 200
    assert second.json()["created_count"] == 0
    assert second.json()["skipped_count"] == 2
    assert second.json()["message"] == "이미 내 지도에 모두 있어요 (2곳)"
    assert len(client.get("/api/places", headers=my_headers).json()["items"]) == 2

    # 원본 소유자의 지도도 그대로다.
    assert len(client.get("/api/places", headers=owner_headers).json()["items"]) == 2
    # 담긴 횟수는 실제로 담아 간 1번만 센다(두 번째는 아무것도 담기지 않았다).
    assert client.get(f"/api/collections/{slug}").json()["clone_count"] == 1


def test_clone_skips_places_already_in_my_map(client, login, bearer):
    owner_headers = bearer(login("apple", "dedupe-owner")["access_token"])
    _save(client, owner_headers, name="어니언 성수", source_url="http://place.map.kakao.com/222")
    _save(client, owner_headers, name="익선동 온천집", region="익선동", category="맛집")
    slug = _share(client, owner_headers).json()["slug"]

    my_headers = bearer(login("apple", "dedupe-me")["access_token"])
    # 같은 가게를 이미 다른 링크로 저장해 둔 상태(canonical key가 같다).
    _save(client, my_headers, name="어니언 성수", source_url="http://place.map.kakao.com/222")

    body = client.post(f"/api/collections/{slug}/clone", headers=my_headers).json()
    assert body["created_count"] == 1
    assert body["skipped_count"] == 1
    names = [place["name"] for place in client.get("/api/places", headers=my_headers).json()["items"]]
    assert names.count("어니언 성수") == 1


def test_clone_keeps_notes_when_sharer_allowed_them(client, login, bearer):
    owner_headers = bearer(login("apple", "note-owner")["access_token"])
    _save(client, owner_headers, name="어니언 성수", note="오픈런 추천", rating=4)
    slug = _share(client, owner_headers, include_notes=True).json()["slug"]

    my_headers = bearer(login("apple", "note-me")["access_token"])
    assert client.post(f"/api/collections/{slug}/clone", headers=my_headers).json()["created_count"] == 1
    mine = client.get("/api/places", headers=my_headers).json()["items"][0]
    assert mine["note"] == "오픈런 추천"
    assert mine["rating"] == 4


def test_clone_unknown_slug_is_404(client, login, bearer):
    headers = bearer(login("apple", "clone-404")["access_token"])
    assert client.post("/api/collections/nosuchcode/clone", headers=headers).status_code == 404


# --------------------------------------------------------------------------- #
# 소유자만 폐기·계정 삭제 시 폐기
# --------------------------------------------------------------------------- #
def test_only_owner_can_delete(client, login, bearer):
    owner_headers = bearer(login("apple", "del-owner")["access_token"])
    _save(client, owner_headers, name="성수 카페")
    slug = _share(client, owner_headers).json()["slug"]

    other_headers = bearer(login("apple", "del-other")["access_token"])
    assert client.delete(f"/api/collections/{slug}", headers=other_headers).status_code == 404
    assert client.delete(f"/api/collections/{slug}").status_code == 404
    assert client.get(f"/api/collections/{slug}").status_code == 200  # 아직 살아 있다

    assert client.delete(f"/api/collections/{slug}", headers=owner_headers).json() == {"deleted": True, "slug": slug}


def test_account_deletion_revokes_shared_links(client, login, bearer):
    user = login("apple", "bye")
    headers = bearer(user["access_token"])
    _save(client, headers, name="성수 카페")
    slug = _share(client, headers).json()["slug"]

    removed = client.delete("/api/auth/me", headers=headers)
    assert removed.status_code == 200, removed.text
    assert removed.json()["collections_deleted"] == 1
    assert client.get(f"/api/collections/{slug}").status_code == 404


def test_slug_is_hard_to_guess(client, login, bearer):
    """공유 코드는 순서·id가 아니라 무작위다(링크를 모르면 열 수 없다)."""
    headers = bearer(login("apple", "guess")["access_token"])
    _save(client, headers, name="성수 카페")
    slugs = {_share(client, headers).json()["slug"] for _ in range(5)}
    assert len(slugs) == 5
    assert all(SLUG_PATTERN.match(slug) for slug in slugs)
    assert not any(slug.startswith("sc_") for slug in slugs)


def test_shared_place_ids_are_owner_scoped(client, login, bearer):
    """공유 코드로 남의 장소 id를 끼워 넣을 수 없다(생성 시 소유자 범위 확인)."""
    other = login("apple", "scoped-other", email="other@example.com")
    foreign = _save(client, bearer(other["access_token"]), name="남의 카페", region="성수동")

    mine = bearer(login("apple", "scoped-me")["access_token"])
    _save(client, mine, name="내 카페", region="성수동")
    response = _share(client, mine, place_ids=[foreign["id"]])
    assert response.status_code == 400

    body = _share(client, mine).json()
    assert [item["name"] for item in body["items"]] == ["내 카페"]
    assert db.get_place(foreign["id"], owner_id=other["user"]["id"]) is not None


def test_samples_are_not_shared(client):
    """데모 시드(샘플)는 공유 목록에 넣지 않는다(가짜 장소가 링크로 퍼지지 않게)."""
    assert client.get("/api/places").json()["total"] == 4  # 익명 범위에는 샘플 4곳뿐
    response = client.post("/api/collections", json={"title": "샘플 지도"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "empty_collection"
