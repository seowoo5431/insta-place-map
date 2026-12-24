"""12차 서버: 무료 한도 15회·악용 상한 30회, 이미지 주소 우선 가드(B), 자동 저장 게이트(S3).

- A. 무료 한도는 15회, 보상 보너스를 더해도 하루 30회를 넘지 않는다.
- B. 이미지(화면)에서 읽은 주소를 지도 검색 주소가 덮어쓰지 않는다. 다르면 후보로만 남긴다.
- C S3. 엄격한 게이트는 플래그(`PINMAP_AUTO_SAVE_ENABLED`)가 켜졌을 때만 동작하고,
  게이트를 모두 만족할 때만 사람 손 없이 담는다.
"""

from __future__ import annotations

import pytest

from app import db
from app.services import ai_extractor, billing, capture
from app.services import place_analysis_jobs as jobs

PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

# --------------------------------------------------------------------------- #
# A. 무료 한도 15회 + 악용 상한 30회
# --------------------------------------------------------------------------- #


def test_free_quota_defaults_to_five_and_caps_at_fifteen(monkeypatch):
    """2026-12-24 원가 방어(Phase 1): 무료 5회 + 보상 3×2 = 11, 하루 상한 15회."""
    for name in (
        "PINMAP_AI_FREE_DAILY_LIMIT",
        "PINMAP_AI_REWARD_BONUS",
        "PINMAP_AI_REWARD_MAX_PER_DAY",
        "PINMAP_AI_DAILY_HARD_LIMIT",
    ):
        monkeypatch.delenv(name, raising=False)
    assert billing.free_daily_limit() == 5
    assert billing.reward_bonus() == 3
    assert billing.reward_max_per_day() == 2
    assert billing.hard_daily_limit() == 15
    # 5 + 3×2 = 11 — 정상 사용자는 상한(15)을 넘지 않는다.
    assert billing.free_daily_limit() + billing.reward_bonus() * billing.reward_max_per_day() == 11
    assert billing.free_daily_limit() + billing.reward_bonus() * billing.reward_max_per_day() <= billing.hard_daily_limit()


def test_hard_cap_limits_even_a_misconfigured_free_limit(monkeypatch):
    monkeypatch.setattr(db, "referral_pass_active", lambda user: False)
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "40")
    monkeypatch.setenv("PINMAP_AI_REWARD_MAX_PER_DAY", "3")
    user = {"id": "us_cap", "ad_free": False}
    quota = billing.ai_quota(user, usage={"day": "2026-12-18", "used": 0, "rewarded_count": 3, "last_reward_at": None})
    assert quota["limit"] == 15
    assert quota["daily_hard_limit"] == 15


def test_quota_limit_grows_with_rewards_under_the_cap(monkeypatch):
    monkeypatch.setattr(db, "referral_pass_active", lambda user: False)
    monkeypatch.setenv("PINMAP_AI_FREE_DAILY_LIMIT", "5")
    monkeypatch.setenv("PINMAP_AI_REWARD_BONUS", "3")
    user = {"id": "us_reward", "ad_free": False}
    quota = billing.ai_quota(user, usage={"day": "2026-12-18", "used": 5, "rewarded_count": 1, "last_reward_at": None})
    assert quota["limit"] == 8
    assert quota["remaining"] == 3
    twice = billing.ai_quota(user, usage={"day": "2026-12-18", "used": 5, "rewarded_count": 2, "last_reward_at": None})
    assert twice["limit"] == 11


def test_quota_policy_exposes_hard_limit(client):
    policy = client.get("/api/meta").json()["monetization"]["ai_quota"]
    assert policy["daily_free_limit"] == 5
    assert policy["daily_hard_limit"] == 15


def test_quota_message_is_soft(monkeypatch):
    message = billing.AIQuotaExceeded({"remaining": 0}).message
    assert message.startswith("오늘은 여기까지")
    assert "무료 AI 분석" not in message


# --------------------------------------------------------------------------- #
# B. 이미지 주소 우선(덮어쓰기 금지)
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("left", "right", "expected"),
    [
        ("서울 성동구 성수이로 78", "서울 성동구 성수이로 78", True),
        ("서울 성동구 성수이로 78", "서울 성동구 성수이로 118", False),
        ("서울 마포구 월드컵북로6길 88", "서울 마포구 월드컵북로 88", False),
        # 도로명 ↔ 지번: 비교 불가(None) — 모르는 것을 '틀렸다'로 보지 않는다.
        ("서울 성동구 성수동2가 315-12", "서울 성동구 성수이로 78", None),
        ("서울 성동구 성수동2가 315-12", "서울 성동구 성수동2가 315-12", True),
        ("", "서울 성동구 성수이로 78", None),
    ],
)
def test_addresses_agree(left, right, expected):
    assert ai_extractor.addresses_agree(left, right) is expected


