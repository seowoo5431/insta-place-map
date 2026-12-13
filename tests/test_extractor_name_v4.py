"""4차 이름 정확도 보강(10,000건 오답 분석) — 주소 줄 꼬리 상호·머리줄·이모지 줄.

각 테스트는 10,000건 학습 데이터에서 실제로 틀렸던 표기를 그대로 옮겨 왔다.
"""

from __future__ import annotations

import pytest

from app.services import extractor


def _extract(caption: str, allow_ai: bool = False) -> dict:
    def stub_fetcher(_url, *, follow_redirects=True):
        return {"ok": False, "meta": {}, "html": "", "reason": "thin_meta"}

    def stub_searcher(_query=None, *, limit=5, **_kwargs):
        return {"items": []}

    def stub_oembed(_url):
        return {"ok": True, "title": caption, "thumbnail_url": None}

    return extractor.extract_place(
        url="https://www.instagram.com/p/abc123/",
        text="",
        fetcher=stub_fetcher,
        searcher=stub_searcher,
        instagram_oembed_fetcher=stub_oembed,
        allow_ai=allow_ai,
    )


def _name(caption: str) -> tuple[str, str]:
    result = _extract(caption)
    return result["draft"]["name"], result["signals"]["name_source"]


# --------------------------------------------------------------------------- #
# 1) 주소가 적힌 줄의 주소 뒤에 붙은 상호
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("caption", "expected"),
    [
        # `📍` 줄에 주소 + 건물 + 상호를 한 줄로 쓴 표기.
        ("📍전남 나주시 상야1길 21 킹덤프라자 b동 202호 재간댁삼겹살\n⏰ 17:00 - 22:00", "재간댁삼겹살"),
        # `위치` 라벨 아래 주소 줄 끝에 상호.
        ("분위기도 좋고 오리고기도 좋았어요\n\n위치\n광주 서구 마륵동 619-4 오리온", "오리온"),
        # `주소 :` 라벨 + 주소 + 1층 + 상호.
        ("주소 : 광주 북구 무등로202번길 26 1층 차즈카", "차즈카"),
    ],
)
def test_name_after_address_on_same_line(caption, expected):
    name, source = _name(caption)
    assert name == expected
    assert source in {"address_tail", "marker", "label"}


@pytest.mark.parametrize(
    "caption",
    [
        # 주소 뒤에 오는 위치 설명·문장은 상호가 아니다.
        "📍부산 기장군 일광읍 이화로3 동해선 일광역 바로 앞\n⏰ 08:00-21:00",
        "📍부산 영도구 절영로35번길 16 1층\n🏷 한돈 모듬 (2-3인분) 45,500원",
        "📍광주 북구 서방로 78-1\n⏰ 10:30 - 21:00 · 세트 1만원대에 먹을 수 있어요",
    ],
)
def test_address_tail_rejects_landmark_and_sentence(caption):
    name, _source = _name(caption)
    assert name == "이름 미확인"


def test_address_tail_does_not_take_address_fragment():
    # `가 40-160`·`송파동 51-10`처럼 주소 조각이 상호로 올라오면 안 된다.
    assert extractor._name_after_address("📍송파동 51-10", "51-10") is None


# --------------------------------------------------------------------------- #
# 2) `@동네, 상호` 머리줄은 표지보다 먼저
# --------------------------------------------------------------------------- #
def test_handle_header_beats_address_bullet():
    caption = (
        "@운암동, 국일현방\n\n"
        "🏆 3만원 식사권 3팀 증정!\n"
        "✔ 참여 방법\n"
        "1️⃣ @gwangju__gomgom 팔로우\n"
        "- 주소ㅣ광주 북구 대자로 54\n"
    )
    name, source = _name(caption)
    assert name == "국일현방"
    assert source == "header"


# --------------------------------------------------------------------------- #
# 3) 이모지로 시작하는 가게 줄
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("caption", "expected"),
    [
        ("🍜 광주에 있는 가성비쩔 3000원 짜장면 🍜\n음식이 훌륭해요\n\n- \n\n🍜 원보\n📍광주 북구 서방로 78-1", "원보"),
        ("🤍 야끼니꾸 카나야 @yakiniku_kanaya\n광주 동구 동명로26번길 29-3", "야끼니꾸 카나야"),
        ("이벤트 중이에요\n👉🏻 샤브올데이\n⏰ 11:00-21:30", "샤브올데이"),
    ],
)
def test_emoji_line_name(caption, expected):
    name, _source = _name(caption)
    assert name == expected


@pytest.mark.parametrize(
    "body",
    [
        "이렇게 예쁜데? 안가?",
        "눈내리는 시간",
        "여기 진짜 맛있어요",
        "저장해두고 가보세요",
    ],
)
def test_emoji_sentence_is_not_name(body):
    # 이모지 줄은 마지막 후보라, 문장·수식구는 이름으로 쓰지 않는다.
    assert extractor._emoji_body_ok(body) is False


