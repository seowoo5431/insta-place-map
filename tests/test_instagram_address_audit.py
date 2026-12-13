"""인스타 본문 주소 추출 4가지 수정(7차 점검) 회귀 테스트.

- 층·호 차이를 주소 불일치로 보지 않는다(`matches_place_address`).
- 상호가 없고 주소만 있는 캡션은 주소로 장소를 찾는다(`place_from_address`).
- 인스타 새 `og:description`(`82 likes, 10 comments - 아이디 - 날짜: "캡션"`) 접두사를 벗긴다.
- `서울특별시` · 시·도 생략 주소를 읽는다.
- 짧은 문장(`진짜 맛있었어요`)을 상호로 쓰지 않는다.
"""

from __future__ import annotations

import pytest

from app.services import extractor
from app.services import place_analysis_jobs as jobs


def _extract(text=None, url=None, fetcher=None, searcher=None):
    return extractor.extract_place(
        text=text,
        url=url,
        fetcher=fetcher,
        allow_network=False,
        searcher=searcher or (lambda query, limit=5, **_: {"items": []}),
    )


def _fetcher(description: str, title: str | None = None):
    def fetch(url: str):
        meta = {"og:description": description}
        if title:
            meta["og:title"] = title
        return {"ok": True, "status": 200, "meta": meta, "html": "", "final_url": url}

    return fetch


# --------------------------------------------------------------------------- #
# P0-1. 층·호·괄호 차이
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "cited",
    [
        "서울 성동구 성수이로 78",
        "서울 성동구 성수이로 78 2층",
        "서울 성동구 성수이로 78 (2층)",
        "서울 성동구 성수이로 78 101호",
        "서울 성동구 성수이로 78 B1",
        "서울특별시 성동구 성수이로 78 2층",
    ],
)
def test_floor_and_unit_do_not_make_addresses_conflict(cited):
    match = {"road_address": "서울 성동구 성수이로 78", "address": "서울 성동구 성수동2가 272-1"}
    assert extractor.matches_place_address(cited, match) is True


def test_different_building_number_still_conflicts():
    match = {"road_address": "서울 성동구 성수이로 78", "address": "서울 성동구 성수동2가 272-1"}
    assert extractor.matches_place_address("서울 성동구 성수이로 79", match) is False
    assert extractor.matches_place_address("", match) is False


def test_inside_parser_does_not_report_conflict_for_floor_address(monkeypatch):
    """실제 공유 모양: URL + `…14길 14 2층` 캡션 → address_conflict/seek_text 가 아니어야 한다."""
    matched = {
        "name": "천상가옥", "road_address": "서울 성동구 성수이로14길 14",
        "address": "서울 성동구 성수동2가 315-54", "lat": 37.54, "lng": 127.05,
        "place_url": "https://place.map.kakao.com/1", "verified_for_auto_save": True,
    }
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *args, **kwargs: matched)
    result = {
        "draft": {"name": "천상가옥", "region": "성수동", "address": "서울 성동구 성수이로14길 14 2층"},
        "signals": {"ai_matched_place": False},
        "needs_review": [],
    }
    jobs._verify_link_location(result)
    assert result["signals"].get("location_review_reason") is None
    assert result["draft"]["address"] == "서울 성동구 성수이로14길 14"
    assert "address" not in result["needs_review"]


def test_region_only_difference_is_not_a_conflict(monkeypatch):
    """캡션에 주소가 없어도 동 이름(성수동)과 도로명 주소가 같은 동네면 불일치가 아니다."""
    matched = {
        "name": "천상가옥", "road_address": "서울 성동구 성수이로14길 14",
        "address": "서울 성동구 성수동2가 315-54", "lat": 37.54, "lng": 127.05,
        "place_url": "https://place.map.kakao.com/1", "verified_for_auto_save": True,
    }
    monkeypatch.setattr(jobs.extractor, "match_shared_place", lambda *args, **kwargs: matched)
    result = {"draft": {"name": "천상가옥", "region": "성수동"}, "signals": {}, "needs_review": []}
    jobs._verify_link_location(result)
    assert result["signals"].get("location_review_reason") is None


# --------------------------------------------------------------------------- #
# P0-3. 상호 없이 주소만 있는 캡션
# --------------------------------------------------------------------------- #
VINEYARD = {
    "name": "성수연방",
    "road_address": "서울 성동구 성수이로14길 14",
    "address": "서울 성동구 성수동2가 315-54",
    "lat": 37.5433,
    "lng": 127.0521,
    "place_url": "https://place.map.kakao.com/1501931765",
    "category": "음식점",
}


