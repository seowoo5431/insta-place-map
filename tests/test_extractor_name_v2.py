"""5,000건 전수 검증(2026-12-13) 뒤 가게명 파서 정밀도 보강 테스트.

검증에서 나온 두 가지를 고정한다.

① 표지·첫 줄·괄호·해시태그에서 **안내문·홍보문·건물·메뉴·지역 조각**을 이름 후보에서 뺀다.
② 표지 한 줄에서만 나온 의심 후보는 `상호명:`처럼 확정된 이름이 아니므로 **AI·지도 검색을
   막지 않는다**(실서버 100건에서 AI가 맞힌 이름이 표지에 묻혀 오답이 된 25건).

모든 테스트는 네트워크 없이 돈다(지도 검색은 가짜 함수, `GEOCODE_PROVIDER=offline`).
"""

from __future__ import annotations

import pytest

from app.services import ai_extractor, extractor

INSTAGRAM_URL = "https://www.instagram.com/reel/Dbkt6WWoMky/"


def _extract(text: str, searcher=None):
    return extractor.extract_place(
        text=text,
        url=INSTAGRAM_URL,
        fetcher=lambda url: {"ok": False, "status": 200, "meta": {}, "html": "", "reason": "thin_meta"},
        instagram_oembed_fetcher=lambda url: {"ok": True, "title": text, "thumbnail_url": None},
        allow_network=False,
        allow_ai=False,
        searcher=searcher or (lambda query, limit=5, **_: {"items": []}),
    )


def _fake_ai(monkeypatch, name: str | None) -> None:
    monkeypatch.setattr(ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields",
        lambda text, **_: {"name": name, "region": None, "category": "맛집"},
    )


# --------------------------------------------------------------------------- #
# ① 이름 자리에 오는 안내문·건물·메뉴·지역 조각
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "caption",
    [
        "📍베테랑\n📍해당 게시물에 친구 태그\n📍부산 수영구 수영로 680 1층",
        "📍해림대게\n📍참여방법\n📍울산 동구 일산진1길 21",
        "📍청해루\n📍부곡맨션\n📍부산 해운대구 좌동로 12",
        "📍최호만두\n📍백궁지엔느주차전용빌딩\n📍성남시 분당구 판교역로 146",
    ],
)
def test_notice_and_building_marker_lines_are_not_names(caption):
    """표지 줄이 안내문·건물 이름이어도 다른 표지의 상호를 쓴다(실서버 #67·#69·#44·표본)."""
    result = _extract(caption)

    assert result["draft"]["name"] not in {
        "해당 게시물에 친구 태그",
        "참여방법",
        "부곡맨션",
        "백궁지엔느주차전용빌딩",
    }
    assert result["draft"]["name"] in {"베테랑", "해림대게", "청해루", "최호만두"}


def test_marker_line_with_separator_keeps_front_segment():
    """`느린커리 • 강릉시내 골목속 커리` → 앞 조각만 이름으로 쓴다."""
    result = _extract("📍느린커리 • 강릉시내 골목속 커리\n📍강원 강릉시 임영로 155")

    assert result["draft"]["name"] == "느린커리"


def test_marker_line_with_four_words_is_not_a_name():
    """설명문 네 낱말은 상호가 아니다(5,000건: 네 낱말 이상 35건 사용 가능 / 155건 오답)."""
    result = _extract("📍분당에서 파닭 하나로 건물 샀다는 치킨집\n#분당맛집")

    assert result["draft"]["name"] != "분당에서 파닭 하나로 건물 샀다는 치킨집"


def test_menu_and_notice_words_drop_the_candidate():
    """`연중무휴`·`제공내역`·`주물럭 반마리` 같은 줄은 상호가 아니다."""
    for body in ("연중무휴", "제공내역", "주물럭 반마리", "당첨자 발표", "내돈내산"):
        assert extractor._plausible_name(body, max_words=3) is None


def test_pure_admin_area_label_is_not_a_name():
    """`위치: 전남 구례군 산동면`처럼 행정구역만 적은 라벨은 상호가 아니다(실서버 #25)."""
    result = _extract("📍봉성피자\n위치 : 전남 구례군 산동면\n#구례맛집")

    assert result["draft"]["name"] == "봉성피자"


def test_hashtag_that_is_a_region_tag_prefix_is_not_a_name():
    """`#성남맛집`·`#성남카페`로 다시 쓰이는 `#성남`은 상호가 아니라 지역이다."""
    result = _extract("성남 블루리본 맛집 정리\n#성남맛집 #성남카페 #성남")

    assert result["draft"]["name"] != "성남"


def test_brand_name_ending_with_ri_is_not_a_region():
    """`오뜨르베이커리`처럼 `리`로 끝나는 상호를 지역으로 오해하지 않는다."""
    assert extractor._plausible_name("오뜨르베이커리") == "오뜨르베이커리"
    assert extractor._name_noise("오뜨르베이커리") is None


# --------------------------------------------------------------------------- #
# ② 의심 표지 이름은 AI·지도 검색을 막지 않는다
# --------------------------------------------------------------------------- #
def test_suspicious_marker_name_does_not_block_ai(monkeypatch):
    """확인되지 않는 표지 이름(`장어 2인`)이 AI가 읽은 상호를 덮지 않는다."""
    _fake_ai(monkeypatch, "치솟")
    caption = "📍장어 2인\n제주 흑돼지보다 맛있다는 장어구이\n서울 마포구 월드컵북로 12"

    result = extractor.extract_place(
        text=caption,
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )

    assert result["draft"]["name"] == "치솟"
    assert result["signals"]["name_source"] == "ai"
    assert result["signals"]["ai_used"] is True


def test_multiword_marker_name_without_support_defers_to_ai(monkeypatch):
    """캡션 어디에도 다시 나오지 않는 세 낱말 표지 이름은 AI가 고친다."""
    _fake_ai(monkeypatch, "바이닐하우스")
    caption = "📍전포에서 시원하게 즐기는\n부산 부산진구 전포대로 209번길 12"

    result = extractor.extract_place(
        text=caption,
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )

    assert result["draft"]["name"] == "바이닐하우스"


def test_confirmed_marker_name_is_not_replaced_by_ai(monkeypatch):
    """해시태그·본문에서 다시 확인되는 표지 이름은 AI가 다른 이름으로 덮지 않는다."""
    _fake_ai(monkeypatch, "다른집")
    caption = "📍수내역ㅣ베테랑\n경기 성남시 분당구 백현로101번길 17 1층 베테랑\n#수내맛집 #베테랑"

    result = extractor.extract_place(
        text=caption,
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )

    assert result["draft"]["name"] == "베테랑"
    assert result["signals"]["name_source"] == "marker"


def test_label_name_still_beats_ai(monkeypatch):
    """`상호명:`·`매장:`으로 밝힌 이름은 표지 의심 규칙과 상관없이 그대로 둔다."""
    _fake_ai(monkeypatch, "다른집")
    caption = "상호명: 천객가\n위치: 경기 부천시 원미구 상동로117번길 31 1층"

    result = extractor.extract_place(
        text=caption,
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )

    assert result["draft"]["name"] == "천객가"
    assert result["signals"]["name_source"] == "label"
