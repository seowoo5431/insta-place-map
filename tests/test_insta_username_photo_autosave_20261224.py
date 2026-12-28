"""인스타 공유 실서버 테스트(2026-12-24) P1·P2 회귀 테스트.

실서버 테스트(`insta-extract-test-2026-12-24/REPORT.md`, main `d094eb2`)에서 나온 두 이슈를 고정한다.

P1 — 아이디가 붙은 인스타 URL(`/<username>/(p|reel|tv)/<CODE>/`)은 원본 사진
(`source_photo_url`)이 비어 있었다(6/6 None, 아이디 없는 `/reel/<CODE>/` 1/1 성공).
`normalize_instagram_url`·`is_public_post_reference`가 `/p|reel|tv/<CODE>/`만 받아
og:image 를 버렸기 때문이다. 이제 아이디 접두 공개 게시물 경로도 정규화·사진 읽기를
허용하고, 프로필(`/username/`)·탐색(`/explore/...`) 같은 비게시물 경로는 계속 거부한다.

P2 — iOS 공유 엄격 자동 저장 게이트가 T1(`/ponyopick/reel/DcN0O2NihaV/`)의 잡음 후보
(해시태그 0.45 가브리살보쌈·보쌈, 같은 주소 다른 입점 0.6 춘천골) 때문에 막혀
`auto_save_match=true`·exact 좌표·kakao:12190577·주소가 모두 있어도 저장하지 않았다.
저신뢰 잡음 후보만 무시하도록 고치며, T5(`/hojoonnnn/reel/DcnY1z2JULM/`, 대전 맛집 5곳)처럼
실제 여러 곳·경쟁 상호 후보는 계속 자동 저장하지 않는다.
"""

from __future__ import annotations

import pytest

from app.services import extractor

PHOTO = (
    "https://scontent-sea5-1.cdninstagram.com/v/t51.82787-15/"
    "775243990_17984446173025333_5459108399094001555_n.jpg?stp=cmp1_dst-jpg_e35_s640x640_tt6"
)
OG_DESCRIPTION = '1,234 likes - 어니언 (@onion) on Instagram: "성수동 어니언 성수 오늘도 팡도르 7,000원"'

# 실서버 T1(`/ponyopick/reel/DcN0O2NihaV/`) 캡션 그대로.
CAPTION_T1 = (
    "대전 중리동에 숨어있는 23년 내공 가브리살 원조집\n직접담근 김치에 23년내공 족발까지 레전드 찐맛집\n\n"
    "#왕가장충동왕족발\n\n대전 중리동에는 연예인들 싸인 싹\n걸린 20년 넘은 족발 찐 맛집이 하나 있는데\n\n"
    "대전에서 처음 선보였다는 가브리살보쌈에\n직접 담근 보쌈김치 싸먹는게 레전드고\n\n"
    "23년 내공 촉촉쫄깃한 족발에\n매콤한 불족발은 소주 땡기는 맛인데\n\n"
    "여기 진짜 반칙은 촉촉한 가브리쌀 보쌈입니다\n대전에서 최초로 선보인 곳답게 원조는 다릅니다 ,,\n\n"
    "▪️< 왕가장충동왕족발 >\n◾️대전 대덕구 쌍청당로 8 1층\n▪️매일 15:00 ~ 24:00\n\n"
    "#대전가브리살보쌈 #대전보쌈  #대전족발 #중리동맛집"
)
# 실서버 T5(`/hojoonnnn/reel/DcnY1z2JULM/`) 캡션 그대로 — 대전 맛집 5곳.
CAPTION_T5 = (
    "대전 맛집 5개 소개합니다. 순서랑 순위는 무관하고 기준은 그냥 제가 좋아하고 자주 가는 곳들입니다.\n\n"
    "1.토미야\n월평동에 있는 우동 맛집\n토리텐 붓카케 : 9,500원\n"
    "차가운 쯔유를 부어 먹는 붓카케우동을 추천드려요. 주말에는 통계인재개발원 주차장 이용 가능합니다.\n\n"
    "2.피제리아다알리\n지족동에 있는 화덕피자 맛집\n마르게리따 : 23,000원\n\n"
    "3.돈태일\n대전 야구장 근처에 있는 일본식 돈카츠 맛집\n제주 난축맛돈 등심 : 18,000원\n\n"
    "4.숯골원냉면\n신성동에 있는 대전 대표 평냉 맛집.\n물냉면 : 11,000원\n\n"
    "5.버거베이트\n도안동에 본점이 있고 시청역 근처에도 지점이 있는 수제버거 맛집.\n더블치즈버거 : 11,900원\n\n"
    "#대전맛집 #대전현지인맛집 #대전맛집추천"
)


