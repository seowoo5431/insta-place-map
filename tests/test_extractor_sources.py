"""출처 플랫폼별 추출 테스트 (issue #7).

네트워크 없이 픽스처 HTML/텍스트만으로 유튜브 쇼츠·네이버 블로그·카카오/네이버 지도
공유 링크·JSON-LD 웹페이지가 초안으로 바뀌는지 확인한다.
"""

from __future__ import annotations

import pytest

from app.services import extractor

# --------------------------------------------------------------------------- #
# 픽스처: 실제 응답에서 필요한 부분만 남긴 HTML
# --------------------------------------------------------------------------- #
YOUTUBE_SHORTS_PAGE = """<!doctype html><html><head>
<meta property="og:title" content="성수동 어니언 성수 팡도르 카페 후기 | 브이로그 #shorts" />
<meta property="og:description" content="구독과 좋아요 부탁드려요" />
</head><body>
<script>
var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":
"📍성수동 어니언 성수\\n오래된 공장을 고친 카페, 팡도르가 시그니처!\\n팡도르 7,000원 / 아메리카노 6,000원\\n구독과 좋아요 부탁드려요 #쇼츠"}};
</script>
</body></html>"""

NAVER_BLOG_PAGE = """<!doctype html><html><head>
<meta property="og:title" content="연남동 카페 노티드 도넛 후기 : 네이버 블로그" />
<meta property="og:description" content="줄 서서 먹는 도넛 맛집. 우유 생크림 도넛 4,500원" />
</head><body>
<div id="postViewArea" class="post-view">
  <p>연남동 카페 노티드에 다녀왔어요.</p>
  <p>주소: 서울 마포구 성미산로 161</p>
  <p>우유 생크림 도넛 4,500원 / 딸기 우유 7,000원</p>
  <p>#연남동카페 #디저트 #데이트</p>
</div>
</body></html>"""

KAKAO_PLACE_PAGE = """<!doctype html><html><head>
<meta property="og:title" content="을지로 장수맥주 - 카카오맵" />
<meta property="og:description" content="서울 중구 을지로14길 21" />
</head><body></body></html>"""

NAVER_PLACE_PAGE = """<!doctype html><html><head>
<meta property="og:title" content="카페 할아버지공장 : 네이버 지도" />
<meta property="og:description" content="서울 성동구 성수이로 78" />
</head><body></body></html>"""

JSON_LD_ARTICLE = """<!doctype html><html><head>
<meta property="og:title" content="성수동 카페 추천 5곳" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Restaurant",
  "name": "어니언 성수",
  "description": "오래된 공장을 고친 카페",
  "address": {
    "@type": "PostalAddress",
    "streetAddress": "아차산로9길 8",
    "addressLocality": "성동구",
    "addressRegion": "서울"
  },
  "geo": {"@type": "GeoCoordinates", "latitude": 37.5446, "longitude": 127.0561},
  "servesCuisine": "카페",
  "priceRange": "7,000~12,000원"
}
</script>
</head><body><p>메뉴: 팡도르 7,000원</p></body></html>"""

JSON_LD_GRAPH_ARTICLE = """<!doctype html><html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@graph":[
  {"@type":"WebSite","name":"맛집 블로그","url":"https://example.com"},
  {"@type":"CafeOrCoffeeShop","name":"카페 노티드",
   "address":{"@type":"PostalAddress","streetAddress":"성미산로 161","addressLocality":"마포구","addressRegion":"서울"},
   "geo":{"latitude":37.5623,"longitude":126.9255},
   "hasMenu":[{"@type":"MenuItem","name":"우유 생크림 도넛","offers":{"@type":"Offer","price":"4500"}}]}
]}
</script></head><body></body></html>"""


def _fetcher(page: str, meta: dict[str, str] | None = None, final_url: str | None = None, ok: bool = True):
    def fetch(url: str):
        return {"ok": ok, "status": 200, "meta": meta or {}, "html": page, "final_url": final_url or url}

    return fetch


def _searcher(items: list[dict]):
    def search(query: str, limit: int = 5, **_: object):
        return {"query": query, "provider": "kakao", "cached": False, "warnings": [], "items": items}

    return search


KAKAO_ITEM = {
    "name": "을지로 장수맥주",
    "lat": 37.5661,
    "lng": 126.9911,
    "address": "서울 중구 을지로2가 12",
    "road_address": "서울 중구 을지로14길 21",
    "place_url": "http://place.map.kakao.com/9876543",
    "category": "음식점 > 술집 > 호프",
    "source": "kakao",
    "precision": "exact",
}