# --------------------------------------------------------------------------- #
# 4) 첫 줄 `동네 상호` — 사전에 없는 동네도 앞에서 뗀다
# --------------------------------------------------------------------------- #
def test_region_prefixed_first_line_keeps_name():
    # `만찬코다리`는 `리`로 끝나 예전에는 행정구역 이름으로 오인돼 통째로 버려졌다.
    caption = "봉선동 만찬코다리👀\n\n밥도둑 제대로 만나고 싶으면 여기\n\n📍 광주 남구 봉선중길 2"
    name, _source = _name(caption)
    assert "만찬코다리" in name


# --------------------------------------------------------------------------- #
# 5) 표지 줄 끝 `#상호` > 동네+업종
# --------------------------------------------------------------------------- #
def test_marker_tag_beats_region_category():
    caption = "📌첨단 고양이카페 #냥스테이\n\n• 광산구 월계동 874-12 2층\n• 매일 12:00 - 20:00"
    name, _source = _name(caption)
    assert name == "냥스테이"


def test_marker_leading_area_token_is_stripped():
    caption = "🏡용봉동 독구\n🏡하남동 메종드프렛즐\n#광주휘낭시에"
    name, _source = _name(caption)
    assert name == "독구"


def test_brand_with_maitneun_is_not_junk():
    # `더맛있는족발보쌈`처럼 상호 안에 `맛있는`이 들어간 이름을 버리지 않는다.
    caption = "📍 #양산동 #더맛있는족발보쌈\n주소: 광주 북구 양산택지로 28"
    name, _source = _name(caption)
    assert name == "더맛있는족발보쌈"


# --------------------------------------------------------------------------- #
# 6) 지도가 찾은 공식 상호 채택 규칙
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("caption_name", "map_name"),
    [
        ("금나연손칼국수", "금나연손수제비"),
        ("로하다", "수완지구 로하다베이커리"),
        ("다다미", "다다미 군자"),
        ("송경솥밥", "송경솥밥 동명점"),
    ],
)
def test_map_name_preferred_for_same_place(caption_name, map_name):
    assert extractor._map_name_preferred(caption_name, map_name, None, {}) is True


@pytest.mark.parametrize(
    ("caption_name", "map_name"),
    [
        ("마니마니조개구이", "홍콩반점"),
        ("버추얼 팝업스페이스", "맥도날드"),
    ],
)
def test_map_name_not_preferred_for_other_place(caption_name, map_name):
    assert extractor._map_name_preferred(caption_name, map_name, None, {}) is False


def test_latin_hangul_swap_needs_matching_address():
    matched = {"address": "광주 동구 동명로 52", "road_address": "광주 동구 동명로 52"}
    assert extractor._map_name_preferred("CAP", "캡", "광주 동구 동명로 52", matched) is True
    assert extractor._map_name_preferred("POPUP", "팝업", "서울 마포구 와우산로 1", matched) is False


# --------------------------------------------------------------------------- #
# 7) AI에는 규칙 후보를 '참고'로 넘긴다
# --------------------------------------------------------------------------- #
def test_ai_receives_rule_candidates(monkeypatch):
    from app.services import ai_extractor

    seen: dict = {}

    def fake_fields(text, *, name=None, region=None, category=None, candidates=None, timeout=0, tag_vocab=None):
        seen["candidates"] = list(candidates or [])
        return {"name": "다다미 군자"}

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    monkeypatch.setattr(ai_extractor, "extract_fields", fake_fields)
    monkeypatch.setattr(ai_extractor, "available", lambda *_a, **_k: True)
    monkeypatch.setattr(
        ai_extractor,
        "match_place",
        lambda *_a, **_k: None,
    )
    caption = "📍다다미 군자\n📍서울 광진구 동일로 123\n#군자블루리본"
    result = _extract(caption, allow_ai=True)
    assert result["signals"]["ai_attempted"] is True
    assert "다다미 군자" in seen["candidates"]


# --------------------------------------------------------------------------- #
# 8) 계정 시리즈 태그(`#부산언니_울산`)는 가게명이 아니다
# --------------------------------------------------------------------------- #
def test_account_series_hashtags_are_not_names():
    caption = (
        "전국 맵짱들 다 집합해~\n울산 #서생공주칼국수\n\n"
        "🌡️울산 #서생공주칼국수\n📍울산 울주군 서생면 연산3길 16\n"
        "🏷#부산언니_울산 | #부산언니_지역명 검색해봐 !\n"
    )
    name, _source = _name(caption)
    assert name == "서생공주칼국수"
    assert extractor._series_tag("부산언니_울산") is True
    assert extractor._series_tag("숲길정육점") is False


def test_notice_line_is_not_name():
    assert extractor._name_noise("유의사항") == "junk_word"
    assert extractor._name_noise("신규/리뉴얼 오픈") is not None