def _t1_result(url: str = "https://www.instagram.com/reel/DcN0O2NihaV/") -> dict:
    """실서버 T1 iOS 공유 작업 결과와 같은 모양(2026-12-24 18:57, saved_place_id=None)."""
    return {
        "draft": {
            "name": "왕가장충동왕족발",
            "region": "대덕구",
            "address": "대전 대덕구 쌍청당로 8",
            "category": "맛집",
            "category_detail": None,
            "menus": [],
            "summary": "직접 담근 보쌈김치와 가브리살보쌈, 족발을 맛볼 수 있는 20년 넘은 맛집.",
            "ai_summary": {"headline": "장충동 맛집", "bullets": [], "signals": {}},
            "tags": ["노포", "야식"],
            "lat": 36.36290514053813,
            "lng": 127.4354074448111,
            "coord_accuracy": "exact",
            "station": None,
            "price_range": None,
            "source_url": url,
            "source_photo_url": PHOTO,
            "source_text": CAPTION_T1,
            "source_platform": "instagram",
            "source_label": "인스타그램",
            "provider_place_id": "kakao:12190577",
            "canonical_place_key": "kakao:12190577",
        },
        "confidence": 0.76,
        "candidates": [
            {"name": "가브리살보쌈", "region": "대전", "source": "hashtag", "confidence": 0.45},
            {"name": "보쌈", "region": "대전", "source": "hashtag", "confidence": 0.45},
            {"name": "춘천골", "region": "춘천", "source": "address", "confidence": 0.6},
        ],
        "warnings": [],
        "source_platform": "instagram",
        "source_label": "인스타그램",
        "signals": {
            "has_url": True,
            "source_platform": "instagram",
            "is_instagram": True,
            "fetched_source": "instagram_og",
            "name_source": "ai",
            "matched_district": "대덕구",
            "multiple_places": False,
            "coord_source": "geocode",
            "hashtags": ["왕가장충동왕족발", "대전가브리살보쌈", "대전보쌈", "대전족발", "중리동맛집"],
            "ai_used": True,
            "ai_matched_place": True,
            "auto_save_match": True,
            "multiple_addresses": False,
            "multiple_place_count": 0,
            "candidate_count": 3,
            "provider_place_id": "kakao:12190577",
        },
        "needs_review": ["menus"],
        "seek_text": False,
        "saved": None,
    }


def _t5_result(url: str = "https://www.instagram.com/reel/DcnY1z2JULM/") -> dict:
    """실서버 T5 iOS 공유 작업 결과와 같은 모양(2026-12-24 18:57, saved_place_id=None)."""
    return {
        "draft": {
            "name": "토미야",
            "region": "대전",
            "address": None,
            "category": "맛집",
            "category_detail": None,
            "menus": [{"name": "토리텐 붓카케", "price": 9500}],
            "summary": "차가운 쯔유를 부어 먹는 붓카케우동을 추천해요.",
            "ai_summary": {"headline": "대전 맛집 · 토리텐 붓카케", "bullets": [], "signals": {}},
            "tags": [],
            "lat": None,
            "lng": None,
            "coord_accuracy": None,
            "station": None,
            "price_range": None,
            "source_url": url,
            "source_photo_url": None,
            "source_text": CAPTION_T5,
            "source_platform": "instagram",
            "source_label": "인스타그램",
            "provider_place_id": None,
            "canonical_place_key": None,
        },
        "confidence": 0.81,
        "candidates": [
            {"name": "피제리아다알리", "region": None, "source": "multi", "confidence": 0.7},
            {"name": "돈태일", "region": None, "source": "multi", "confidence": 0.7},
            {"name": "숯골원냉면", "region": None, "source": "multi", "confidence": 0.7},
            {"name": "버거베이트", "region": None, "source": "multi", "confidence": 0.7},
        ],
        "warnings": ["여러 곳(5곳)이 담긴 글이에요. 한 곳씩 저장하거나 ‘여러 곳 담기’로 나눠 담아 주세요."],
        "source_platform": "instagram",
        "source_label": "인스타그램",
        "signals": {
            "has_url": True,
            "source_platform": "instagram",
            "is_instagram": True,
            "fetched_source": "instagram_og",
            "name_source": "ai",
            "matched_district": "대전",
            "multiple_places": True,
            "coord_source": "block_uncertain",
            "hashtags": ["대전맛집", "대전현지인맛집", "대전맛집추천"],
            "ai_used": True,
            "ai_matched_place": False,
            "auto_save_match": False,
            "multiple_addresses": False,
            "multiple_place_count": 5,
            "location_review_reason": "multiple_place_block_uncertain",
            "candidate_count": 4,
            "provider_place_id": None,
        },
        "needs_review": ["address", "name", "coords"],
        "seek_text": True,
        "saved": None,
    }


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _extension_headers(client, session) -> dict[str, str]:
    credential = client.post(
        "/api/place-analysis-jobs/ios-share/registration",
        headers=_auth(session["access_token"]),
        json={"push_token": None},
    ).json()["credential"]
    return {"Authorization": f"Bearer {credential}"}


