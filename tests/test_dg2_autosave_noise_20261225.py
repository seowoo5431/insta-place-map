"""2026-12-25 실기기 `0.2.0 (1731)` 제보 — 인스타 릴스 `/reel/Dg2Km0cRDNL/` 자동 저장 회귀 테스트.

실서버(main `14350a6`)에서 이 릴스를 iOS 공유하면 자동 저장이 막혀 `장소 저장하기` 확인
화면이 떴다. 원인은 캡션의 `매장: 대왕꽈배기&호떡`(label 0.9)이 같은 가게의 지도 표기
`대왕꽈배기호떡`(kakao:1830257017)과 `&` 하나만 달라 **다른 후보**로 남은 것이었다.
그 후보가 (1) 지도 교차 확인(`_verify_link_location`)을 건너뛰게 하고 (2) 엄격 자동 저장
게이트(`_candidate_blocks_strict_auto_save`)를 막았다.

같은 주소의 다른 입점 후보 `만원족발`·`크라운 콜라택`(address 0.6, 캡션에 이름 없음)은
예전처럼 잡음으로 무시하고, 진짜 다중 맛집 리스트(T5)는 계속 막힌다.
"""

from __future__ import annotations

import pytest

from app.services import extractor

DG2_URL = "https://www.instagram.com/reel/Dg2Km0cRDNL/"
DG2_ADDRESS = "인천 부평구 부흥로304번길 27"
DG2_PLACE_URL = "https://place.map.kakao.com/1830257017"

# 실서버 추출 캡션 그대로(2026-12-25 18:13 KST).
CAPTION_DG2 = (
    "대왕 호떡 3개를 5천 원에 팔고 있지만 꿀이 쥐꼬리만큼 들어간다며 논란된 호떡집입니다.\n\n"
    "큼지막한 호떡을 저렴하게 먹을 수 있는 곳인데요.\n\n"
    "일각에서는 기름이 너무 많고 밀가루 맛만 난다는 아쉬운 반응도 있지만, 그래도 추운 겨울에 갓 튀겨낸 뜨끈한 호떡만큼 맛있는 간식은 없는 것 같습니다.\n\n"
    "🖍️매장: 대왕꽈배기&호떡\n"
    "🖍️위치: 인천 부평구 부흥로304번길 27 라동 18호\n\n"
    "🖍️불펌 및 크롤링 금지 ⓒ먹세권\n\n"
    "⸻\n\n"
    "This hotteok shop sells three giant Korean sweet pancakes for just ₩5,000, but has sparked debate over the tiny amount of sweet filling inside.\n\n"
    "Despite their generous size and affordable price, some customers complain that they’re too greasy and taste mostly of flour.\n\n"
    "Still, nothing quite beats a freshly fried, piping-hot hotteok on a cold winter day.\n\n"
    "🖍️Place: Giant Twisted Doughnuts & Hotteok\n"
    "🖍️Location: Unit 18, Building D, 27 Buheung-ro 304beon-gil, Bupyeong-gu, Incheon, South Korea\n\n"
    "🖍️Do not copy or repost ⓒmuksegwon\n\n"
    "#인천맛집 #부평시장 #호떡맛집 #Koreanfood #Koreanstreetfood"
)


def _kakao_place(name: str, pid: int, category: str, lat: float, lng: float) -> dict:
    return {
        "name": name,
        "place_url": f"https://place.map.kakao.com/{pid}",
        "lat": lat,
        "lng": lng,
        "road_address": DG2_ADDRESS,
        "address": "인천 부평구 부평동 123-4",
        "category": category,
        "category_group": "맛집",
        "precision": "exact",
    }


# 실서버 카카오 주소 역검색과 같은 모양: 같은 주소에 대왕꽈배기호떡·만원족발·크라운 콜라택.
DG2_MAP_ITEMS = [
    _kakao_place("대왕꽈배기호떡", 1830257017, "음식점 > 분식", 37.4970499476057, 126.726671147257),
    _kakao_place("만원족발", 111, "음식점 > 한식 > 족발", 37.4971, 126.7267),
    _kakao_place("크라운 콜라택", 222, "음식점 > 양식", 37.4972, 126.7268),
]


