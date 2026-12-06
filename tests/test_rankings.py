"""랭킹(#8): 집계·표본 가드·1탭 담기·개인정보 경계.

집계 키는 `canonical_place_key`(`kakao:{id}` / `naver:{id}` / `norm:{이름}:{지역}`)다.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from app import db

KAKAO_URL = "http://place.map.kakao.com/1234567"


def _save(client, headers, **payload):
    body = {"name": "같은 가게", "region": "성수동", "category": "카페", **payload}
    # 랭킹은 "같은 곳을 여러 번 저장한 기록"까지 세는지 확인하는 테스트라 중복 검사를 건너뛴다.
    response = client.post("/api/places", params={"allow_duplicate": "true"}, json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _rank_by_key(body: dict, key: str) -> dict:
    for item in body["items"]:
        if item["key"] == key:
            return item
    raise AssertionError(f"{key} not in rankings: {[item['key'] for item in body['items']]}")


# --------------------------------------------------------------------------- #
# 응답 스키마
# --------------------------------------------------------------------------- #
def test_ranking_item_has_place_info_and_no_identifiers(client, login, bearer):
    users = [login("apple", f"me-{index}") for index in range(3)]
    for user in users:
        _save(client, bearer(user["access_token"]), source_url=KAKAO_URL, menus=[{"name": "팡도르", "price": 7000}])

    body = client.get("/api/rankings").json()
    item = _rank_by_key(body, "kakao:1234567")

    for field in ("name", "region", "address", "category", "lat", "lng", "menus"):
        assert field in item, field
    # 대표 저장자의 개인 기록(캡션 요약·자유 태그·원문 링크·장소 id)은 랭킹 카드에 넣지 않는다(C3).
    for private in ("summary", "tags", "source_url", "place_id"):
        assert private not in item, private
    assert item["menus"][0]["name"] == "팡도르"
    assert item["has_coords"] in (True, False)
    assert item["sponsored"] is False
    assert item["already_saved"] is False
    assert item["my_place_id"] is None
    assert body["min_users"] == 0  # 테스트 환경(conftest)에서는 가드를 끈다
    assert body["empty"] is False

    # 저장자 식별자는 응답 어디에도 없다.
    dumped = str(body)
    for identifier in ("owner_id", "user_id", "email", "us_", "display_name"):
        assert identifier not in dumped, identifier
    for user in users:
        assert user["user"]["id"] not in dumped


def test_rankings_sort_by_save_count_then_user_count(client, login, bearer):
    # 저장 수가 같으면(3건) 저장자가 많은 쪽이 위로 온다.
    heavy = login("apple", "heavy")
    for _ in range(3):
        _save(client, bearer(heavy["access_token"]), source_url="http://place.map.kakao.com/111")
    for index in range(3):
        user = login("apple", f"wide-{index}")
        _save(client, bearer(user["access_token"]), source_url=KAKAO_URL)

    body = client.get("/api/rankings").json()
    assert [item["key"] for item in body["items"]] == ["kakao:1234567", "kakao:111"]
    assert body["items"][0]["save_count"] == 3 and body["items"][0]["user_count"] == 3
    assert body["items"][1]["save_count"] == 3 and body["items"][1]["user_count"] == 1
    assert [item["rank"] for item in body["items"]] == [1, 2]


def test_anonymous_saves_count_in_save_count_only(client, login, bearer):
    user = login()
    _save(client, bearer(user["access_token"]), source_url=KAKAO_URL)
    _save(client, {}, source_url=KAKAO_URL)  # 익명 저장은 user_count에 들어가지 않는다.

    item = _rank_by_key(client.get("/api/rankings").json(), "kakao:1234567")
    assert item["save_count"] == 2
    assert item["user_count"] == 1


# --------------------------------------------------------------------------- #
# 필터·기간·추이
# --------------------------------------------------------------------------- #
def test_period_region_category_filters_and_trend(client, login, bearer):
    user = login()
    headers = bearer(user["access_token"])
    current = _save(client, headers, name="성수 카페", source_url=KAKAO_URL)
    _save(client, headers, name="연남 식당", region="연남동", category="맛집", source_url="http://place.map.kakao.com/555")

    previous_start = (datetime.now(db.KST) - timedelta(days=10)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        # 지난 주(8~14일 전)에 저장된 것으로 돌린다 → 이번 주 집계에는 안 들어가고 trend에만 반영.
        conn.execute("UPDATE places SET created_at = ? WHERE id = ?", (previous_start, current["id"]))
    db.clear_ranking_cache()

    week = client.get("/api/rankings", params={"period": "week"}).json()
    assert {item["name"] for item in week["items"]} == {"연남 식당"}
    # 이번 주 저장이 없으니 항목 자체가 없다(추이만 있는 항목은 노출하지 않는다).
    assert all(item["name"] != "성수 카페" for item in week["items"])

    by_region = client.get("/api/rankings", params={"region": "성수동"}).json()
    assert {item["name"] for item in by_region["items"]} == {"성수 카페"}
    assert by_region["items"][0]["trend"] is None  # period=all에는 비교 구간이 없다.

    by_category = client.get("/api/rankings", params={"category": "맛집"}).json()
    assert {item["name"] for item in by_category["items"]} == {"연남 식당"}

    everything = client.get("/api/rankings", params={"period": "all"}).json()
    assert len(everything["items"]) == 2


def test_trend_compares_previous_window(client, login, bearer):
    user = login()
    headers = bearer(user["access_token"])
    place = _save(client, headers, source_url=KAKAO_URL)

    now = datetime.now(db.KST)
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE places SET created_at = ? WHERE id = ?",
            ((now - timedelta(days=9)).isoformat(timespec="seconds"), place["id"]),
        )
    # 이번 주 저장 1건 추가 → 이번 주 1, 지난 주 1, 변화 0
    _save(client, headers, source_url=KAKAO_URL)
    db.clear_ranking_cache()

    item = _rank_by_key(client.get("/api/rankings", params={"period": "week"}).json(), "kakao:1234567")
    assert item["save_count"] == 1
    assert item["trend"] == {"previous_save_count": 1, "change": 0}


def test_rankings_rejects_invalid_category_and_period(client):
    assert client.get("/api/rankings", params={"category": "한식"}).status_code == 400
    assert client.get("/api/rankings", params={"period": "year"}).status_code == 422


# --------------------------------------------------------------------------- #
# 표본 가드
# --------------------------------------------------------------------------- #
def test_min_users_guard_hides_thin_rankings(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PINMAP_RANKING_MIN_USERS", "3")
    for index in range(2):
        user = login("apple", f"thin-{index}")
        _save(client, bearer(user["access_token"]), source_url=KAKAO_URL)
    db.clear_ranking_cache()

    body = client.get("/api/rankings").json()
    assert body["items"] == []
    assert body["empty"] is True
    assert body["message"]
    assert body["min_users"] == 3

    third = login("apple", "thin-2")
    _save(client, bearer(third["access_token"]), source_url=KAKAO_URL)
    db.clear_ranking_cache()

    body = client.get("/api/rankings").json()
    assert body["empty"] is False
    assert _rank_by_key(body, "kakao:1234567")["user_count"] == 3


def test_min_users_default_is_three(client, monkeypatch):
    monkeypatch.delenv("PINMAP_RANKING_MIN_USERS", raising=False)
    body = client.get("/api/rankings").json()
    assert body["min_users"] == 3


def test_rankings_exclude_samples_and_use_cache_generation(client):
    assert client.get("/api/rankings").json()["items"] == []  # 샘플 4곳은 순위에 없다.

    created = client.post("/api/places", json={"name": "새 카페", "region": "합정동", "category": "카페"}).json()
    body = client.get("/api/rankings").json()
    assert [item["name"] for item in body["items"]] == ["새 카페"]

    client.delete(f"/api/places/{created['id']}")
    assert client.get("/api/rankings").json()["items"] == []


# --------------------------------------------------------------------------- #
# 1탭 담기
# --------------------------------------------------------------------------- #
def test_save_from_ranking_is_idempotent(client, login, bearer):
    owner = login("apple", "owner")
    _save(client, bearer(owner["access_token"]), source_url=KAKAO_URL, address="서울 성동구 아차산로9길 8")

    me = login("apple", "me")
    headers = bearer(me["access_token"])

    first = client.post("/api/rankings/kakao:1234567/save", headers=headers)
    assert first.status_code == 201, first.text
    body = first.json()
    assert body["created"] is True
    assert body["place"]["name"] == "같은 가게"
    assert body["place"]["status"] == "before"
    assert body["place"]["address"] == "서울 성동구 아차산로9길 8"
    # 1탭 담기는 개인 기록을 복사하지 않는다(원문 링크·캡션 요약·자유 태그, C3).
    assert body["place"]["source_url"] is None
    assert body["place"]["summary"] is None
    assert body["place"]["tags"] == []
    assert "owner_id" not in body["place"]

    second = client.post("/api/rankings/kakao:1234567/save", headers=headers)
    assert second.status_code == 200, second.text
    assert second.json()["created"] is False
    assert second.json()["place"]["id"] == body["place"]["id"]

    mine = client.get("/api/places", headers=headers).json()
    assert [place["name"] for place in mine["items"]] == ["같은 가게"]

    ranking = _rank_by_key(client.get("/api/rankings", headers=headers).json(), "kakao:1234567")
    assert ranking["already_saved"] is True
    assert ranking["my_place_id"] == body["place"]["id"]


def test_save_from_ranking_body_form(client, login, bearer):
    owner = login("apple", "owner2")
    _save(client, bearer(owner["access_token"]), source_url="http://map.naver.com/p/entry/place/9876543")
    me = login("apple", "me2")

    response = client.post(
        "/api/rankings/save", json={"key": "naver:9876543"}, headers=bearer(me["access_token"])
    )
    assert response.status_code == 201, response.text
    assert response.json()["created"] is True
    assert response.json()["place"]["name"] == "같은 가게"


def test_save_from_ranking_anonymous_scope(client, login, bearer):
    """로그인 없이(로컬 체험 범위) 담아도 내 목록(익명 범위)에만 들어간다."""
    owner = login("apple", "anon-owner")
    _save(client, bearer(owner["access_token"]), source_url=KAKAO_URL)

    response = client.post("/api/rankings/kakao:1234567/save")
    assert response.status_code == 201, response.text
    names = [place["name"] for place in client.get("/api/places").json()["items"]]
    assert names.count("같은 가게") == 1  # 익명 범위에는 복사본 1곳만
    # 원본 소유자의 지도에도 그대로 한 곳뿐이다.
    mine = client.get("/api/places", headers=bearer(owner["access_token"])).json()
    assert [place["name"] for place in mine["items"]] == ["같은 가게"]


def test_save_from_ranking_unknown_key(client):
    assert client.post("/api/rankings/kakao:000/save").status_code == 404
    assert client.post("/api/rankings/save", json={}).status_code == 422
