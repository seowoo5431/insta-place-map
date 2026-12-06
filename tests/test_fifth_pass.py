"""5차 점검(2026-12-06) 15건 수정 회귀 테스트.

- F1: 분석 워커가 예외 한 번에 죽지 않고 다음 작업을 계속 돈다.
- F2: 캡처 여러 장을 병렬로 읽되 입력 순서를 지킨다.
- F3: 세부 업종(`category_detail`)이 저장 컬럼 `sub_category`로 이어진다.
- F5·F6: 한 글자 `바` 부분 일치와 빵집/제과 어휘 표를 바로잡는다.
- F7·F8: 환불·회수된 결제는 거절하고, Apple 일시 오류는 503으로 알린다.
- F9: 이미 분석한 링크를 다른 폴더로 다시 공유하면 그 폴더에 담긴다.
"""

from __future__ import annotations

import time
from types import SimpleNamespace

import pytest

from app import db
from app.services import (
    ai_extractor,
    analysis_push,
    app_store,
    billing,
    capture,
    extractor,
)
from app.services import (
    place_analysis_jobs as jobs,
)

APPLE_INFO = {
    "transactionId": "2000000123",
    "productId": billing.AD_FREE_PRODUCT_ID,
    "bundleId": "com.seowoo.pinmap",
    "inAppOwnershipType": "PURCHASED",
    "environment": "Production",
}


# --------------------------------------------------------------------------- #
# F1) 워커·푸시 전달 보호
# --------------------------------------------------------------------------- #
def test_worker_survives_exception_and_processes_next_job(monkeypatch):
    calls: list[str] = []

    def run_one() -> bool:
        calls.append("run")
        if len(calls) == 1:
            raise RuntimeError("database is locked")
        jobs._STOP.set()  # 두 번째 호출에서 루프를 정상 종료시킨다.
        return False

    monkeypatch.setattr(jobs, "run_one", run_one)
    monkeypatch.setattr(jobs.analysis_push, "deliver_one", lambda: False)
    monkeypatch.setattr(jobs, "_ERROR_PAUSE_SECONDS", 0)

    jobs._STOP.clear()
    try:
        jobs._worker()  # 예전에는 첫 예외로 스레드가 끝나 두 번째 호출이 없었다.
    finally:
        jobs._STOP.clear()

    assert calls == ["run", "run"]


def test_deliver_one_survives_broken_push_row(client, login, bearer, monkeypatch):
    headers = bearer(login()["access_token"])
    created = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"text": "📍성수동 어니언 성수\n카페", "idempotency_key": "push-1"},
    ).json()["job"]
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE place_analysis_jobs SET status='succeeded', result_json=? WHERE id=?",
            ("{not json", created["id"]),
        )
        conn.commit()
    # 푸시 전송 대기열에 직접 넣는다(브랜치마다 enqueue 인자 모양이 달라도 같은 조건).
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO analysis_push_deliveries (job_id, receipt_id, push_token, next_attempt) VALUES (?, ?, ?, 0)",
            (created["id"], "device_test", "ExponentPushToken[test-token]"),
        )
        conn.commit()

    sent: list[dict] = []

    def fake_post(url, **kwargs):
        sent.append(kwargs.get("json") or {})
        return SimpleNamespace(status_code=200)

    monkeypatch.setattr(analysis_push, "post_with_retry", fake_post)
    assert analysis_push.deliver_one() is True  # 손상된 본문·전송 오류가 워커를 죽이지 않는다.
    assert sent and sent[0]["to"] == "ExponentPushToken[test-token]"
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT push_token FROM analysis_push_deliveries WHERE job_id=?", (created["id"],)
        ).fetchone()
    assert row["push_token"] == ""


# --------------------------------------------------------------------------- #
# F2) 캡처 배치 병렬 처리
# --------------------------------------------------------------------------- #
def test_capture_batch_reads_in_parallel_and_keeps_input_order(monkeypatch):
    threads: list[str] = []

    def fake_extract(index, raw, **_kwargs):
        import threading

        threads.append(threading.current_thread().name)
        time.sleep(0.12)
        return {"index": index}

    monkeypatch.setattr(capture, "extract_capture", fake_extract)
    jobs_input = [{"index": i, "raw": b"x", "mime": "image/png"} for i in range(4)]
    started = time.monotonic()
    items = capture.extract_capture_batch(jobs_input)
    elapsed = time.monotonic() - started

    assert [item["index"] for item in items] == [0, 1, 2, 3]
    assert len(set(threads)) > 1, "이미지를 한 장씩 줄 세워 읽었다"
    assert elapsed < 0.4, f"4장을 병렬로 읽는데 {elapsed:.2f}s 걸렸다"


def test_capture_batch_returns_empty_card_when_one_image_fails(monkeypatch):
    def fake_extract(index, raw, **_kwargs):
        if index == 1:
            raise RuntimeError("vision timeout")
        return {"index": index, "has_name": True}

    monkeypatch.setattr(capture, "extract_capture", fake_extract)
    items = capture.extract_capture_batch([{"index": i, "raw": b"x"} for i in range(3)])
    assert [item["index"] for item in items] == [0, 1, 2]
    assert items[1]["has_name"] is False
    assert items[1]["draft"]["name"] is None


