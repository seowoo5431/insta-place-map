"""공유 시트의 '새 폴더 만들기'(2026-12-21): new_folder_name 서버 처리 회귀 검사.

handoff 브랜치의 tests/test_ios_share_manual_save.py에 있던 두 검사를 main의
'확실한 장소 자동 저장'(ios_share) 동작에 맞춰 옮겼다.
"""

LINK = "https://www.instagram.com/p/Cp3anutNewFolder/"
DRAFT = {
    "name": "성심당 본점",
    "address": "대전 중구 대종로480번길 15",
    "region": "대전 중구",
    "category": "카페",
    "lat": 36.327, "lng": 127.427,
    "coord_accuracy": "exact",
    "provider_place_id": "naver:1234",
}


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
    from app.services import place_analysis_jobs

    def extract(*, url, text, **options):
        return {
            "draft": {**DRAFT, "source_url": url},
            "signals": {"auto_save_match": True, "multiple_addresses": False},
            "candidates": [],
            "seek_text": False,
        }

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place", extract)


def test_ios_share_new_folder_name_creates_one_folder_and_saves_into_it(client, login, monkeypatch):
    """확장이 보낸 새 폴더 이름으로 서버가 폴더를 만들고, 자동 저장된 장소를 그 폴더에 담는다.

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
    assert [(item["title"], item["place_count"], item["is_owner"]) for item in folders] == [("데이트", 0, True)]
    folder_id = folders[0]["id"]

    # 앱이 큐를 다시 보낼 때도(같은 이름) 같은 작업·같은 폴더를 쓴다 — 폴더가 늘어나지 않는다.
    resent = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": LINK, "text": None, "idempotency_key": "new-folder-1", "manual_save": True,
              "new_folder_name": "데이트"},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json()["duplicate"] is True
    assert resent.json()["job"]["id"] == job_id
    assert len(client.get("/api/folders", headers=headers).json()["items"]) == 1

    assert place_analysis_jobs._run_job(job_id)
    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    folder = client.get(f"/api/folders/{folder_id}", headers=headers).json()
    assert folder["place_ids"] == [job["saved_place_id"]]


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