def _dg2_result() -> dict:
    """실서버 iOS 공유 작업 결과와 같은 모양(2026-12-25 18:13, auto_save 없음)."""
    return {
        "draft": {
            "name": "대왕꽈배기호떡",
            "region": "부평구",
            "address": DG2_ADDRESS,
            "category": "맛집",
            "category_detail": None,
            "menus": [{"name": "t pancakes for just", "price": 5000}],
            "summary": "대왕 호떡 3개를 5천 원에 팔고 있지만 꿀이 쥐꼬리만큼 들어간다며 논란된 호떡집입니다",
            "ai_summary": {"headline": "부평구 맛집 · t pancakes for just", "bullets": [], "signals": {}},
            "tags": ["가성비"],
            "lat": 37.4970499476057,
            "lng": 126.726671147257,
            "coord_accuracy": "exact",
            "station": None,
            "price_range": {"min": 5000, "max": 5000, "avg": 5000, "count": 1, "label": "5,000원"},
            "source_url": DG2_URL,
            "source_photo_url": "https://scontent-den2-1.cdninstagram.com/dg2.jpg",
            "source_text": CAPTION_DG2,
            "source_platform": "instagram",
            "source_label": "인스타그램",
            "provider_place_id": "kakao:1830257017",
            "canonical_place_key": "kakao:1830257017",
        },
        "confidence": 0.75,
        "candidates": [
            {"name": "대왕꽈배기&호떡", "region": None, "source": "label", "confidence": 0.9},
            {"name": "만원족발", "region": "부평구", "source": "address", "confidence": 0.6},
            {"name": "크라운 콜라택", "region": "부평구", "source": "address", "confidence": 0.6},
        ],
        "warnings": [],
        "source_platform": "instagram",
        "source_label": "인스타그램",
        "signals": {
            "has_url": True,
            "source_platform": "instagram",
            "is_instagram": True,
            "fetched_source": "instagram_oembed",
            "name_source": "address_search",
            "matched_district": "부평구",
            "multiple_places": False,
            "coord_source": "resolved",
            "hashtags": ["인천맛집", "부평시장", "호떡맛집", "Koreanfood", "Koreanstreetfood"],
            "ai_matched_place": False,
            "auto_save_match": False,
            "multiple_addresses": False,
            "multiple_place_count": 0,
            "candidate_count": 3,
            "provider_place_id": "kakao:1830257017",
        },
        "needs_review": [],
        "seek_text": False,
        "saved": None,
    }


def _matched_dg2() -> dict:
    return {
        "name": "대왕꽈배기호떡",
        "road_address": DG2_ADDRESS,
        "address": "인천 부평구 부평동 123-4",
        "lat": 37.4970499476057,
        "lng": 126.726671147257,
        "place_url": DG2_PLACE_URL,
        "ambiguous": False,
        "verified_for_auto_save": True,
    }


# --------------------------------------------------------------------------- #
# 1. 기호만 다른 같은 이름은 같은 가게
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "candidate,name,expected",
    [
        ("대왕꽈배기&호떡", "대왕꽈배기호떡", True),
        ("대왕꽈배기 호떡", "대왕꽈배기호떡", True),
        ("대왕꽈배기 · 호떡", "대왕꽈배기호떡", True),
        ("A&B 카페", "AB카페", True),
        ("성수동 대왕꽈배기호떡", "대왕꽈배기호떡", True),
        ("만원족발", "대왕꽈배기호떡", False),
        ("크라운 콜라택", "대왕꽈배기호떡", False),
    ],
)
def test_same_place_name_ignores_punctuation_and_spacing(candidate, name, expected):
    assert extractor._same_place_name(candidate, name, "부평구") is expected