# --------------------------------------------------------------------------- #
# P1. 아이디가 붙은 인스타 URL — 정규화·공개 게시물 판정·원본 사진
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "raw,expected",
    [
        ("https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/", "https://www.instagram.com/reel/DcN0O2NihaV/"),
        (
            "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/?igsh=MTZ4YWJjZGVm",
            "https://www.instagram.com/reel/DcN0O2NihaV/",
        ),
        ("https://www.instagram.com/matnanyong/p/DcK66ELj7nC/", "https://www.instagram.com/p/DcK66ELj7nC/"),
        ("https://www.instagram.com/acn_bakery/tv/DgZxlHvzgad/", "https://www.instagram.com/tv/DgZxlHvzgad/"),
        ("https://www.instagram.com/acn_bakery/reels/DgZxlHvzgad/", "https://www.instagram.com/reel/DgZxlHvzgad/"),
        ("https://m.instagram.com/ponyopick/p/DcK66ELj7nC?igsh=abc", "https://www.instagram.com/p/DcK66ELj7nC/"),
        ("instagram.com/ponyopick/reel/DcN0O2NihaV", "https://www.instagram.com/reel/DcN0O2NihaV/"),
    ],
)
def test_username_prefixed_instagram_url_normalizes_to_canonical_post(raw, expected):
    assert extractor.normalize_instagram_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "https://www.instagram.com/ponyopick/",
        "https://www.instagram.com/explore/tags/daejeon/",
        "https://www.instagram.com/explore/reel/DcN0O2NihaV/",
        "https://www.instagram.com/stories/ponyopick/123456/",
        "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/extra/",
        "https://www.instagram.com/ponyopick/",
        "https://www.instagram.com/reel/",
        "https://www.instagram.com/ponyopick/status/123/",
    ],
)
def test_non_post_instagram_paths_are_still_rejected(raw):
    assert extractor.is_public_post_reference(raw, "instagram") is False
    assert extractor.is_public_post_reference(extractor.normalize_instagram_url(raw), "instagram") is False


@pytest.mark.parametrize(
    "raw",
    [
        "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/",
        "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/?igsh=MTZ4YWJjZGVm",
        "https://www.instagram.com/matnanyong/p/DcK66ELj7nC/",
        "https://www.instagram.com/acn_bakery/tv/DgZxlHvzgad/",
        "https://www.instagram.com/reel/DcN0O2NihaV/",
        "https://www.instagram.com/p/DcK66ELj7nC/",
    ],
)
def test_username_prefixed_public_post_reference_is_accepted(raw):
    assert extractor.is_public_post_reference(raw, "instagram") is True


def test_username_prefixed_url_keeps_og_image_as_source_photo():
    """P1 재현: `/username/reel/CODE/` 링크도 og:image 를 source_photo_url 로 남긴다."""
    result = extractor.extract_place(
        url="https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/?igsh=MTZ4YWJjZGVm",
        fetcher=lambda _: {
            "ok": True,
            "meta": {"og:title": "포뇨픽", "og:description": OG_DESCRIPTION, "og:image": PHOTO},
        },
        allow_network=False,
    )
    draft, signals = result["draft"], result["signals"]
    assert draft["source_url"] == "https://www.instagram.com/reel/DcN0O2NihaV/"
    assert draft["source_photo_url"] == PHOTO
    assert signals["fetched_source"] == "instagram_og"