def _matched(address: str) -> dict:
    return {
        "road_address": address,
        "address": address,
        "lat": 37.5445,
        "lng": 127.0557,
        "place_url": "https://map.naver.com/p/entry/place/1234",
    }


def test_merge_keeps_image_address_and_keeps_search_address_as_candidate():
    draft = {"address": "서울 성동구 성수이로 78"}
    applied = ai_extractor.merge_into_draft(draft, {}, matched=_matched("서울 성동구 성수이로 118"))
    assert draft["address"] == "서울 성동구 성수이로 78"
    assert draft["address_candidate"] == "서울 성동구 성수이로 118"
    assert "address_candidate" in applied


def test_merge_fills_address_when_image_had_none():
    draft = {"address": None}
    ai_extractor.merge_into_draft(draft, {}, matched=_matched("서울 성동구 성수이로 118"))
    assert draft["address"] == "서울 성동구 성수이로 118"
    assert draft["address_source"] == "search"
    assert "address_candidate" not in draft


def test_merge_marks_image_and_search_agreement():
    draft = {"address": "서울 성동구 성수이로 118"}
    ai_extractor.merge_into_draft(draft, {}, matched=_matched("서울 성동구 성수이로 118"))
    assert draft["address"] == "서울 성동구 성수이로 118"
    assert draft["address_source"] == "image+search"