# --------------------------------------------------------------------------- #
# 2. 실서버 캡션을 오프라인 재현 — 기호 변형 후보가 사라진다
# --------------------------------------------------------------------------- #
def test_offline_extraction_of_dg2_drops_ampersand_variant_candidate():
    """실서버 Dg2 결과(캡션 label `대왕꽈배기&호떡` + 같은 주소 잡음 2)를 네트워크 없이 재현."""
    result = extractor.extract_place(
        url=DG2_URL,
        fetcher=lambda url: {"ok": False, "status": 200, "meta": {}, "html": "<html>login</html>", "final_url": url},
        instagram_oembed_fetcher=lambda url: {"ok": True, "title": CAPTION_DG2, "author_name": "muksegwon"},
        allow_network=False,
        allow_ai=False,
        searcher=lambda query, limit=5, **_: {"items": DG2_MAP_ITEMS},
    )
    draft, signals = result["draft"], result["signals"]
    assert draft["name"] == "대왕꽈배기호떡"
    assert signals["name_source"] == "address_search"
    assert draft["address"] == DG2_ADDRESS
    assert draft["provider_place_id"] == "kakao:1830257017"
    assert signals["multiple_places"] is False
    # 기호만 다른 `대왕꽈배기&호떡`은 같은 가게라 후보에서 빠지고, 같은 주소 잡음만 남는다.
    assert [item["name"] for item in result["candidates"]] == ["만원족발", "크라운 콜라택"]
    assert all(item["source"] == "address" and item["confidence"] == 0.6 for item in result["candidates"])
    # 캡션 본문에 없는 주소 잡음이라 자동 저장을 막지 않는다.
    row = {"owner_id": "u_test", "url": DG2_URL}
    result["signals"]["auto_save_match"] = True
    from app.services import place_analysis_jobs as jobs

    assert jobs._strict_auto_save_place(result, row) is not None


# --------------------------------------------------------------------------- #
# 3. 엄격 자동 저장 게이트 — 기호 변형 label 후보가 남아 있어도 막지 않는다
# --------------------------------------------------------------------------- #
def test_strict_gate_ignores_same_store_label_candidate_with_ampersand():
    from app.services import place_analysis_jobs as jobs

    result = _dg2_result()
    result["signals"]["auto_save_match"] = True
    assert any(c["name"] == "대왕꽈배기&호떡" for c in result["candidates"])
    row = {"owner_id": "u_test", "url": DG2_URL}
    automatic = jobs._strict_auto_save_place(result, row)
    assert automatic is not None
    assert automatic["name"] == "대왕꽈배기호떡"
    assert automatic["canonical_place_key"] == "kakao:1830257017"
    assert automatic["auto_save_mode"] == "strict"


def test_candidate_blocks_strict_auto_save_still_blocks_other_label_store():
    from app.services import place_analysis_jobs as jobs

    draft = _dg2_result()["draft"]
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "대왕꽈배기&호떡", "source": "label", "confidence": 0.9}, draft
    ) is False
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "만원족발", "source": "address", "confidence": 0.6}, draft
    ) is False
    assert jobs._candidate_blocks_strict_auto_save(
        {"name": "만원족발", "source": "label", "confidence": 0.9}, draft
    ) is True


def test_verify_link_location_sets_auto_save_match_for_dg2(monkeypatch):
    from app.services import place_analysis_jobs as jobs

    result = _dg2_result()
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda name, region, address, **_: _matched_dg2())
    jobs._verify_link_location(result)
    assert result["signals"]["auto_save_match"] is True
    assert result["signals"].get("location_review_reason") is None
    assert result["draft"]["provider_place_id"] == "kakao:1830257017"
    row = {"owner_id": "u_test", "url": DG2_URL}
    assert jobs._strict_auto_save_place(result, row) is not None


# --------------------------------------------------------------------------- #
# 4. iOS 공유 작업 끝까지 — 자동 저장(created) + 사진·이름 유지
# --------------------------------------------------------------------------- #
def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _extension_headers(client, session) -> dict[str, str]:
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration",
        headers=_auth(session["access_token"]),
        json={"push_token": None},
    ).json()["credential"]
    return {"Authorization": f"Bearer {credential}"}


def test_ios_share_job_auto_saves_dg2_single_place(client, login, monkeypatch):
    from app.services import place_analysis_jobs as jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, session)
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda *, url, text, **options: _dg2_result())
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda name, region, address, **_: _matched_dg2())

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": DG2_URL, "idempotency_key": "dg2-ampersand-1"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert jobs._run_job(job_id)

    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"]
    assert job["result"]["auto_save"] == "created"
    places = client.get("/api/places", headers=headers).json()
    assert places["total"] == 1
    assert places["items"][0]["name"] == "대왕꽈배기호떡"
    assert places["items"][0]["address"] == DG2_ADDRESS