@pytest.mark.parametrize(
    "raw",
    ["https://www.instagram.com/ponyopick/", "https://www.instagram.com/explore/tags/daejeon/"],
)
def test_profile_and_explore_pages_do_not_take_their_og_image_as_post_photo(raw):
    result = extractor.extract_place(
        url=raw,
        fetcher=lambda _: {
            "ok": True,
            "meta": {"og:title": "포뇨픽", "og:description": OG_DESCRIPTION, "og:image": PHOTO},
        },
        allow_network=False,
    )
    assert result["draft"]["source_photo_url"] is None


# --------------------------------------------------------------------------- #
# P2. 엄격한 iOS 공유 자동 저장 게이트 — 잡음 후보는 무시, 실제 경쟁 후보는 차단
# --------------------------------------------------------------------------- #
def test_strict_gate_passes_single_place_with_hashtag_and_address_noise():
    """P2 재현: T1은 잡음 후보 3건(해시태그 2·같은 주소 1)이 있어도 확실한 한 곳이라 저장된다."""
    from app.services import place_analysis_jobs as jobs

    row = {"owner_id": "u_test", "url": "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/"}
    automatic = jobs._strict_auto_save_place(_t1_result(), row)
    assert automatic is not None
    assert automatic["name"] == "왕가장충동왕족발"
    assert automatic["canonical_place_key"] == "kakao:12190577"
    assert automatic["source_photo_url"] == PHOTO
    assert automatic["auto_save_mode"] == "strict"


def test_ios_share_job_auto_saves_t1_single_place_with_noise_candidates(client, login, monkeypatch):
    from app.services import place_analysis_jobs as jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, session)
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda *, url, text, **options: _t1_result(url))

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/", "idempotency_key": "t1-noise-1"},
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
    assert places["items"][0]["name"] == "왕가장충동왕족발"
    assert places["items"][0]["source_photo_url"] == PHOTO


@pytest.mark.parametrize(
    "candidates,text_extra",
    [
        # 강한 근거로 본문에서 읽은 다른 상호 이름.
        ([{"name": "다른 가게", "source": "label", "confidence": 0.9}], ""),
        # 다중 장소 목록에서 읽은 경쟁 상호.
        ([{"name": "피제리아다알리", "region": None, "source": "multi", "confidence": 0.7}], ""),
        # 같은 주소의 다른 입점 후보라도 캡션 본문이 그 이름을 직접 적었으면 경쟁 후보다.
        ([{"name": "춘천골", "region": "춘천", "source": "address", "confidence": 0.6}],
         "\n춘천골 닭갈비도 가보세요"),
        # 출처·신뢰도를 알 수 없는 예전 모양의 후보는 보수적으로 막는다.
        ([{"name": "다른 가게"}], ""),
    ],
)
def test_strict_gate_still_blocks_competitive_candidates(candidates, text_extra):
    from app.services import place_analysis_jobs as jobs

    result = _t1_result()
    result["candidates"] = candidates
    result["draft"]["source_text"] = CAPTION_T1 + text_extra
    row = {"owner_id": "u_test", "url": "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/"}
    assert jobs._strict_auto_save_place(result, row) is None


def test_strict_gate_ignores_hashtag_noise_even_when_word_appears_in_body():
    """T1의 '가브리살보쌈'은 본문에도 나오는 해시태그 낱말이지만 잡음 후보(0.45)라 막지 않는다."""
    from app.services import place_analysis_jobs as jobs

    assert "가브리살보쌈" in CAPTION_T1
    result = _t1_result()
    result["candidates"] = [{"name": "가브리살보쌈", "region": "대전", "source": "hashtag", "confidence": 0.45}]
    row = {"owner_id": "u_test", "url": "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/"}
    assert jobs._strict_auto_save_place(result, row) is not None


def test_strict_gate_blocks_multi_place_list_t5():
    """T5(대전 맛집 5곳)는 실제 결과 모양 그대로 자동 저장되지 않는다."""
    from app.services import place_analysis_jobs as jobs

    row = {"owner_id": "u_test", "url": "https://www.instagram.com/hojoonnnn/reel/DcnY1z2JULM/"}
    result = _t5_result()
    assert jobs._strict_auto_save_place(result, row) is None
    # 여러 곳 신호가 빠져 있어도 실제 경쟁 후보(multi) 하나만으로도 막힌다.
    t5_names_only = _t1_result("https://www.instagram.com/reel/DcnY1z2JULM/")
    t5_names_only["candidates"] = [
        {"name": "피제리아다알리", "region": None, "source": "multi", "confidence": 0.7},
    ]
    assert jobs._strict_auto_save_place(t5_names_only, row) is None