def test_capture_with_conflicting_map_address_is_sent_to_review(monkeypatch):
    """비전이 읽은 주소와 지도 검색 주소가 다르면 주소를 바꾸지 않고 '확인 필요'로 내린다."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    monkeypatch.setattr(
        ai_extractor,
        "extract_fields_from_image",
        lambda *a, **k: {"name": "어니언 성수", "region": "성수동", "address": "서울 성동구 성수이로 78"},
    )
    monkeypatch.setattr(ai_extractor, "extract_fields", lambda *a, **k: None)
    monkeypatch.setattr(ai_extractor, "match_place", lambda *a, **k: _matched("서울 성동구 성수이로 118"))

    item = capture.extract_capture(0, __import__("base64").b64decode(PNG_B64), mime="image/png")
    assert item["draft"]["address"] == "서울 성동구 성수이로 78"
    assert item["draft"]["address_candidate"] == "서울 성동구 성수이로 118"
    assert "address" in item["needs_review"]
    assert any("주소" in warning for warning in item["warnings"])


# --------------------------------------------------------------------------- #
# C S3. 자동 저장 게이트(플래그 뒤)
# --------------------------------------------------------------------------- #


def _row(owner_id: str | None = "us_auto", url: str | None = "https://www.instagram.com/reel/abc/") -> dict:
    """SQLite Row처럼 키로 읽는 작업 행(테스트용)."""
    return {"owner_id": owner_id, "url": url, "text": None, "manual_save": 1, "folder_id": None}


def _clean_result(**overrides) -> dict:
    result = {
        "draft": {
            "name": "어니언 성수",
            "region": "성수동",
            "address": "서울 성동구 아차산로9길 8",
            "category": "카페",
            "lat": 37.5445,
            "lng": 127.0557,
            "coord_accuracy": "exact",
            "provider_place_id": "naver:1234",
        },
        "needs_review": [],
        "signals": {"auto_save_match": True, "multiple_place_count": 1},
        "candidates": [],
        "seek_text": False,
    }
    result.update(overrides)
    return result


def test_auto_save_flag_is_off_by_default(monkeypatch):
    monkeypatch.delenv("PINMAP_AUTO_SAVE_ENABLED", raising=False)
    assert jobs.auto_save_enabled() is False
    monkeypatch.setenv("PINMAP_AUTO_SAVE_ENABLED", "true")
    assert jobs.auto_save_enabled() is True


def test_strict_gate_accepts_a_clean_single_place():
    place = jobs._strict_auto_save_place(_clean_result(), _row())
    assert place is not None
    assert place["name"] == "어니언 성수"
    assert place["auto_save_mode"] == "strict"


def test_strict_gate_ignores_menu_review_only():
    assert jobs._strict_auto_save_place(_clean_result(needs_review=["menus"]), _row()) is not None


@pytest.mark.parametrize(
    "patch",
    [
        {"needs_review": ["address"]},
        {"needs_review": ["name"]},
        {"needs_review": ["coords"]},
        {"needs_review": ["region"]},
        {"seek_text": True},
        {"candidates": [{"name": "다른 가게"}]},
    ],
)
def test_strict_gate_rejects_unconfirmed_result(patch):
    assert jobs._strict_auto_save_place(_clean_result(**patch), _row()) is None


@pytest.mark.parametrize(
    "signals",
    [
        {"auto_save_match": True, "multiple_place_count": 5, "multiple_places": True},
        {"auto_save_match": True, "non_place_guard": True},
        {"auto_save_match": True, "region_label_hidden": True},
        {"auto_save_match": True, "multiple_addresses": True},
    ],
)
def test_strict_gate_rejects_multi_place_nonplace_and_label_conflict(signals):
    assert jobs._strict_auto_save_place(_clean_result(signals=signals), _row()) is None


def test_strict_gate_rejects_approx_coords_or_missing_map_match():
    approx = _clean_result()
    approx["draft"]["coord_accuracy"] = "approx"
    assert jobs._strict_auto_save_place(approx, _row()) is None
    unmapped = _clean_result()
    unmapped["draft"]["provider_place_id"] = None
    assert jobs._strict_auto_save_place(unmapped, _row()) is None


def test_strict_gate_rejects_conflicting_address_candidate():
    result = _clean_result()
    result["draft"]["address_candidate"] = "서울 성동구 성수이로 118"
    assert jobs._strict_auto_save_place(result, _row()) is None


def test_strict_gate_requires_owner_and_link():
    assert jobs._strict_auto_save_place(_clean_result(), _row(owner_id=None)) is None
    assert jobs._strict_auto_save_place(_clean_result(), _row(url=None)) is None


def test_job_does_not_auto_save_without_the_flag(client, login, monkeypatch):
    monkeypatch.delenv("PINMAP_AUTO_SAVE_ENABLED", raising=False)
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    job = client.post(
        "/api/place-analysis-jobs",
        json={"url": "https://www.instagram.com/reel/DtestAuto/", "idempotency_key": "auto-off"},
        headers=headers,
    ).json()["job"]
    # iOS 공유로 만든 작업처럼 수동 저장(manual_save=1)으로 바꾼다(7차 결정).
    with db.get_conn() as conn:
        conn.execute("UPDATE place_analysis_jobs SET manual_save=1 WHERE id=?", (job["id"],))
        conn.commit()
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda **kwargs: _clean_result())
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: None)
    assert jobs._run_job(job["id"]) is True
    after = client.get(f"/api/place-analysis-jobs/{job['id']}", headers=headers).json()["job"]
    assert after["saved_place_id"] is None


def test_job_auto_saves_a_clean_result_when_the_flag_is_on(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_AUTO_SAVE_ENABLED", "true")
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    job = client.post(
        "/api/place-analysis-jobs",
        json={"url": "https://www.instagram.com/reel/DtestAuto2/", "idempotency_key": "auto-on"},
        headers=headers,
    ).json()["job"]
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda **kwargs: _clean_result())
    monkeypatch.setattr(jobs, "_verify_link_location", lambda result: None)
    assert jobs._run_job(job["id"]) is True
    after = client.get(f"/api/place-analysis-jobs/{job['id']}", headers=headers).json()["job"]
    assert after["saved_place_id"], after
    with db.get_conn() as conn:
        place = conn.execute("SELECT name FROM places WHERE id=?", (after["saved_place_id"],)).fetchone()
    assert place["name"] == "어니언 성수"


def test_job_auto_save_keeps_existing_place_instead_of_a_duplicate(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_AUTO_SAVE_ENABLED", "true")
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    first = client.post(
        "/api/place-analysis-jobs",
        json={"url": "https://www.instagram.com/reel/DtestAuto3/", "idempotency_key": "auto-dup-1"},
        headers=headers,
    ).json()["job"]
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda **kwargs: _clean_result())
    monkeypatch.setattr(jobs, "_verify_link_location", lambda result: None)
    assert jobs._run_job(first["id"]) is True
    saved_id = client.get(f"/api/place-analysis-jobs/{first['id']}", headers=headers).json()["job"]["saved_place_id"]

    second = client.post(
        "/api/place-analysis-jobs",
        json={"url": "https://www.instagram.com/reel/DtestAuto4/", "idempotency_key": "auto-dup-2"},
        headers=headers,
    ).json()["job"]
    assert jobs._run_job(second["id"]) is True
    after = client.get(f"/api/place-analysis-jobs/{second['id']}", headers=headers).json()["job"]
    assert after["saved_place_id"] == saved_id
    with db.get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS n FROM places WHERE owner_id=(SELECT id FROM users WHERE id=?)", (session["user"]["id"],)
        ).fetchone()["n"]
    assert count == 1


# --------------------------------------------------------------------------- #
# F. 거리 이름을 상호명으로 읽은 오탐 막기
# --------------------------------------------------------------------------- #


def test_road_name_alone_is_not_a_place_name():
    from app.services import extractor

    result = extractor.extract_place(text="📍 퇴계로\n서울 중구 퇴계로 100\n맛집")
    assert result["draft"]["name"] == "이름 미확인"
    assert "name" in result["needs_review"]


def test_business_name_ending_in_road_suffix_is_kept():
    from app.services import extractor

    result = extractor.extract_place(text="📍 연남동 육회로\n서울 마포구 동교로 200\n육회 맛집 #연남동맛집")
    assert result["draft"]["name"] == "육회로"