# --------------------------------------------------------------------------- #
# 출처 판별·링크 정규화
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "url,expected",
    [
        ("https://www.instagram.com/reel/Cabc123/", "instagram"),
        ("https://instagram.com/p/Cabc123?igsh=1", "instagram"),
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"),
        ("https://youtube.com/shorts/dQw4w9WgXcQ?si=abc", "youtube"),
        ("https://youtu.be/dQw4w9WgXcQ", "youtube"),
        ("https://m.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"),
        ("https://blog.naver.com/onyou/2233445", "naver_blog"),
        ("https://m.blog.naver.com/onyou/2233445?Redirect=Log&logNo=2233445", "naver_blog"),
        ("https://place.map.kakao.com/12345678", "kakao_map"),
        ("https://map.kakao.com/?q=%EC%96%B4%EB%8B%88%EC%96%B8", "kakao_map"),
        ("https://map.naver.com/p/entry/place/12345678", "naver_map"),
        ("https://m.place.naver.com/restaurant/12345678/home", "naver_map"),
        ("https://naver.me/abcDEF", "naver_map"),
        ("https://www.tiktok.com/@eat/video/7212345678901234567", "tiktok"),
        ("https://example.com/article/1", "web"),
        ("", "none"),
    ],
)
def test_detect_source_platform(url, expected):
    assert extractor.detect_source_platform(url) == expected


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("https://youtu.be/dQw4w9WgXcQ?si=trace", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        ("https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
        (
            "https://m.blog.naver.com/onyou/2233445?Redirect=Log&logNo=2233445&utm_source=kakao",
            "https://blog.naver.com/onyou/2233445",
        ),
        (
            "https://blog.naver.com/PostView.naver?blogId=onyou&logNo=9988&redirect=Dlog",
            "https://blog.naver.com/onyou/9988",
        ),
        (
            "https://place.map.kakao.com/12345678?utm_source=share",
            "https://place.map.kakao.com/12345678",
        ),
        (
            "https://map.naver.com/p/entry/place/5555?lng=127.0&lat=37.5",
            "https://map.naver.com/p/entry/place/5555",
        ),
    ],
)
def test_normalize_source_url_per_platform(raw, expected):
    assert extractor.normalize_source_url(raw) == expected


def test_place_reference_reads_ids_and_coords():
    kakao = extractor.place_reference("https://place.map.kakao.com/12345678")
    assert kakao["canonical_place_key"] == "kakao:12345678"

    naver = extractor.place_reference("https://map.naver.com/p/entry/place/9988")
    assert naver["canonical_place_key"] == "naver:9988"

    shared = extractor.place_reference("https://map.kakao.com/link/map/%EC%96%B4%EB%8B%88%EC%96%B8,37.5445,127.0557")
    assert shared["name_hint"] == "어니언"
    assert (shared["lat"], shared["lng"]) == (37.5445, 127.0557)


# --------------------------------------------------------------------------- #
# 유튜브 쇼츠
# --------------------------------------------------------------------------- #
def test_youtube_shorts_extracts_place_and_strips_noise():
    result = extractor.extract_place(
        url="https://www.youtube.com/shorts/dQw4w9WgXcQ?si=trace",
        fetcher=_fetcher(
            YOUTUBE_SHORTS_PAGE,
            meta={
                "og:title": "성수동 어니언 성수 팡도르 카페 후기 | 브이로그 #shorts",
                "og:description": "구독과 좋아요 부탁드려요",
            },
        ),
        allow_network=False,
    )
    draft = result["draft"]

    assert result["source_platform"] == "youtube"
    assert result["source_label"] == "유튜브"
    assert result["signals"]["is_youtube"] is True
    assert draft["source_url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert draft["name"] == "어니언 성수"
    assert draft["region"] == "성수동"
    assert draft["category"] == "카페"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]
    assert {"name": "아메리카노", "price": 6000} in draft["menus"]
    assert result["signals"]["fetched_source"] == "youtube_og"
    assert result["seek_text"] is False
    # 구독·좋아요·#쇼츠 같은 노이즈는 이름/태그로 새어 들어가지 않는다.
    assert "구독" not in draft["name"]
    assert all("쇼츠" not in tag for tag in draft["tags"])


def test_youtube_url_as_title_is_not_a_place_name():
    """영상이 없거나 봇을 막은 페이지는 og:title 로 URL 을 준다. "https"가 이름이 되면 안 된다."""
    url = "https://www.youtube.com/shorts/abcdEFGH123"
    assert extractor._name_from_title_segments(extractor._clean_video_title(url)) == (None, None)
    assert extractor._valid_name("https") is None
    assert extractor._valid_name("www.youtube.com") is None

    result = extractor.extract_place(
        url=url,
        fetcher=_fetcher("<html><head></head><body></body></html>", meta={"og:title": url}),
        allow_network=False,
    )
    draft = result["draft"]
    assert draft["name"] in (None, "", "이름 미확인")
    assert "https" not in (draft["name"] or "")
    assert result["signals"]["name_source"] != "youtube_og_title"
    assert any("가게명을 확신하기 어려워요" in warning for warning in result["warnings"])