def test_offline_extraction_of_t5_caption_is_flagged_multi_and_blocked():
    """실제 T5 캡션을 오프라인 추출해도 다중 5곳·경쟁 후보가 유지되어 자동 저장되지 않는다."""
    from app.services import place_analysis_jobs as jobs

    result = extractor.extract_place(text=CAPTION_T5, allow_network=False, allow_ai=False)
    signals = result["signals"]
    assert signals["multiple_places"] is True
    assert signals["multiple_place_count"] == 5
    assert any(
        candidate.get("source") == "multi" and candidate.get("confidence") == 0.7
        for candidate in result["candidates"]
    )
    row = {"owner_id": "u_test", "url": "https://www.instagram.com/hojoonnnn/reel/DcnY1z2JULM/"}
    assert jobs._strict_auto_save_place(result, row) is None


def test_ios_share_job_does_not_auto_save_t5_multi_place_list(client, login, monkeypatch):
    from app.services import place_analysis_jobs as jobs

    session = login()
    headers = _auth(session["access_token"])
    extension = _extension_headers(client, session)
    monkeypatch.setattr(jobs.extractor, "extract_place", lambda *, url, text, **options: _t5_result(url))

    created = client.post(
        "/api/place-analysis-jobs/ios-share",
        headers=extension,
        json={"url": "https://www.instagram.com/hojoonnnn/reel/DcnY1z2JULM/", "idempotency_key": "t5-multi-1"},
    )
    assert created.status_code == 202, created.text
    job_id = created.json()["job_id"]
    assert jobs._run_job(job_id)

    job = client.get(f"/api/place-analysis-jobs/{job_id}", headers=headers).json()["job"]
    assert job["status"] == "succeeded"
    assert job["saved_place_id"] is None
    assert "auto_save" not in (job["result"] or {})
    assert client.get("/api/places", headers=headers).json()["total"] == 0


def _unverified_t1() -> dict:
    """지도 확인 전 상태로 되돌린 T1 결과(잡음 후보 3건은 그대로)."""
    result = _t1_result()
    result["signals"].update(auto_save_match=False, ai_matched_place=False)
    result["draft"].update(lat=None, lng=None, coord_accuracy=None, provider_place_id=None, canonical_place_key=None)
    return result


def test_verify_link_location_ignores_noise_candidates(monkeypatch):
    """해시태그·같은 주소 입점 잡음 후보만 있으면 지도 교차 확인을 계속한다(2026-12-25)."""
    from app.services import place_analysis_jobs as jobs

    result = _unverified_t1()
    matched = {
        "name": "왕가장충동왕족발", "road_address": "대전 대덕구 쌍청당로 8",
        "address": "대전 대덕구 쌍청당로 8", "lat": 36.3629, "lng": 127.4354,
        "place_url": "https://place.map.kakao.com/12190577",
        "verified_for_auto_save": True, "ambiguous": False,
    }
    calls = []
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: calls.append(a) or matched)

    jobs._verify_link_location(result)

    assert len(calls) == 1
    assert result["signals"]["auto_save_match"] is True
    assert result["draft"]["provider_place_id"] == "kakao:12190577"
    assert jobs._strict_auto_save_place(result, {
        "owner_id": "u_test", "url": "https://www.instagram.com/ponyopick/reel/DcN0O2NihaV/",
    }) is not None


@pytest.mark.parametrize(
    "candidate",
    [
        {"name": "다른 가게", "source": "label", "confidence": 0.9},
        {"name": "피제리아다알리", "source": "multi", "confidence": 0.7},
        {"name": "출처 모름"},
    ],
)
def test_verify_link_location_still_skips_competitive_candidates(monkeypatch, candidate):
    from app.services import place_analysis_jobs as jobs

    result = _unverified_t1()
    result["candidates"] = [candidate]
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *a, **k: pytest.fail("경쟁 후보가 있으면 확인하지 않는다"))

    jobs._verify_link_location(result)

    assert result["signals"].get("auto_save_match") is False
