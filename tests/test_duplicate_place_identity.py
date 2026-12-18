"""같은 영상 링크 하나에서 서로 다른 가게를 담아도 각각 핀이 남는다.

`source_url`(인스타 릴스·유튜브 링크)은 "어디서 저장했는지"를 남기는 값이다. 한 영상에
서로 다른 가게 두 곳이 나올 수 있으므로, 링크가 같다는 것만으로는 같은 가게가 아니다.
중복은 장소 id(`kakao:`/`naver:`, `provider_place_id`)나 이름·주소가 실제로 같을 때만 본다.

서버 API 수준(`POST /api/places/batch` → 지도 목록·폴더)에서 확인한다.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from threading import Barrier
from unittest.mock import Mock

import pytest

from app import db

VIDEO_URL = "https://www.instagram.com/reel/dup-fix-video/"

PLACE_A = {
    "name": "성수 모퉁이 카페",
    "region": "성수동",
    "address": "서울 성동구 연무장길 10",
    "category": "카페",
    "lat": 37.5445,
    "lng": 127.0557,
    "coord_accuracy": "exact",
    "source_url": VIDEO_URL,
    "source_platform": "instagram",
}

PLACE_B = {
    "name": "성수 차분 카페",
    "region": "성수동",
    "address": "서울 성동구 연무장길 45",
    "category": "카페",
    "lat": 37.5452,
    "lng": 127.0572,
    "coord_accuracy": "exact",
    "source_url": VIDEO_URL,
    "source_platform": "instagram",
}


def _batch(client, headers, places: list[dict], **kwargs):
    payload = {"items": [{"place": place} for place in places], **kwargs}
    response = client.post("/api/places/batch", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _saved_places(client, headers) -> list[dict]:
    return client.get("/api/places", headers=headers, params={"limit": 50}).json()["items"]


def _saved_count(client, headers) -> int:
    return client.get("/api/places", headers=headers, params={"count_only": "true"}).json()["matched"]


def test_partial_duplicate_batch_keeps_the_other_shop(client, login, bearer):
    headers = bearer(login()["access_token"])
    first = client.post("/api/places", headers=headers, json=PLACE_A)
    assert first.status_code == 201
    result = _batch(client, headers, [PLACE_A, PLACE_B], skip_existing=True)
    assert result["failed_count"] == 0
    assert result["count"] == result["skipped_count"] == 1
    assert result["skipped"][0]["index"] == 0
    assert result["skipped"][0]["place_id"] == first.json()["id"]
    assert result["created"][0]["name"] == PLACE_B["name"]
    assert _saved_count(client, headers) == 2


def test_missing_postgres_owner_stops_before_lookup(monkeypatch):
    conn = Mock(dialect="postgres")
    conn.execute.return_value.fetchone.return_value = None
    monkeypatch.setattr(db, "get_conn", lambda: nullcontext(conn))
    with pytest.raises(db.PlaceOwnerMissing):
        db.create_place_once(PLACE_A, "missing")
    conn.execute.assert_called_once_with("SELECT id FROM users WHERE id = ? FOR UPDATE", ("missing",))


def test_missing_owner_does_not_create_an_anonymous_pin(client, login, bearer, monkeypatch):
    headers = bearer(login()["access_token"])
    monkeypatch.setattr(db, "create_place_once", Mock(side_effect=db.PlaceOwnerMissing))
    response = client.post("/api/places", headers=headers, json=PLACE_A)
    assert response.status_code == 401
    result = _batch(client, headers, [PLACE_A], skip_existing=True)
    assert result["failed"][0]["code"] == "unauthorized"
    assert result["count"] == _saved_count(client, headers) == 0


@pytest.mark.parametrize("paths", [("single", "single"), ("batch", "batch"), ("single", "batch")])
def test_concurrent_saves_return_one_pin(client, login, bearer, paths):
    headers = bearer(login()["access_token"])
    ready = Barrier(2)

    def submit(path):
        ready.wait(timeout=10)
        if path == "batch":
            body = _batch(client, headers, [PLACE_A], skip_existing=True)
            if body["created"]:
                return body["created"][0]["id"], False
            return body["skipped"][0]["place_id"], True
        response = client.post("/api/places", headers=headers, json=PLACE_A)
        assert response.status_code in (200, 201)
        body = response.json()
        assert body["duplicate"] == (response.status_code == 200)
        return body["id"], body["duplicate"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(submit, paths)
    assert first[0] == second[0]
    assert first[1] != second[1]
    assert _saved_count(client, headers) == 1


class TestLocalPostgresSave:
    """Use a fresh local PostgreSQL cluster with a dedicated save_qa role and database.

    Bind only 127.0.0.1:55439 and provide the test password through a local
    password file. Install requirements-dev.txt and requirements-postgres.txt.
    Set RUN_LOCAL_SAVE_PG=1 only for this test class. Do not use a tunnel.
    Run python -m pytest tests/test_duplicate_place_identity.py::TestLocalPostgresSave
    """

    @pytest.fixture()
    def client(self, local_save_pg_client):
        return local_save_pg_client

    @pytest.mark.parametrize("paths", [("single", "single"), ("batch", "batch"), ("single", "batch")])
    def test_parallel(self, client, login, bearer, paths):
        test_concurrent_saves_return_one_pin(client, login, bearer, paths)

    def test_partial_batch(self, client, login, bearer):
        test_partial_duplicate_batch_keeps_the_other_shop(client, login, bearer)


def test_two_places_from_one_video_link_keep_two_pins_in_map_and_folder(client, login, bearer):
    headers = bearer(login()["access_token"])

    first = _batch(client, headers, [PLACE_A, PLACE_B])
    assert first["count"] == 2, first
    assert first["skipped_count"] == 0, first
    id_a, id_b = (item["id"] for item in first["created"])
    assert id_a != id_b
    # 원본 링크는 두 핀 모두에 그대로 남는다.
    assert [item["source_url"] for item in first["created"]] == [VIDEO_URL, VIDEO_URL]

    folder = client.post("/api/folders", headers=headers, json={
        "title": "영상 속 두 곳", "place_ids": [id_a, id_b],
    }).json()
    assert folder["place_count"] == 2, folder

    # 같은 영상에서 같은 두 곳을 다시 담아도 핀이 늘지 않는다(각각 자기 자리를 찾는다).
    again = _batch(client, headers, [PLACE_A, PLACE_B])
    assert again["count"] == 0, again
    assert again["skipped_count"] == 2, again
    assert [item["place_id"] for item in again["skipped"]] == [id_a, id_b], again

    # 지도: 서로 다른 두 핀 그대로.
    assert _saved_count(client, headers) == 2
    saved = {item["id"]: item for item in _saved_places(client, headers)}
    assert set(saved) == {id_a, id_b}
    assert saved[id_a]["name"] == PLACE_A["name"]
    assert saved[id_b]["name"] == PLACE_B["name"]

    # 폴더: 두 항목 그대로(중복 항목이 생기지 않는다).
    after = client.get(f"/api/folders/{folder['id']}", headers=headers).json()
    assert after["place_count"] == 2, after
    assert after["place_ids"] == [id_a, id_b], after
    assert [item["id"] for item in after["items"]] == [id_a, id_b], after


def test_same_shop_resaved_from_the_same_video_is_still_one_pin(client, login, bearer):
    """링크 기준을 빼도, 실제 같은 가게(이름·주소)를 다시 담으면 중복으로 건너뛴다."""
    headers = bearer(login()["access_token"])

    created = _batch(client, headers, [PLACE_A])
    place_id = created["created"][0]["id"]

    again = _batch(client, headers, [{**PLACE_A, "name": "성수모퉁이카페"}])
    assert again["count"] == 0, again
    assert again["skipped_count"] == 1, again
    assert again["skipped"][0]["place_id"] == place_id, again
    assert _saved_count(client, headers) == 1


def test_two_shops_in_the_same_building_of_one_video_stay_separate(client, login, bearer):
    """같은 건물(주소)에 있는 다른 가게 둘은 이름이 다르므로 각각 남는다."""
    headers = bearer(login()["access_token"])
    ground = {**PLACE_A, "name": "1층 카페 모퉁이", "address": "서울 성동구 연무장길 10", "lat": 37.5445, "lng": 127.0557}
    upper = {**PLACE_A, "name": "2층 베이커리 차분", "address": "서울 성동구 연무장길 10", "lat": 37.5445, "lng": 127.0557}

    created = _batch(client, headers, [ground, upper])
    assert created["count"] == 2, created
    assert created["skipped_count"] == 0, created
    assert len({item["id"] for item in created["created"]}) == 2
    assert _saved_count(client, headers) == 2


def test_same_place_id_link_is_a_duplicate_even_when_name_and_address_differ(client, login, bearer):
    """장소 id(카카오 지도 링크)가 같으면 이름·주소 표기가 달라도 같은 가게다."""
    headers = bearer(login()["access_token"])
    kakao_link = "https://place.map.kakao.com/1234567"

    first = client.post("/api/places", headers=headers, json={
        "name": "어니언 성수", "region": "성수동", "address": "서울 성동구 아차산로9길 8",
        "category": "카페", "source_url": kakao_link, "source_platform": "kakao_map",
    })
    assert first.status_code == 201, first.text
    place_id = first.json()["id"]

    again = client.post("/api/places", headers=headers, json={
        "name": "어니언 베이커리", "region": "성수동", "address": "성수동2가 315-54",
        "category": "카페", "source_url": f"{kakao_link}?utm_source=share", "source_platform": "kakao_map",
    })
    assert again.status_code == 200, again.text
    assert again.json()["duplicate"] is True
    assert again.json()["id"] == place_id
    assert _saved_count(client, headers) == 1