def test_youtube_without_description_asks_for_text():
    result = extractor.extract_place(
        url="https://youtu.be/dQw4w9WgXcQ",
        fetcher=_fetcher("<html><head></head><body></body></html>", meta={}, ok=False),
        allow_network=False,
    )
    assert result["source_platform"] == "youtube"
    assert result["seek_text"] is True
    assert any("설명" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 네이버 블로그
# --------------------------------------------------------------------------- #
def test_naver_blog_extracts_title_body_and_hashtags():
    result = extractor.extract_place(
        url="https://m.blog.naver.com/onyou/2233445?Redirect=Log&logNo=2233445",
        fetcher=_fetcher(
            NAVER_BLOG_PAGE,
            meta={
                "og:title": "연남동 카페 노티드 도넛 후기 : 네이버 블로그",
                "og:description": "줄 서서 먹는 도넛 맛집. 우유 생크림 도넛 4,500원",
            },
        ),
        allow_network=False,
    )
    draft = result["draft"]

    assert result["source_platform"] == "naver_blog"
    assert draft["source_url"] == "https://blog.naver.com/onyou/2233445"
    assert draft["name"] == "카페 노티드"
    assert draft["region"] == "연남동"
    assert draft["address"] == "서울 마포구 성미산로 161"
    assert draft["category"] == "카페"
    assert {"name": "우유 생크림 도넛", "price": 4500} in draft["menus"]
    assert "디저트" in draft["tags"]
    assert result["signals"]["fetched_source"] == "naver_blog_og"


def test_naver_blog_without_meta_keeps_caption_fallback():
    result = extractor.extract_place(
        url="https://blog.naver.com/onyou/2233445",
        fetcher=_fetcher("<html><body>스크립트 차단</body></html>", meta={}, ok=False),
        allow_network=False,
    )
    assert result["source_platform"] == "naver_blog"
    assert result["seek_text"] is True
    assert any("블로그" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 카카오맵·네이버 지도 공유 링크
# --------------------------------------------------------------------------- #
def test_kakao_map_link_is_confirmed_by_place_search():
    result = extractor.extract_place(
        url="https://place.map.kakao.com/9876543",
        fetcher=_fetcher(
            KAKAO_PLACE_PAGE,
            meta={"og:title": "을지로 장수맥주 - 카카오맵", "og:description": "서울 중구 을지로14길 21"},
        ),
        allow_network=False,
        searcher=_searcher([KAKAO_ITEM]),
    )
    draft = result["draft"]

    assert result["source_platform"] == "kakao_map"
    assert draft["name"] == "을지로 장수맥주"
    assert draft["address"] == "서울 중구 을지로14길 21"
    assert (draft["lat"], draft["lng"]) == (37.5661, 126.9911)
    assert draft["coord_accuracy"] == "exact"
    assert draft["provider_place_id"] == "kakao:9876543"
    assert draft["canonical_place_key"] == "kakao:9876543"
    assert result["signals"]["resolved_provider"] == "kakao"
    assert result["seek_text"] is False
    assert "coords" not in result["needs_review"]


def test_naver_map_link_uses_shared_coords_and_provider_key():
    result = extractor.extract_place(
        url="https://map.naver.com/p/entry/place/5555?lng=127.0213&lat=37.5221",
        fetcher=_fetcher(
            NAVER_PLACE_PAGE,
            meta={"og:title": "카페 할아버지공장 : 네이버 지도", "og:description": "서울 성동구 성수이로 78"},
        ),
        allow_network=False,
        searcher=_searcher([]),
    )
    draft = result["draft"]

    assert result["source_platform"] == "naver_map"
    assert draft["name"] == "카페 할아버지공장"
    assert draft["provider_place_id"] == "naver:5555"
    assert (draft["lat"], draft["lng"]) == (37.5221, 127.0213)
    assert draft["coord_accuracy"] == "exact"


def test_short_link_expansion_switches_source_platform():
    """naver.me 단축 링크가 블로그로 풀리면 블로그로 다시 읽는다."""
    result = extractor.extract_place(
        url="https://naver.me/abcDEF",
        fetcher=_fetcher(
            NAVER_BLOG_PAGE,
            meta={
                "og:title": "연남동 카페 노티드 도넛 후기 : 네이버 블로그",
                "og:description": "우유 생크림 도넛 4,500원",
            },
            final_url="https://m.blog.naver.com/onyou/2233445?Redirect=Log&logNo=2233445",
        ),
        allow_network=False,
    )
    assert result["source_platform"] == "naver_blog"
    assert result["draft"]["source_url"] == "https://blog.naver.com/onyou/2233445"
    assert result["draft"]["name"] == "카페 노티드"


# --------------------------------------------------------------------------- #
# 일반 웹 + JSON-LD
# --------------------------------------------------------------------------- #
def test_json_ld_restaurant_is_used_for_web_page():
    result = extractor.extract_place(
        url="https://example.com/seongsu-cafe",
        fetcher=_fetcher(JSON_LD_ARTICLE, meta={"og:title": "성수동 카페 추천 5곳"}),
        allow_network=False,
    )
    draft = result["draft"]

    assert result["source_platform"] == "web"
    assert result["signals"]["has_json_ld"] is True
    assert result["signals"]["fetched_source"] == "web_jsonld"
    assert result["signals"]["name_source"] == "json_ld"
    assert draft["name"] == "어니언 성수"
    assert draft["address"] == "서울 성동구 아차산로9길 8"
    assert draft["region"] == "성수동"
    assert (draft["lat"], draft["lng"]) == (37.5446, 127.0561)
    assert draft["coord_accuracy"] == "exact"
    assert {"name": "팡도르", "price": 7000} in draft["menus"]


def test_json_ld_graph_and_menu_offers():
    result = extractor.extract_place(
        url="https://example.com/donut",
        fetcher=_fetcher(JSON_LD_GRAPH_ARTICLE, meta={}),
        allow_network=False,
    )
    draft = result["draft"]

    assert draft["name"] == "카페 노티드"
    assert draft["category"] == "카페"
    assert draft["address"] == "서울 마포구 성미산로 161"
    assert {"name": "우유 생크림 도넛", "price": 4500} in draft["menus"]


def test_web_without_structured_data_warns_and_asks_for_text():
    result = extractor.extract_place(
        url="https://example.com/empty",
        fetcher=_fetcher("<html><body><nav>메뉴 홈</nav></body></html>", meta={}, ok=False),
        allow_network=False,
    )
    assert result["source_platform"] == "web"
    assert result["seek_text"] is True
    assert result["warnings"]
    assert result["confidence"] < 0.5


def test_parse_json_ld_ignores_unrelated_markup():
    assert extractor.parse_json_ld("<html><body>no ld+json</body></html>") is None
    broken = '<script type="application/ld+json">{not json}</script>'
    assert extractor.parse_json_ld(broken) is None


# --------------------------------------------------------------------------- #
# API 연동
# --------------------------------------------------------------------------- #
def test_extract_api_reports_source_platform(client, monkeypatch):
    monkeypatch.setattr(
        extractor,
        "fetch_page_meta",
        _fetcher(
            YOUTUBE_SHORTS_PAGE,
            meta={"og:title": "성수동 어니언 성수 | 카페", "og:description": "팡도르 7,000원"},
        ),
    )
    resp = client.post("/api/places/extract", json={"url": "https://youtu.be/dQw4w9WgXcQ"})
    body = resp.json()

    assert resp.status_code == 200
    assert body["source_platform"] == "youtube"
    assert body["draft"]["source_platform"] == "youtube"
    assert body["signals"]["source_platform"] == "youtube"


def test_extract_and_save_keeps_source_platform(client, monkeypatch):
    monkeypatch.setattr(
        extractor,
        "fetch_page_meta",
        _fetcher(
            KAKAO_PLACE_PAGE,
            meta={"og:title": "을지로 장수맥주", "og:description": "서울 중구 을지로14길 21"},
        ),
    )
    resp = client.post(
        "/api/places/extract",
        json={"url": "https://place.map.kakao.com/9876543", "save": True},
    )
    body = resp.json()

    assert resp.status_code == 200
    saved = body["saved"]
    assert saved["source_platform"] == "kakao_map"
    assert saved["canonical_place_key"] == "kakao:9876543"
    assert saved["source_url"] == "https://place.map.kakao.com/9876543"


def test_text_only_extract_has_no_source_platform(client):
    resp = client.post("/api/places/extract", json={"text": "📍성수동 어니언 성수\n팡도르 7,000원"})
    body = resp.json()
    assert body["source_platform"] == "none"
    assert body["draft"]["source_label"] == "직접 입력"


def test_meta_lists_source_platforms(client):
    body = client.get("/api/meta").json()
    keys = {item["key"] for item in body["source_platforms"]}
    assert {"instagram", "youtube", "naver_blog", "kakao_map", "naver_map", "tiktok", "web"} <= keys


def test_place_create_stores_source_platform(client):
    resp = client.post(
        "/api/places",
        json={
            "name": "테스트 카페",
            "region": "성수동",
            "category": "카페",
            "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "source_platform": "youtube",
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["source_platform"] == "youtube"


def test_place_create_ignores_unknown_source_platform(client):
    resp = client.post("/api/places", json={"name": "테스트 카페2", "source_platform": "bogus"})
    assert resp.status_code == 201
    assert resp.json()["source_platform"] is None
