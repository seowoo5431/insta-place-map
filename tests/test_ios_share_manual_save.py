"""아이폰 공유는 '저장'을 누르기 전에 핀을 만들지 않는다(7차 점검).

공유 시트로 링크를 보내면 서버가 장소를 분석한다. 장소를 **확실히** 찾았더라도 공유만 하고
지나가는 링크가 지도를 덮으면 안 되므로, iOS 공유 접수는 항상 수동 저장(`manual_save=True`)이고
앱이 큐를 다시 보낼 때도 같은 규칙을 지킨다.

검증(브리프의 시나리오): 확실한 장소를 찾은 뒤에도 핀 0개 → '저장'을 누르면 1개 →
공유할 때 고른 폴더에 표시된다.
"""

from __future__ import annotations

LINK = "https://www.instagram.com/p/Cp3anutManual/"


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _extension_headers(client, login) -> dict[str, str]:
    session = login()
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration",
        headers=_auth(session["access_token"]),
        json={"push_token": None},
    ).json()["credential"]
    return {"Authorization": f"Bearer {credential}"}


def _confident_extract(monkeypatch):
    """지도에서 확실히 확인된 장소(자동 저장 조건을 모두 갖춘 결과)를 돌려주는 추출기."""
    from app.services import place_analysis_jobs

    def extract(*, url, text, **options):
        return {
            "draft": {
                "name": "성심당 본점",
                "address": "대전 중구 대종로480번길 15",
                "region": "대전 중구",
                "category": "카페",
                "lat": 36.327, "lng": 127.427,
                "coord_accuracy": "exact",
                "provider_place_id": "naver:1234",
                "source_url": url,
            },
            "signals": {"auto_save_match": True, "multiple_addresses": False},
            "candidates": [],
            "seek_text": False,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)


def _places(client, headers) -> dict:
    return client.get("/api/places", headers=headers).json()