def test_capture_batch_keeps_photo_metadata_per_item(client, monkeypatch):
    tiny_png = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
    response = client.post(
        "/api/places/extract-captures",
        json={"captures": [{"data_base64": tiny_png}, {"data_base64": tiny_png, "text_hint": "📍성심당\n빵집"}]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert [item["index"] for item in body["items"]] == [0, 1]
    assert all(item["photo"]["mime"] == "image/png" for item in body["items"])


# --------------------------------------------------------------------------- #
# F3) sub_category 저장 경로
# --------------------------------------------------------------------------- #
def test_extract_save_keeps_sub_category(client):
    text = "📍성심당 대전역점\n대전 동구 중앙로 215\n빵집 · 소금빵 맛집"
    draft = client.post("/api/places/extract", json={"text": text}).json()
    assert draft["draft"]["category_detail"] == "베이커리"

    saved = client.post("/api/places/extract", json={"text": text, "save": True}).json()
    assert saved["saved"]["sub_category"] == "베이커리"


def test_auto_saved_analysis_keeps_sub_category(client, login, bearer, monkeypatch):
    headers = bearer(login()["access_token"])
    draft = {
        "name": "성심당 성수점", "address": "서울 성동구 연무장길 10", "category": "카페",
        "category_detail": "베이커리", "lat": 37.54, "lng": 127.05, "coord_accuracy": "exact",
        "provider_place_id": "naver:7777",
    }
    monkeypatch.setattr(
        jobs.extractor, "extract_place",
        lambda *, url, text, **options: {
            "draft": {**draft, "source_url": url},
            "signals": {"auto_save_match": True},
            "candidates": [], "seek_text": False,
        },
    )
    created = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": "https://example.com/bakery", "idempotency_key": "bakery-1"},
    ).json()["job"]
    assert jobs._run_job(created["id"])
    job = client.get(f"/api/place-analysis-jobs/{created['id']}", headers=headers).json()["job"]
    assert job["saved_place_id"]
    assert job["result"]["saved"]["sub_category"] == "베이커리"
    places = client.get("/api/places", headers=headers).json()["items"]
    assert [place["sub_category"] for place in places] == ["베이커리"]


# --------------------------------------------------------------------------- #
# F5·F6) 카테고리 판정
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize("text", ["바다뷰 카페", "바닐라라떼 맛집", "쿠바 샌드위치 맛집"])
def test_single_char_bar_is_not_a_bar(text):
    assert extractor._category_from(text)[0] != "술집"


def test_standalone_bar_is_still_a_bar():
    assert extractor._category_from("성수 바")[0] == "술집"


@pytest.mark.parametrize("text", ["바다뷰 카페", "쿠바 샌드위치"])
def test_ai_category_aliases_do_not_match_bar_inside_words(text):
    assert ai_extractor._clean_category(text) != "술집"


def test_ai_category_alias_keeps_standalone_bar():
    assert ai_extractor._clean_category("바") == "술집"


def test_bakery_caption_classifies_as_cafe_with_bakery_detail():
    result = extractor.extract_place(text="📍성심당\n빵집 · 소금빵 맛집")
    assert result["draft"]["category"] == "카페"
    assert result["draft"]["category_detail"] == "베이커리"


def test_porcha_is_counted_only_once():
    # 예전에는 술집·맛집 양쪽에서 포차를 세어 술집이 두 배가 됐다.
    assert extractor._category_from("성수 포차")[0] == "술집"


@pytest.mark.parametrize("raw", ["음식점 > 카페,디저트", "음식점 > 제과,베이커리", "음식점 > 빵집"])
def test_search_categories_fold_bakery_into_cafe(raw):
    from app.services import categories

    assert categories.group_from_category(raw) == "카페"


# --------------------------------------------------------------------------- #
# F7·F8) Apple 영수증 검증
# --------------------------------------------------------------------------- #
def test_verify_transaction_rejects_revoked_purchase(monkeypatch):
    monkeypatch.setattr(
        app_store, "lookup_transaction",
        lambda transaction_id, env=None: {**APPLE_INFO, "revocationDate": 1_700_000_000_000},
    )
    result = app_store.verify_transaction("2000000123")
    assert result["verified"] is False
    assert result["revoked"] is True


def test_verify_transaction_reports_transient_store_error(monkeypatch):
    def boom(transaction_id, env=None):
        raise app_store.TransientStoreError("store error 500")

    monkeypatch.setattr(app_store, "lookup_transaction", boom)
    result = app_store.verify_transaction("2000000123")
    assert result["verified"] is False
    assert result["transient"] is True


def test_store_500_is_transient_but_404_is_missing(monkeypatch):
    calls: list[str] = []

    def handler(url, _headers):
        calls.append(url)
        if "storekit-sandbox" in url:
            return SimpleNamespace(status_code=500, json=lambda: {})
        return SimpleNamespace(status_code=404, json=lambda: {"errorCode": 4040010})

    monkeypatch.setattr(app_store, "client_token", lambda now=None: "token")
    import httpx

    class FakeClient:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def get(self, url, headers=None):
            return handler(url, headers)

    monkeypatch.setattr(httpx, "Client", lambda *_args, **_kwargs: FakeClient())
    with pytest.raises(app_store.TransientStoreError):
        app_store.lookup_transaction("2000000123")
    assert len(calls) == 2


def _set_verifier(result_factory):
    billing.set_receipt_verifier("apple", lambda receipt, product_id: result_factory(receipt, product_id))


def test_billing_maps_revoked_and_transient_to_their_own_errors(monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    _set_verifier(lambda receipt, product_id: {"verified": False, "revoked": True, "transaction_id": receipt})
    with pytest.raises(billing.BillingError) as revoked:
        billing.verify_receipt("apple", "tx-1")
    assert revoked.value.status_code == 403
    assert revoked.value.code == "purchase_revoked"

    _set_verifier(lambda receipt, product_id: {"verified": False, "transient": True})
    with pytest.raises(billing.BillingError) as transient:
        billing.verify_receipt("apple", "tx-1")
    assert transient.value.status_code == 503

    _set_verifier(lambda receipt, product_id: {"verified": False})
    with pytest.raises(billing.BillingError) as invalid:
        billing.verify_receipt("apple", "tx-1")
    assert invalid.value.status_code == 400
    assert invalid.value.code == "invalid_receipt"


def test_refunded_purchase_turns_ad_free_off(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    session = login()
    headers = bearer(session["access_token"])
    payload = {"provider": "apple", "receipt": "tx-refund", "product_id": billing.AD_FREE_PRODUCT_ID}

    _set_verifier(lambda receipt, product_id: {
        "verified": True, "product_id": billing.AD_FREE_PRODUCT_ID, "transaction_id": receipt,
    })
    bought = client.post("/api/billing/ad-free/verify", headers=headers, json=payload)
    assert bought.status_code == 200, bought.text
    assert bought.json()["ad_free"] is True

    _set_verifier(lambda receipt, product_id: {"verified": False, "revoked": True, "transaction_id": receipt})
    refunded = client.post("/api/billing/ad-free/verify", headers=headers, json=payload)
    assert refunded.status_code == 403
    assert refunded.json()["error"]["code"] == "purchase_revoked"
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is False


def test_transient_apple_error_returns_503_not_bad_receipt(client, login, bearer, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    headers = bearer(login()["access_token"])
    _set_verifier(lambda receipt, product_id: {"verified": False, "transient": True})
    response = client.post(
        "/api/billing/ad-free/verify",
        headers=headers,
        json={"provider": "apple", "receipt": "tx-1", "product_id": billing.AD_FREE_PRODUCT_ID},
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "receipt_verifier_unavailable"


# --------------------------------------------------------------------------- #
# F9) 같은 링크를 다시 공유하며 다른 폴더를 고르면 그 폴더에 담긴다
# --------------------------------------------------------------------------- #
def test_reshare_with_new_folder_adds_already_saved_place(client, login, bearer, monkeypatch):
    import inspect

    if "folder_id" not in inspect.signature(jobs.create).parameters:
        pytest.skip("이 브랜치에는 공유 시트의 폴더 선택(folder_id)이 없다")
    headers = bearer(login()["access_token"])
    draft = {
        "name": "폴더 카페", "address": "서울 성동구 연무장길 10", "category": "카페",
        "lat": 37.54, "lng": 127.05, "coord_accuracy": "exact", "provider_place_id": "naver:8888",
    }
    monkeypatch.setattr(
        jobs.extractor, "extract_place",
        lambda *, url, text, **options: {
            "draft": {**draft, "source_url": url},
            "signals": {"auto_save_match": True},
            "candidates": [], "seek_text": False,
        },
    )
    first = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": "https://example.com/folder-cafe", "idempotency_key": "folder-1"},
    ).json()["job"]
    assert jobs._run_job(first["id"])
    place_id = client.get(f"/api/place-analysis-jobs/{first['id']}", headers=headers).json()["job"]["saved_place_id"]
    assert place_id

    folder = client.post("/api/folders", headers=headers, json={"title": "나중에 갈 곳"}).json()
    again = client.post(
        "/api/place-analysis-jobs",
        headers=headers,
        json={"url": "https://example.com/folder-cafe", "idempotency_key": "folder-2", "folder_id": folder["id"]},
    )
    assert again.status_code == 200, again.text
    assert again.json()["duplicate"] is True
    assert again.json()["job"]["folder_id"] == folder["id"]
    listed = client.get(f"/api/folders/{folder['id']}", headers=headers).json()
    assert [item["id"] for item in listed["items"]] == [place_id]
