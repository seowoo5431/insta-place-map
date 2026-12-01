"""추출 정확도 강화(인스타 캡션·유튜브 oEmbed·네이버 블로그·해시태그·메뉴) 실전 케이스.

모든 테스트는 네트워크 없이 돈다: 메타 페이지·oEmbed 응답은 가짜 함수로 바꾸고
지오코딩은 `GEOCODE_PROVIDER=offline`(conftest)을 그대로 쓴다.
"""

from __future__ import annotations

import pytest

from app.services import extractor


def _extract(text=None, url=None, fetcher=None, oembed=None):
    return extractor.extract_place(
        text=text,
        url=url,
        fetcher=fetcher,
        oembed_fetcher=oembed,
        allow_network=False,
        searcher=lambda query, limit=5, **_: {"items": []},
    )


def _fetcher(meta=None, html="", ok=True, final_url=None):
    def fetch(url: str):
        return {"ok": ok, "status": 200, "meta": meta or {}, "html": html, "final_url": final_url or url}

    return fetch


def _oembed(title: str, author="맛집채널"):
    calls: list[str] = []

    def fetch(video_url: str):
        calls.append(video_url)
        return {"ok": True, "title": title, "author_name": author}

    fetch.calls = calls  # type: ignore[attr-defined]
    return fetch


# --------------------------------------------------------------------------- #
# 1. 인스타그램: og 설명 정리 + 마커 + 주소 + 해시태그
# --------------------------------------------------------------------------- #
def test_instagram_og_unescapes_quotes_and_newlines():
    """`on Instagram: "…\\n…"` 의 따옴표·눌린 개행을 풀고 마커 줄을 읽는다."""
    og = (
        "1,234 likes, 56 comments - 어니언 (@onion) on Instagram: "
        '"📍성수동 어니언 성수\\n팡도르 7,000원\\n#성수카페 #데이트"'
    )
    result = _extract(
        url="https://www.instagram.com/p/Cabc123/",
        fetcher=_fetcher({"og:title": "어니언", "og:description": og}),
    )
    draft = result["draft"]

    assert result["signals"]["fetched_source"] == "instagram_og"
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert "\\n" not in (draft["source_text"] or "")
    assert 'on Instagram' not in (draft["source_text"] or "")


def test_instagram_house_marker_name_and_region():
    result = _extract(text="🏠 연남동 카페 노티드\n우유 생크림 도넛 4,500원\n#연남동맛집 #디저트")
    draft = result["draft"]

    assert result["signals"]["name_source"] == "marker"
    assert draft["name"] == "카페 노티드"
    assert draft["region"] == "연남동"
    assert draft["category"] == "카페"
    assert {"name": "우유 생크림 도넛", "price": 4500} in draft["menus"]


def test_instagram_marker_line_with_road_address():
    """마커 줄에 가게명과 도로명 주소가 같이 있으면 갈라 담는다."""
    caption = "📍어니언 성수 | 서울 성동구 성수이로 78 2층\n아메리카노 5,500원"
    draft = _extract(text=caption)["draft"]

    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["address"] == "서울 성동구 성수이로 78 2층"


def test_instagram_marker_line_with_short_address():
    """시·도가 빠진 도로명 주소(`을지로14길 21`)도 주소로 읽는다."""
    draft = _extract(text="▪️ 장수맥주 을지로14길 21\n수제 맥주 9,000원")["draft"]

    assert draft["name"] == "장수맥주"
    assert draft["address"] == "을지로14길 21"
    assert draft["region"] == "을지로"
    assert draft["category"] == "술집"


@pytest.mark.parametrize("marker", ["📍", "📌", "🗺️", "▪️", "•", "▶", "🏡"])
def test_instagram_marker_symbols_are_all_recognised(marker):
    result = _extract(text=f"{marker} 성수동 어니언 성수\n팡도르 7,000원 #성수카페")
    assert result["draft"]["name"] == "어니언 성수"
    assert result["signals"]["name_source"] == "marker"


def test_instagram_hashtag_supplies_region_and_category():
    """본문에 동네 이름이 없어도 `#성수카페`에서 지역·카테고리를 채운다."""
    result = _extract(text="오늘 다녀온 곳 ☕️\n라떼가 맛있었어요\n#성수카페")
    draft = result["draft"]

    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert result["signals"]["hashtag_regions"] == ["성수동"]