def test_ios_share_waits_for_save_even_when_the_place_is_certain(client, login, monkeypatch):
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    folder = client.post("/api/folders", headers=headers, json={"title": "대전", "color": "rose"}).json()
    _confident_extract(monkeypatch)

    # 공유 시트가 접수한다(폴더까지 고른 상태, 앱이 보내는 manual_save=false 는 무시된다).
    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "manual-1", "folder_id": folder["id"], "manual_save": False},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]

    # 분석을 끝까지 돌린다: 확실한 장소를 찾았지만 핀은 아직 0개다.
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert job["result"]["draft"]["coord_accuracy"] == "exact", "확실한 장소였는데도 자동 저장하지 않는다"
    assert _places(client, headers)["total"] == 0, "저장을 누르기 전에는 핀이 0개"
    assert client.get(f"/api/folders/{folder['id']}", headers=headers).json()["place_ids"] == []

    # '저장'을 누르면 핀 1개, 고른 폴더에 담긴다.
    saved = client.post(
        f"/api/place-analysis-jobs/{job_id}/save",
        headers=headers,
        json={
            "name": "성심당 본점", "address": "대전 중구 대종로480번길 15", "region": "대전 중구",
            "category": "카페", "lat": 36.327, "lng": 127.427, "coord_accuracy": "exact",
        },
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["created"] is True
    assert body["folder"]["id"] == folder["id"]
    places = _places(client, headers)
    assert places["total"] == 1
    assert places["items"][0]["id"] == body["place"]["id"]
    folder_after = client.get(f"/api/folders/{folder['id']}", headers=headers).json()
    assert folder_after["place_ids"] == [body["place"]["id"]]


def test_app_resend_of_share_queue_keeps_manual_save(client, login, monkeypatch):
    """앱이 공유 큐를 다시 보내도(manual_save=true) 확실한 장소를 자동 저장하지 않는다."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch)

    first = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "queue-1"},
    )
    assert first.status_code == 202, first.text
    job_id = first.json()["job_id"]

    # 확장이 접수한 뒤 앱이 같은 링크를 큐에서 다시 보낸다(App.tsx 의 재전송 경로).
    resent = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "queue-1", "manual_save": True},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json()["duplicate"] is True
    assert resent.json()["job"]["id"] == job_id

    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None
    assert _places(client, headers)["total"] == 0


def test_app_resend_upgrades_a_job_created_without_manual_save(client, login, monkeypatch):
    """앱이 보낸 manual_save=true 는 이미 접수된 작업에도 적용된다(자동 저장을 막는다)."""
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    _confident_extract(monkeypatch)

    created = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "idempotency_key": "upgrade-1"},
    )
    job_id = created.json()["job"]["id"]
    client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "upgrade-1", "manual_save": True},
    )
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["saved_place_id"] is None
    assert _places(client, headers)["total"] == 0


def test_share_retry_after_the_app_opens_keeps_one_inbox_entry_and_no_pin(client, login, monkeypatch):
    """공유가 끊겼다가 앱을 열어 같은 링크를 다시 보내도 분석함은 한 건, 핀은 저장 전 0개.

    아이폰에서 공유가 끊기면 앱은 복귀·재실행마다 공유 큐를 다시 보낸다(App.tsx).
    그때마다 새 분석 기록이 쌓이거나, 확실한 장소라는 이유로 핀이 저절로 생기면 안 된다.
    """
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch)

    shared = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "broke-1"},
    )
    assert shared.status_code == 202, shared.text
    job_id = shared.json()["job_id"]

    # 앱 복귀·재실행: 같은 링크를 큐에서 두 번 다시 보낸다(같은 idempotency_key, 수동 저장).
    for _ in range(2):
        resent = client.post(
            "/api/place-analysis-jobs",
            headers=headers,
            json={"url": LINK, "text": None, "idempotency_key": "broke-1", "manual_save": True},
        )
        assert resent.status_code == 200, resent.text
        assert resent.json()["duplicate"] is True
        assert resent.json()["job"]["id"] == job_id

    # 추적 파라미터만 다른 같은 링크를 새 키로 보내도 새 기록이 생기지 않는다.
    tracking = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": f"{LINK}?igsh=dup", "text": None, "idempotency_key": "broke-2", "manual_save": True},
    )
    assert tracking.status_code == 200, tracking.text
    assert tracking.json()["job"]["id"] == job_id

    inbox = client.get("/api/place-analysis-jobs", headers=headers).json()
    assert inbox["total"] == 1, [job["id"] for job in inbox["items"]]

    # 분석이 끝나도 사용자가 '저장'을 누르기 전에는 핀이 없다.
    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert _places(client, headers)["total"] == 0

    saved = client.post(
        f"/api/place-analysis-jobs/{job_id}/save",
        headers=headers,
        json={
            "name": "성심당 본점", "address": "대전 중구 대종로480번길 15", "region": "대전 중구",
            "category": "카페", "lat": 36.327, "lng": 127.427, "coord_accuracy": "exact",
        },
    )
    assert saved.status_code == 200, saved.text
    assert _places(client, headers)["total"] == 1
    # 저장한 뒤에도 분석함은 여전히 한 건(같은 작업에 saved_place_id 만 붙는다).
    after = client.get("/api/place-analysis-jobs", headers=headers).json()
    assert after["total"] == 1
    assert after["items"][0]["saved_place_id"] == saved.json()["place"]["id"]


def test_ios_share_new_folder_name_creates_one_folder_and_saves_into_it(client, login, monkeypatch):
    """공유 시트의 '새 폴더 만들기': 확장이 보낸 새 폴더 이름으로 서버가 폴더를 만들고, 그 폴더에 담는다.

    재전송·재공유로 같은 이름이 다시 와도 폴더는 하나만 생긴다.
    """
    from app.services import place_analysis_jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    _confident_extract(monkeypatch)

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "new-folder-1", "new_folder_name": "  데이트  "},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]

    folders = client.get("/api/place-analysis-jobs/ios-share/folders", headers=extension).json()["items"]
    assert [(item["title"], item["place_count"]) for item in folders] == [("데이트", 0)]
    folder_id = folders[0]["id"]

    # 앱이 큐를 다시 보낼 때도(같은 이름) 같은 작업·같은 폴더를 쓴다 — 폴더가 늘어나지 않는다.
    resent = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "new-folder-1", "manual_save": True, "new_folder_name": "데이트"},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json()["duplicate"] is True
    assert resent.json()["job"]["id"] == job_id
    assert len(client.get("/api/folders", headers=headers).json()["items"]) == 1

    assert place_analysis_jobs._run_job(job_id)
    saved = client.post(
        f"/api/place-analysis-jobs/{job_id}/save",
        headers=headers,
        json={
            "name": "성심당 본점", "address": "대전 중구 대종로480번길 15", "region": "대전 중구",
            "category": "카페", "lat": 36.327, "lng": 127.427, "coord_accuracy": "exact",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["folder"]["id"] == folder_id
    folder = client.get(f"/api/folders/{folder_id}", headers=headers).json()
    assert folder["place_ids"] == [saved.json()["place"]["id"]]


def test_ios_share_new_folder_name_reuses_my_existing_folder_with_the_same_title(client, login):
    """같은 이름의 내 폴더가 이미 있으면 새로 만들지 않고 그 폴더를 고른다."""
    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, lambda: session)
    existing = client.post("/api/folders", headers=headers, json={"title": "동네 맛집", "color": "rose"}).json()

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": LINK, "idempotency_key": "new-folder-2", "new_folder_name": "동네 맛집"},
    )
    assert created.status_code == 202, created.text
    job = client.get(f"/api/place-analysis-jobs/{created.json()['job_id']}", headers=headers).json()["job"]
    assert job["folder_id"] == existing["id"]
    assert len(client.get("/api/folders", headers=headers).json()["items"]) == 1
