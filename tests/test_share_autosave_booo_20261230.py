"""@booo__kkkk 릴스 `살아,살아서 행복추가해` (2026-12-30 서우 님 제보).

릴스 캡션이 상호가 아닌 감탄 문장인데도 iOS 공유 시트가 캡션을 `text`로 함께 보내면
추출기가 첫 줄을 가게명으로 채택해(`name_source='first_line'`), 주소·좌표·후보가 전혀 없는데도
푸시가 `확인해 주세요 / 공유한 링크에서 찾은 장소를 땅콩에서 확인해 주세요.`로 나갔다.
실제로는 장소를 못 찾은 릴스이므로 이름을 만들지 않고 `보내주신 장소를 찾지 못했어요`로 알린다.
(2026-12-30 이후 확인 필요(needs_review) 결과에는 알림을 보내지 않는다 — 결과함에만 남긴다.)
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.services import analysis_push, extractor

BOOO_URL = "https://www.instagram.com/reel/DhUx9lSSdmb/"
BOOO_CAPTION = "살아,살아서 행복추가해"
NOT_FOUND_TITLE = "보내주신 장소를 찾지 못했어요"
NOT_FOUND_BODY = "눌러서 링크를 다시 확인하거나 다시 공유해 주세요."


def _booo_fetcher(url: str) -> dict:
    return {
        "ok": True, "status": 200,
        "meta": {
            "og:description": f'38K likes, 148 comments - booo__kkkk - December 24, 2026: "{BOOO_CAPTION}". ',
            "og:title": f'Instagram의 뽀기님 : "{BOOO_CAPTION}"',
        },
        "html": "", "final_url": url,
    }


def _booo_oembed(url: str) -> dict:
    return {"ok": True, "title": BOOO_CAPTION, "author_name": "booo__kkkk"}


def test_caption_sentence_is_not_a_store_name():
    assert extractor._looks_like_sentence(BOOO_CAPTION) is True
    assert extractor._name_from_first_line(BOOO_CAPTION) is None


@pytest.mark.parametrize("name", [
    "성심당", "대왕꽈배기호떡", "성수 수제 피자", "대전식당 라라", "성수 카페 바다해",
    "연남동 필쑤 고기집", "모모스커피 본점", "어니언 성수",
])
def test_real_store_names_survive_sentence_guard(name):
    assert extractor._looks_like_sentence(name) is False
    assert extractor._name_from_first_line(name) == name


def test_booo_caption_extraction_has_no_name_or_candidates():
    """캡션이 그대로 `text`로 와도 가게명·후보를 만들지 않고 '이름 미확인'으로 남는다."""
    result = extractor.extract_place(
        url=BOOO_URL, text=BOOO_CAPTION,
        fetcher=_booo_fetcher, instagram_oembed_fetcher=_booo_oembed,
    )
    assert result["draft"]["name"] == "이름 미확인"
    assert result["signals"].get("name_source") == "fallback"
    assert not (result.get("candidates") or [])
    assert analysis_push.notification_copy("succeeded", None, result) == (NOT_FOUND_TITLE, NOT_FOUND_BODY)


def _weak_name_only_result() -> dict:
    """수정 전 추출기가 만들던 모양(첫 줄 짐작 이름만 있고 위치 근거가 전혀 없음)."""
    return {
        "draft": {
            "name": BOOO_CAPTION, "region": None, "address": None, "lat": None, "lng": None,
            "coord_accuracy": None, "provider_place_id": None, "source_text": BOOO_CAPTION,
        },
        "signals": {
            "name_source": "first_line", "auto_save_match": False, "candidate_count": 0,
            "non_place_guard": None, "fetched_source": "instagram_og",
        },
        "candidates": [], "seek_text": True,
        "needs_review": ["name", "region", "address", "menus", "coords"],
    }


def test_weak_caption_name_without_location_is_not_found():
    assert analysis_push.notification_copy("succeeded", None, _weak_name_only_result()) == (
        NOT_FOUND_TITLE, NOT_FOUND_BODY,
    )


def test_named_draft_with_location_evidence_stays_needs_review():
    """상호가 있고 위치 근거(지역·좌표·주소·지도 id)가 하나라도 있으면 예전처럼 확인 필요 상태다."""
    for patch in (
        {"region": "성수동"},
        {"address": "서울 성동구 아차산로9길 8"},
        {"lat": 37.544, "lng": 127.056},
        {"provider_place_id": "naver:1234"},
    ):
        result = _weak_name_only_result()
        result["draft"].update(patch)
        assert analysis_push.result_state("succeeded", None, result) == "needs_review"
        # 확인 필요 결과는 알림을 보내지 않는다(발송할 문구 없음). 결과함 기록은 그대로다.
        assert analysis_push.notification_copy("succeeded", None, result) is None


def test_ios_share_flow_sends_not_found_for_booo_reel(client, login, monkeypatch):
    """iOS 공유 접수 → 분석 → 서버 푸시까지: `확인해 주세요`가 아니라 `찾지 못했어요`."""
    from app.services import place_analysis_jobs

    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration", headers=headers,
        json={"push_token": "ExponentPushToken[booo-test]"},
    ).json()["credential"]
    extension = {"Authorization": f"Bearer {credential}"}

    monkeypatch.setattr(place_analysis_jobs.extractor, "extract_place",
                        lambda *, url, text, **options: _weak_name_only_result())
    created = client.post(
        "/api/place-analysis-jobs/ios-share", headers=extension,
        json={"url": BOOO_URL, "text": BOOO_CAPTION, "idempotency_key": "booo-1230"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert place_analysis_jobs._run_job(job_id)

    sent: list[dict] = []
    monkeypatch.setattr(
        analysis_push, "post_with_retry",
        lambda url, **kwargs: (sent.append(kwargs.get("json") or {}), SimpleNamespace(status_code=200))[1],
    )
    assert analysis_push.deliver_one() is True
    assert len(sent) == 1
    assert sent[0]["title"] == NOT_FOUND_TITLE
    assert sent[0]["body"] == NOT_FOUND_BODY
    assert sent[0]["data"]["url"] == f"pinmap://analysis/{job_id}"
    # 저장된 장소는 없다.
    assert client.get("/api/places", headers=headers).json()["total"] == 0