def test_address_only_caption_finds_name_by_address_not_sentence():
    calls: list[str] = []

    def searcher(query, limit=5, **_):
        calls.append(query)
        return {"items": [VINEYARD]}

    result = _extract(
        text="오늘 다녀온 곳 🥐\n서울 성동구 성수이로14길 14 2층\n진짜 맛있었어요\n#성수카페 #성수동맛집",
        searcher=searcher,
    )
    draft = result["draft"]
    assert draft["address"] == "서울 성동구 성수이로14길 14 2층"
    assert draft["name"] == "성수연방", draft["name"]  # '진짜 맛있었어요' 가 아니다
    assert result["signals"]["name_source"] == "address_search"
    assert draft["coord_accuracy"] == "exact"
    assert any(call.startswith("서울 성동구 성수이로14길 14") for call in calls)


def test_two_shops_at_one_address_are_left_as_candidates():
    """같은 주소의 가게가 둘이면 상호를 강제로 고르지 않는다(같은 건물 오탐 방지)."""

    def searcher(query, limit=5, **_):
        return {"items": [VINEYARD, {**VINEYARD, "name": "오토김밥 성수점", "place_url": "https://place.map.kakao.com/2"}]}

    result = _extract(
        text="오늘 다녀온 곳 🥐\n서울 성동구 성수이로14길 14 2층\n진짜 맛있었어요\n#성수카페 #성수동맛집",
        searcher=searcher,
    )
    draft = result["draft"]
    assert draft["name"] == "이름 미확인", draft["name"]
    assert result["signals"]["name_source"] != "address_search"
    # 같은 주소의 다른 상호는 고를 수 있는 후보로 남는다.
    names = [item["name"] for item in result["candidates"]]
    assert "오토김밥 성수점" in names
    assert "name" in result["needs_review"]


def test_confident_name_is_not_replaced_by_address_search():
    calls: list[str] = []

    def searcher(query, limit=5, **_):
        calls.append(query)
        return {"items": [VINEYARD]}

    result = _extract(text="📍천상가옥\n서울 성동구 성수이로14길 14", searcher=searcher)
    assert result["draft"]["name"] == "천상가옥"
    assert calls == []  # 상호가 확실하면 주소 검색을 하지 않는다.


def test_short_sentence_is_not_used_as_name():
    assert extractor._looks_like_sentence("진짜 맛있었어요") is True
    assert extractor._looks_like_sentence("성수연방") is False


# --------------------------------------------------------------------------- #
# P1-1. 인스타 새 og:description 접두사
# --------------------------------------------------------------------------- #
def test_new_instagram_description_prefix_is_stripped():
    caption = extractor._caption_from_description(
        '82 likes, 10 comments - gia_jihye - July 16, 2022: "#성수카페 #천상가옥\\n올라가면서도 예뻤던 곳"'
    )
    assert caption.startswith("#성수카페")
    assert "likes" not in caption.splitlines()[0]


def test_old_instagram_description_prefix_still_works():
    caption = extractor._caption_from_description('1,234 likes, 56 comments - 어니언 (@onion) on Instagram: "성수동 어니언"')
    assert caption == "성수동 어니언"


def test_marker_on_first_line_is_read_with_new_description_format():
    description = '82 likes, 10 comments - gia_jihye - July 16, 2022: "📍성수동 대림창고\\n서울 성동구 성수이로 78\\n아메리카노 6,500원"'
    result = _extract(url="https://www.instagram.com/reel/CgEWa8Ip_E5/", fetcher=_fetcher(description))
    assert result["draft"]["name"] == "대림창고"
    assert result["signals"]["name_source"] in {"marker", "first_line"}


# --------------------------------------------------------------------------- #
# P1-2. 주소 정규식
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("서울특별시 성동구 뚝섬로7길 7 1층", "서울특별시 성동구 뚝섬로7길 7 1층"),
        ("서울 성동구 성수이로 78 2층", "서울 성동구 성수이로 78 2층"),
        ("성수이로 78 2층", "성수이로 78 2층"),
        ("경기도 성남시 분당구 판교역로 235", "경기도 성남시 분당구 판교역로 235"),
    ],
)
def test_address_patterns_read_full_and_short_forms(text, expected):
    assert extractor._address_from(text) == expected


def test_missing_sido_address_survives_into_draft():
    result = _extract(text="📍대림창고\n성수이로 78 2층\n분위기 좋아요")
    assert result["draft"]["address"] == "성수이로 78 2층"