def test_hashtag_city_and_store_name_fallback():
    """본문이 해시태그뿐이면 `#대전성심당` → 지역 대전 · 이름 성심당."""
    result = _extract(text="#대전성심당")
    draft = result["draft"]

    assert result["signals"]["name_source"] == "hashtag"
    assert draft["name"] == "성심당"
    assert draft["region"] == "대전"
    assert "name" in result["needs_review"]


def test_instagram_login_wall_with_caption_still_nudges_caption():
    """로그인 벽 + 붙여넣은 캡션: 초안은 나오고 캡션 안내도 함께 남는다."""
    result = _extract(
        url="https://www.instagram.com/p/Cabc123/",
        text="📍성수동 어니언 성수\n팡도르 7,000원",
        fetcher=_fetcher({}, ok=False),
    )
    assert result["draft"]["name"] == "어니언 성수"
    assert result["seek_text"] is False
    assert any("캡션(본문)" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 2. 유튜브: oEmbed 폴백
# --------------------------------------------------------------------------- #
def test_youtube_oembed_fallback_when_meta_blocked():
    oembed = _oembed("성수동 맛집 어니언 성수 팡도르 카페 #shorts")
    result = _extract(
        url="https://www.youtube.com/shorts/dQw4w9WgXcQ",
        fetcher=_fetcher({}, ok=False),
        oembed=oembed,
    )
    draft = result["draft"]

    assert result["signals"]["fetched_source"] == "youtube_oembed"
    assert result["signals"]["oembed_used"] is True
    assert result["signals"]["youtube_channel"] == "맛집채널"
    assert oembed.calls == ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]
    assert draft["name"].startswith("어니언 성수")
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"


def test_youtube_oembed_used_when_only_title():
    result = _extract(
        url="https://youtu.be/dQw4w9WgXcQ",
        fetcher=_fetcher({"og:title": ""}),
        oembed=_oembed("[대전] 성심당 본점"),
    )
    assert result["signals"]["fetched_source"] == "youtube_oembed"
    assert result["draft"]["name"] == "성심당 본점"
    assert result["draft"]["region"] == "대전"


def test_youtube_oembed_not_called_when_meta_is_rich():
    oembed = _oembed("어니언 성수")
    result = _extract(
        url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        fetcher=_fetcher(
            {"og:title": "성수동 어니언 성수 | 카페", "og:description": "팡도르 7,000원, 성수동 카페"}
        ),
        oembed=oembed,
    )
    assert result["signals"]["fetched_source"] == "youtube_og"
    assert oembed.calls == []


def test_youtube_oembed_failure_keeps_caption_warning():
    result = _extract(
        url="https://youtu.be/dQw4w9WgXcQ",
        fetcher=_fetcher({}, ok=False),
        oembed=lambda url: {"ok": False, "reason": "http", "status": 404},
    )
    assert result["signals"]["fetched_source"] == "youtube_failed"
    assert result["seek_text"] is True
    assert any("설명" in warning for warning in result["warnings"])
    assert result["draft"]["name"] == "이름 미확인"


class _FakeResponse:
    def __init__(self, status_code: int, data=None):
        self.status_code = status_code
        self._data = data or {}
        self.url = "https://www.youtube.com/oembed"

    def json(self):
        return self._data


def test_fetch_youtube_oembed_parses_title_and_channel(monkeypatch):
    import httpx

    calls: list[str] = []

    def fake_get(url, **kwargs):
        calls.append(url)
        return _FakeResponse(200, {"title": "성수동 어니언 성수", "author_name": "맛집채널"})

    monkeypatch.setattr(httpx, "get", fake_get)
    result = extractor.fetch_youtube_oembed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")

    assert result["ok"] is True
    assert result["title"] == "성수동 어니언 성수"
    assert result["author_name"] == "맛집채널"
    assert len(calls) == 1
    assert calls[0].startswith("https://www.youtube.com/oembed?")
    assert "format=json" in calls[0]
    assert "url=https%3A%2F%2Fwww.youtube.com%2Fwatch" in calls[0]


