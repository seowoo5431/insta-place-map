"""10,000건 전수 검증(2026-12-13) 뒤 3차 보강 테스트.

검증에서 남은 두 병목을 고정한다.

① 표지 줄의 세기를 나눈다 — `✔ 식사`·`– 식후 커피` 같은 체크리스트·메뉴 불릿이
   아래 `📍상호`보다 먼저 이름이 되던 자리(실서버 100건 3건·10,000건 표지 오답).
② 해시태그 조각(지역·업종·일반어)과 목록 번호·층·가격 껍데기를 이름 후보에서 뺀다
   (`#광주밥집` 1,020건, `1. 대보장`, `1~3층 몽하스`, `도쿄브릿지 3만원*2팀`).

모든 테스트는 네트워크 없이 돈다(지도 검색은 가짜 함수, `GEOCODE_PROVIDER=offline`).
"""

from __future__ import annotations

from app.services import ai_extractor, extractor

INSTAGRAM_URL = "https://www.instagram.com/reel/Dbkt6WWoMky/"


def _extract(text: str, searcher=None, allow_ai: bool = False):
    return extractor.extract_place(
        text=text,
        url=INSTAGRAM_URL,
        fetcher=lambda url: {"ok": False, "status": 200, "meta": {}, "html": "", "reason": "thin_meta"},
        instagram_oembed_fetcher=lambda url: {"ok": True, "title": text, "thumbnail_url": None},
        allow_network=False,
        allow_ai=allow_ai,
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
# ① 표지 줄 세기: 핀 > 번호 항목 > 불릿
# --------------------------------------------------------------------------- #
def test_checklist_menu_lines_do_not_beat_the_pin_line():
    """`✔ 식사`·`✔ 시간제한 없음`이 아래 `📍마니마니조개구이`를 이기지 않는다."""
    caption = (
        "🦪 A세트 구성\n"
        "✔ 식사\n"
        "(매운탕 / 해물라면 선택)\n"
        "✔ 시간제한 없음\n"
        "📍마니마니조개구이\n"
        "📍충남 보령시 해수욕장4길 26\n"
        "#대천맛집 #마니마니조개구이"
    )
    result = _extract(caption)

    assert result["draft"]["name"] == "마니마니조개구이"
    assert result["signals"]["name_source"] == "marker"


def test_numbered_brand_list_takes_the_first_brand():
    """여러 곳 글의 번호 항목(❶)은 첫 가게가 대표다(`❶ 다다미 군자`)."""
    caption = (
        "🗒️ 브랜드 정보\n"
        "❶ 다다미 군자\n"
        "📍 서울 광진구 능동로36길 53\n"
        "❷ 오스트리아 현\n"
        "📍 서울 광진구 능동로 237 1층\n"
        "#군자맛집 #군자블루리본"
    )
    result = _extract(caption)

    assert result["draft"]["name"].startswith("다다미")


def test_pin_line_beats_earlier_list_lines():
    """앞에 온 불릿 줄이 아니라 `📌` 줄의 상호를 쓴다(체크리스트·메뉴 나열형)."""
    caption = (
        "✔ 밥도둑 순두부찌개\n"
        "✔ 시골집 청국장\n"
        "📌 동명동 “송경솥밥” @songkyung_sotbab\n"
        "광주 동구 동명동 75-20\n"
        "#동명동 #광주맛집"
    )
    result = _extract(caption)

    assert result["draft"]["name"] == "송경솥밥"


# --------------------------------------------------------------------------- #
# ② 목록 번호·층·가격 껍데기와 해시태그 조각
# --------------------------------------------------------------------------- #
def test_list_number_and_unit_prefix_are_trimmed():
    """`1. 대보장`·`1~3층 몽하스`·`지1층 산리지`의 번호·층 표기를 뗀다."""
    assert extractor._plausible_name("1. 대보장") == "대보장"
    assert extractor._plausible_name("①어등골참숯가마") == "어등골참숯가마"
    assert extractor._plausible_name("1~3층 몽하스 전대후문") == "몽하스 전대후문"
    assert extractor._plausible_name("지1층 산리지 성수점") == "산리지 성수점"


def test_event_price_tail_is_trimmed():
    """`도쿄브릿지 3만원*2팀`처럼 뒤에 붙은 경품·가격 표기를 뗀다."""
    assert extractor._plausible_name("도쿄브릿지 3만원*2팀") == "도쿄브릿지"
    assert extractor._plausible_name("북촌가 5만원 3팀") == "북촌가"


def test_region_and_branch_only_names_are_rejected():
    """주소에서 남은 `광산구`·`광주본점` 같은 조각은 상호가 아니다."""
    assert extractor._plausible_name("광산구") is None
    assert extractor._plausible_name("광주본점") is None
    assert extractor._plausible_name("수완본점") is None
    # 상호가 앞에 있으면 지점 표기가 붙어도 상호다.
    assert extractor._plausible_name("쇼쿠지 서면점") == "쇼쿠지 서면점"
    assert extractor._plausible_name("모모스커피 본점") == "모모스커피 본점"


def test_hashtag_venue_fragment_is_not_a_name():
    """`#광주밥집`·`#부산고기집`·`#군자역` 같은 지역+업종·역 태그는 상호가 아니다."""
    assert extractor._hashtag_fragment("광주밥집") is True
    assert extractor._hashtag_fragment("부산고기집") is True
    assert extractor._hashtag_fragment("군자역") is True
    assert extractor._hashtag_fragment("담양") is True
    # 실제 상호로 쓰는 말은 남긴다.
    assert extractor._hashtag_fragment("광주보쌈") is False
    assert extractor._hashtag_fragment("두쫀쿠") is False


def test_only_venue_hashtags_do_not_become_the_name():
    caption = "오늘 다녀온 곳 정리 🍽️\n광주 북구 일대\n#광주밥집 #광주맛집 #군자역"
    result = _extract(caption)

    assert result["draft"]["name"] == "이름 미확인"


# --------------------------------------------------------------------------- #
# ③ `@동네, 상호` 머리줄
# --------------------------------------------------------------------------- #
def test_handle_header_line_gives_the_shop_name():
    """협찬 글 첫 줄 `@임동, 춘천호반닭갈비[내돈내산]`에서 상호를 읽는다."""
    caption = (
        "@임동, 춘천호반닭갈비[내돈내산]\n"
        "춘천 사람이 광주 와서 29년을 장사하면 생기는 일입니다.\n"
        "춘천호반 닭갈비\n"
        "📍광주 북구 무등로 3\n"
        "#광주맛집"
    )
    result = _extract(caption)

    assert result["draft"]["name"] == "춘천호반닭갈비"
    assert result["signals"]["name_source"] == "header"


# --------------------------------------------------------------------------- #
# ④ AI 우선순위: 작성자가 밝힌 라벨만 AI를 막는다
# --------------------------------------------------------------------------- #
def test_unconfirmed_marker_name_does_not_block_ai(monkeypatch):
    """캡션에서 다시 확인되지 않는 표지 이름(`광산구`)은 AI 답을 막지 않는다."""
    _fake_ai(monkeypatch, "고려인마을가족카페")
    caption = "📌고려인마을 빵맛집\n고려인마을 가족카페\n• 광산구 월곡동 510-1\n#광주고려인마을"

    result = _extract(caption, allow_ai=True)

    assert result["draft"]["name"] == "고려인마을가족카페"
    assert result["signals"]["name_source"] == "ai"


def test_ai_guard_requires_a_label_or_a_confirmed_pin():
    """`상호명:` 라벨은 AI를 막고, 확인되지 않는 체크리스트 이름은 막지 않는다."""
    assert extractor._caption_name_blocks_ai("천객가", "label", "상호명: 천객가") is True
    assert extractor._caption_name_blocks_ai("식사", "marker", "✔ 식사") is False
    assert extractor._caption_name_blocks_ai("남의집", "marker", "📌용봉동 #남의집\n#남의집") is True
