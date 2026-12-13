"""인스타그램 로그인 벽 → 공개 oEmbed 캡션 보완 (2026-12-13).

서우 님 제보: 실제 `0.2.0 (1210)`에서 인스타 릴스를 공유하면 "인스타공유도 못받아먹어".
실서버(`pinmap-api.onrender.com`)에서 확인한 결과, 인스타그램이 서버에 **로그인 벽** HTML을
돌려주어 `og:title`·`og:description`이 비었고, 그 화면의 안내문("로그인하여 친구 …")이
캡션처럼 초안에 들어가 장소를 하나도 못 찾았다(이름 미확인).

인스타 공개 oEmbed(`https://www.instagram.com/api/v1/oembed/?url=…`)는 로그인 없이 열려
캡션을 그대로 준다. 그래서 HTML이 막혔을 때만 oEmbed로 보충한다.
"""

import json

from app.services import extractor

CAPTION = (
    "💪 머슬식객 EP.19 | 팔로우 & 공유\n\n"
    "🍞 설탕 듬뿍! 추억의 옛날 토스트 맛집🔥\n\n"
    "가좌시장 끝자락에 위치한 옛날 토스트 맛집 안씨토스트!\n\n"
    "━━━━━━━━━━━━━━\n\n"
    "📍 상호명 : 안씨토스트\n"
    "📌 위치 : 인천 서구 가좌2동 30-48 (가좌시장 끝)\n"
    "🍳 상품명 : 옛날 토스트\n"
    "💰 가격 : 3,000원"
)
WALL = "Instagram을 다시 방문해주셔서 감사합니다. 로그인하여 친구, 가족 및 전 세계 관심 계정에서 캡처하고 공유하는 내용을 확인해보세요."


def _wall_fetcher(url: str):
    """인스타가 돌려주는 로그인 벽을 흉내낸다(og 태그 없음)."""
    return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": f"<html><body>{WALL}</body></html>"}


def _oembed(caption: str = CAPTION):
    def fetcher(url: str):
        assert "instagram.com/reel/" in url
        return {
            "ok": True,
            "title": caption,
            "author_name": "muscle_diner",
            "thumbnail_url": "https://scontent.cdninstagram.com/v/t51/photo.jpg",
        }
    return fetcher


def test_login_wall_description_is_never_used_as_caption():
    assert extractor._looks_like_login_wall(WALL) is True
    assert extractor._looks_like_login_wall("Log in to Instagram to see photos") is True
    assert extractor._looks_like_login_wall("📍 상호명 : 안씨토스트") is False


def test_instagram_login_wall_is_read_through_public_oembed():
    result = extractor.extract_place(
        url="https://www.instagram.com/reel/Df6RMdWgr9R/?igsh=MWo3Zm95a2gxanpqMA==",
        fetcher=_wall_fetcher,
        instagram_oembed_fetcher=_oembed(),
        allow_network=False,
    )
    signals = result["signals"]
    assert signals["fetched_source"] == "instagram_oembed"
    assert result["draft"]["name"] == "안씨토스트"
    assert "가좌2동" in (result["draft"]["address"] or "")
    assert result["seek_text"] is False
    assert WALL not in (result["draft"]["source_text"] or "")
    assert result["draft"]["source_photo_url"] == "https://scontent.cdninstagram.com/v/t51/photo.jpg"


def test_oembed_failure_still_asks_for_the_caption():
    result = extractor.extract_place(
        url="https://www.instagram.com/reel/Df6RMdWgr9R/",
        fetcher=_wall_fetcher,
        instagram_oembed_fetcher=lambda url: {"ok": False, "reason": "http", "status": 404},
        allow_network=False,
    )
    assert result["signals"]["fetched_source"] == "instagram_blocked"
    assert result["seek_text"] is True
    assert any("캡션" in warning for warning in result["warnings"])


def test_og_description_still_wins_when_it_is_a_real_caption():
    og = "1,234 likes, 56 comments - 어니언 (@onion) on Instagram: \"성수동 어니언 성수 오늘도 팡도르 7,000원\""

    def fetcher(url: str):
        return {"ok": True, "status": 200, "meta": {"og:title": "어니언", "og:description": og}, "html": ""}

    called: list[str] = []

    def oembed(url: str):
        called.append(url)
        return {"ok": True, "title": CAPTION}

    result = extractor.extract_place(
        url="https://www.instagram.com/p/Cabc123/",
        fetcher=fetcher,
        instagram_oembed_fetcher=oembed,
        allow_network=False,
    )
    assert result["signals"]["fetched_source"] == "instagram_og"
    assert called == [], "og 캡션이 멀쩡하면 oEmbed 를 부르지 않는다(요청 절약)"


def test_structured_caption_from_json_ld_is_still_first_choice():
    address = "인천 서구 가좌2동 30-48"
    payload = json.dumps({
        "@type": "SocialMediaPosting",
        "url": "https://www.instagram.com/reel/Df6RMdWgr9R/",
        "articleBody": f"📍 안씨토스트\n주소: {address}",
    })
    result = extractor.extract_place(
        url="https://www.instagram.com/reel/Df6RMdWgr9R/",
        fetcher=lambda _: {"ok": False, "reason": "thin_meta", "html": f'<script type="application/ld+json">{payload}</script>'},
        instagram_oembed_fetcher=_oembed(),
        allow_network=False,
    )
    assert result["signals"]["fetched_source"] == "instagram_structured"
    assert result["draft"]["name"] == "안씨토스트"