def test_fetch_youtube_oembed_does_not_retry_4xx(monkeypatch):
    import httpx

    calls: list[str] = []

    def fake_get(url, **kwargs):
        calls.append(url)
        return _FakeResponse(404)

    monkeypatch.setattr(httpx, "get", fake_get)
    result = extractor.fetch_youtube_oembed("https://youtu.be/dQw4w9WgXcQ")

    assert result["ok"] is False
    assert result["reason"] == "http"
    assert result["status"] == 404
    assert len(calls) == 1  # 4xx는 재시도하지 않는다


def test_fetch_youtube_oembed_handles_empty_title(monkeypatch):
    import httpx

    monkeypatch.setattr(httpx, "get", lambda url, **kwargs: _FakeResponse(200, {"title": " "}))
    assert extractor.fetch_youtube_oembed("https://youtu.be/x") == {"ok": False, "reason": "empty"}


def test_youtube_title_region_category_store_pattern():
    """`지역 맛집 상호명` 제목에서 지역과 상호를 가른다."""
    result = _extract(
        url="https://www.youtube.com/watch?v=Cabc12345xy",
        fetcher=_fetcher({"og:title": "성수동 맛집 어니언 성수", "og:description": "성수동 카페 추천"}),
        oembed=lambda url: {"ok": False},
    )
    assert result["draft"]["name"] == "어니언 성수"
    assert result["draft"]["region"] == "성수동"


# --------------------------------------------------------------------------- #
# 3. 네이버 블로그: 라벨형 본문
# --------------------------------------------------------------------------- #
NAVER_LABEL_PAGE = """<!doctype html><html><head>
<meta property="og:title" content="[연남동] 카페 노티드 다녀왔어요 : 네이버 블로그" />
<meta property="og:description" content="우유 생크림 도넛이 유명한 곳" />
</head><body><div id="postViewArea">
  <p>상호 : 카페 노티드</p>
  <p>위치 : 연남동</p>
  <p>주소 : 서울 마포구 성미산로 161</p>
  <p>영업시간 : 매일 11:00 - 21:00</p>
  <p>대표메뉴 : 우유 생크림 도넛 4,500원</p>
</div></body></html>"""


def test_naver_blog_label_block_is_parsed():
    result = _extract(
        url="https://blog.naver.com/onyou/2233445",
        fetcher=_fetcher(
            {
                "og:title": "[연남동] 카페 노티드 다녀왔어요 : 네이버 블로그",
                "og:description": "우유 생크림 도넛이 유명한 곳",
            },
            html=NAVER_LABEL_PAGE,
        ),
    )
    draft = result["draft"]

    assert draft["name"] == "카페 노티드"
    assert draft["region"] == "연남동"
    assert draft["address"] == "서울 마포구 성미산로 161"
    assert {"name": "우유 생크림 도넛", "price": 4500} in draft["menus"]


def test_naver_blog_inline_labels_split_by_separator():
    page = (
        "<div id='postViewArea'><p>업체명: 어니언 성수 / 위치: 성수동 / 영업시간: 10:00-22:00</p>"
        "<p>아메리카노 5,500원</p></div>"
    )
    result = _extract(
        url="https://m.blog.naver.com/onyou/9988",
        fetcher=_fetcher({"og:title": "성수동 카페 후기", "og:description": "공장을 고친 카페"}, html=page),
    )
    draft = result["draft"]

    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert {"name": "아메리카노", "price": 5500} in draft["menus"]


def test_naver_blog_labeled_address_without_city_prefix():
    """`주소 : 성동구 성수이로 78` 처럼 시·도가 빠져도 주소로 읽는다."""
    page = (
        "<div id='postViewArea'><p>상호: 어니언 성수</p><p>주소 : 성동구 성수이로 78</p>"
        "<p>팡도르 7,000원</p></div>"
    )
    draft = _extract(
        url="https://blog.naver.com/onyou/1111",
        fetcher=_fetcher({"og:title": "성수 카페", "og:description": "팡도르 맛집"}, html=page),
    )["draft"]

    assert draft["name"] == "어니언 성수"
    assert draft["address"] == "성동구 성수이로 78"


