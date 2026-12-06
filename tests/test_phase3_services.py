"""3단계 순수 계산: 카드 이미지·메뉴 가격·테마/취향·캘린더(.ics)."""

from __future__ import annotations

from datetime import datetime

from app.services import calendar_ics, discovery, menu_search, share_cards


def _place(**overrides):
    base = {
        "id": "pl_1",
        "name": "성수 카페",
        "region": "성수동",
        "category": "카페",
        "tags": ["데이트", "분위기"],
        "menus": [{"name": "팡도르", "price": 6500}],
        "visited": False,
        "status": "before",
        "created_at": "2026-12-01T10:00:00+09:00",
    }
    base.update(overrides)
    return base


# --------------------------------------------------------------------------- #
# 메뉴·가격(#55)
# --------------------------------------------------------------------------- #
def test_parse_price_reads_korean_price_formats():
    assert menu_search.parse_price("8,000원") == 8000
    assert menu_search.parse_price("₩9,000") == 9000
    assert menu_search.parse_price("1.2만원") == 12000
    assert menu_search.parse_price("3천원") == 3000
    assert menu_search.parse_price("15,000~18,000") == 15000
    assert menu_search.parse_price(4500) == 4500
    # 숫자 하나("8")는 메뉴 이름의 숫자일 수 있어 가격으로 보지 않는다.
    assert menu_search.parse_price("8") is None
    assert menu_search.parse_price("팡도르") is None
    assert menu_search.parse_price(None) is None


def test_matching_menus_and_price_filter():
    place = _place(menus=[{"name": "팡도르", "price": 6500}, {"name": "라떼", "price": None}])
    hits = menu_search.matching_menus(place, "팡도르")
    assert hits == [{"name": "팡도르", "price": 6500, "price_label": "6,500원"}]
    assert menu_search.min_price(place) == 6500
    assert menu_search.matches_price(place, max_price=7000) is True
    assert menu_search.matches_price(place, max_price=5000) is False
    assert menu_search.matches_price(place, min_price_value=10000) is False
    assert menu_search.matches_price(place) is True
    assert menu_search.format_price(None) == ""

    rich = _place(id="pl_2", menus=[{"name": "스테이크", "price": 32000}])
    kept = menu_search.filter_places([place, rich], max_price=10000)
    assert [item["id"] for item in kept] == ["pl_1"]

    max_price, min_price, label = menu_search.resolve_price_filter("under_10000")
    assert (max_price, min_price, label) == (10000, None, "1만원 이하")
    assert menu_search.resolve_price_filter("nope") == (None, None, None)


# --------------------------------------------------------------------------- #
# 계절 테마(#29)
# --------------------------------------------------------------------------- #
def test_themes_put_season_first():
    december = discovery.themes_for_month(12)
    assert december[0]["id"] == "winter-date" and december[0]["seasonal"] is True
    july = discovery.themes_for_month(7)
    assert july[0]["id"] in {"rainy-day", "summer-cool"}
    # 모든 달에 테마가 하나는 있다(화면이 비지 않게).
    for month in range(1, 13):
        assert discovery.themes_for_month(month)


def test_theme_places_match_tags_category_and_query():
    theme = discovery.THEME_BY_ID["winter-date"]
    matching = _place(id="pl_match", tags=["데이트", "야경"])
    other = _place(id="pl_other", region="연남동", category="숙소", tags=["가성비"])
    picked = discovery.theme_places(theme, [matching, other], limit=5)
    assert [place["id"] for place in picked] == ["pl_match"]
    assert discovery.match_score(matching, theme) > 0
    assert discovery.theme_places(theme, [other]) == []


# --------------------------------------------------------------------------- #
# '또 갈래요' 취향(#57)
# --------------------------------------------------------------------------- #
def test_taste_profile_and_recommendation():
    loved = _place(id="pl_love", visited=True, visit_verdict="love", tags=["데이트", "분위기"])
    ok = _place(id="pl_ok", visited=True, visit_verdict="ok", tags=["가성비"])
    candidate = _place(id="pl_new", tags=["데이트"])
    unrelated = _place(id="pl_none", region="연남동", tags=["혼밥"], category="맛집")
    profile = discovery.taste_profile([loved, ok])
    assert profile["loved_count"] == 1
    assert profile["tags"][0] in {"데이트", "분위기"}
    picks = discovery.recommend_by_taste([loved, ok, candidate, unrelated], profile)
    assert [item["place"]["id"] for item in picks] == ["pl_new"]
    assert picks[0]["reason"].startswith("또 갈래요")
    # 취향 기록이 없으면 추천하지 않는다.
    assert discovery.recommend_by_taste([candidate], discovery.taste_profile([])) == []


def test_public_discovery_requires_more_than_one_saver_label():
    assert discovery.DISCOVERY_MIN_SAVERS >= 2
    assert discovery.discovery_reason("hot", {"save_count": 5}).startswith("요즘 많이 담긴 곳")
    assert "성수동" in discovery.discovery_reason("nearby", {"region": "성수동"})


# --------------------------------------------------------------------------- #
# 카드 이미지(#20·#21·#22)
# --------------------------------------------------------------------------- #
def test_share_cards_render_pngs():
    assert share_cards.available() is True
    og = share_cards.render_og_card(
        title="성수동 겨울 데이트 코스",
        subtitle="성수동 · 장소 12곳",
        count=12,
        place_names=["어니언 성수", "대림창고", "성수 카페", "센터커피"],
    )
    assert og and og.startswith(b"\x89PNG")
    story = share_cards.render_story_card(
        title="성수동 겨울 데이트 코스",
        subtitle="친구가 공유한 땅콩 지도",
        count=12,
        place_names=["어니언 성수", "대림창고"],
    )
    assert story and story.startswith(b"\x89PNG")
    # 아주 긴 이름도 자르고 카드는 그대로 그린다(예외 없음).
    long_card = share_cards.render_og_card(title="가" * 120, place_names=["나" * 80])
    assert long_card and long_card.startswith(b"\x89PNG")


# --------------------------------------------------------------------------- #
# 캘린더(.ics, #24)
# --------------------------------------------------------------------------- #
def test_party_calendar_ics_escapes_and_sets_all_day():
    party = {
        "id": "pt1",
        "invite_code": "ab12cd",
        "title": "민지, 서우; 약속",
        "meet_date": "2026-12-20",
        "end_date": "2026-12-20",
    }
    body = calendar_ics.party_calendar(party, base_url="https://pinmap-api.onrender.com", now=datetime(2026, 12, 6, 9, 0, 0))
    assert body is not None
    assert "DTSTART;VALUE=DATE:20261220" in body
    assert "DTEND;VALUE=DATE:20261221" in body
    assert "민지\\, 서우\\; 약속" in body
    assert "https://pinmap-api.onrender.com/party/ab12cd" in body
    assert body.endswith("END:VCALENDAR\r\n")
    assert calendar_ics.calendar_filename(party) == "ttangkong-ab12cd.ics"

    # 자유 입력 날짜("12/5 오후 3시")는 종일 일정으로 만들 수 없다.
    assert calendar_ics.party_calendar({"title": "x", "meet_date": "12/5 오후 3시"}) is None
    assert calendar_ics.party_calendar({"title": "x"}) is None