# --------------------------------------------------------------------------- #
# 4. 가격·메뉴·카테고리 세분화
# --------------------------------------------------------------------------- #
def test_menu_prices_from_label_block_with_separators():
    caption = "📍연남동 카페 노티드\n대표메뉴: 우유 생크림 도넛 4,500원 · 딸기 라떼 6,500원"
    draft = _extract(text=caption)["draft"]

    assert {"name": "우유 생크림 도넛", "price": 4500} in draft["menus"]
    assert {"name": "딸기 라떼", "price": 6500} in draft["menus"]
    assert draft["price_range"]["label"] == "4,500~6,500원"


def test_menu_price_without_won_only_inside_menu_label():
    with_label = _extract(text="📍성수동 어니언 성수\n메뉴: 팡도르 7,000 / 아메리카노 5,500")["draft"]
    assert {"name": "팡도르", "price": 7000} in with_label["menus"]
    assert {"name": "아메리카노", "price": 5500} in with_label["menus"]

    without_label = _extract(text="📍성수동 어니언 성수\n영업 3,000일째")["draft"]
    assert without_label["menus"] == []


@pytest.mark.parametrize(
    "caption,category,detail",
    [
        ("📍을지로 장수맥주\n이자카야 분위기의 술집\n수제 맥주 9,000원", "술집", "술집"),
        ("📍연남동 카페 노티드\n소금빵과 크루아상이 유명한 베이커리", "카페", "베이커리"),
        ("📍성수동 어니언 성수\n주말 브런치 카페\n에그베네딕트 15,000원", "카페", "브런치"),
        ("📍성수동 팝업스토어\n이번 주말 전시 다녀왔어요", "기타", "전시·팝업"),
    ],
)
def test_category_detail_is_subdivided_with_existing_category(caption, category, detail):
    result = _extract(text=caption)
    assert result["draft"]["category"] == category
    assert result["draft"]["category_detail"] == detail
    # 기존 표준 카테고리 값은 늘리지 않는다(저장·필터 호환).
    assert result["draft"]["category"] in ("맛집", "카페", "술집", "쇼핑", "숙소", "기타")


# --------------------------------------------------------------------------- #
# 5. 후보(candidates)와 신뢰도
# --------------------------------------------------------------------------- #
def test_candidates_are_returned_when_name_is_ambiguous():
    caption = "📍성수동 어니언 성수\n또 '카페 할아버지공장'도 추천 #성수카페"
    result = _extract(text=caption)
    names = [candidate["name"] for candidate in result["candidates"]]

    assert result["draft"]["name"] == "어니언 성수"
    assert 1 <= len(result["candidates"]) <= 3
    assert all(name != result["draft"]["name"] for name in names)
    assert result["signals"]["candidate_count"] == len(result["candidates"])
    for candidate in result["candidates"]:
        assert candidate["source"]
        assert 0 < candidate["confidence"] <= 1


def test_no_candidates_for_clean_marker_caption():
    result = _extract(text="📍성수동 어니언 성수\n팡도르 7,000원 #성수카페 #데이트")
    assert result["draft"]["name"] == "어니언 성수"
    assert result["candidates"] == []
    assert result["signals"]["candidate_count"] == 0


def test_confidence_drops_for_hashtag_only_name():
    thin = _extract(text="#대전성심당")
    solid = _extract(text="📍대전 성심당 본점\n팡도르 5,000원 #대전맛집")
    assert thin["confidence"] < solid["confidence"]
    assert "name" in thin["needs_review"]
    assert "name" not in solid["needs_review"]


# --------------------------------------------------------------------------- #
# 6. API 응답에도 새 필드가 실린다
# --------------------------------------------------------------------------- #
def test_extract_api_reports_candidates_and_category_detail(client):
    caption = "📍성수동 어니언 성수\n이자카야 분위기의 술집\n수제 맥주 9,000원\n#성수술집"
    body = client.post("/api/places/extract", json={"text": caption}).json()

    assert body["draft"]["category_detail"] == "술집"
    assert isinstance(body["candidates"], list)
    assert body["signals"]["category_detail"] == "술집"
    assert isinstance(body["signals"]["hashtag_regions"], list)
    assert body["signals"]["oembed_used"] is False
