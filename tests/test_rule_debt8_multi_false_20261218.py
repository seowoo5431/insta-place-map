"""규칙 부채 #8(2026-12-18): 한 곳뿐인 글이 여러 곳으로 오인되어 exact가 approx로 떨어지는 경로.

12차 30개 세트 #8(`나랑가`, https://www.instagram.com/reel/Dd51kW7zKLS)은 상호·주소·좌표가
모두 맞았는데도 `여러 곳(2곳)` 경고와 함께 `address·name·coords` 확인 필요가 붙고
`coord_accuracy`가 exact → approx로 떨어졌다.

원인: 캡션 첫 줄 `오도로 10피스에 4만원망원동 인생 참치초밥집`에서 `_loose_address`가
`오도로 10`을 주소로 읽어, `📍 서울 마포구 성미산로 71 1층` 줄과 함께 **주소 두 개**로
세어졌다(`multiple_addresses=True` → `multiple_places=True` → exact 좌표 강등).

수정: 여러 곳 판정에는 **주소로 적은 줄**만 센다(`_cited_address`). 문장 속에서 우연히
걸린 주소는 세지 않는다. 주소 줄로 인정하는 기준은 (1) 시·도로 시작하는 정식 주소,
(2) `주소:`·`📍` 라벨 주소, (3) 줄이 주소만으로 이루어졌거나 상호가 붙어도 6자 이하인
시·도 생략 주소다.
"""

from __future__ import annotations

from app.services import extractor, geocode

# 실서버 12차 실측 #8 캡션 그대로.
CAPTION_8 = (
    "오도로 10피스에 4만원망원동 인생 참치초밥집🍣\n\n"
    "평일 오픈 시간에 맞춰 가도\n앞에 대기가 10팀 넘게 있는\n망원동에서 제일 핫한 초밥집이에요.\n\n"
    "9석 다찌만 있는 작은 곳이라\n웨이팅은 각오하고 가야 하는데\n기다리고 먹어보니 왜 유명한지 알겠어요.\n\n"
    "오도로는 입에 넣자마자\n솜사탕처럼 부드럽게 녹아내리고\n고소한 기름기가 진하게 퍼져요.\n\n"
    "조금 덜 기름진 도로초밥은\n더 저렴하게 먹을 수 있어서\n취향 따라 골라 먹기 좋고요.\n\n"
    "기본으로 뜨끈한 우동도 나와서\n일본에서 비싸게 먹었던 초밥보다\n오히려 더 만족하고 나온 곳이에요.\n\n"
    "#나랑가\n📍 서울 마포구 성미산로 71 1층\n\n#망원동맛집 #망원맛집 #참치맛집"
)


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


# --------------------------------------------------------------------------- #
# 1. 주소로 적은 줄만 센다
# --------------------------------------------------------------------------- #
def test_address_inside_prose_is_not_a_cited_address():
    """`오도로 10피스…`에서 걸린 `오도로 10`은 주소로 적은 줄이 아니다."""
    for menu in ("오도로 10피스", "오도로 10 피스", "오도로 10피스에 4만원", "오도로 10피스에 4만원망원동 인생 참치초밥집🍣"):
        assert extractor._address_from(menu) is None
        assert extractor._cited_address(menu) is None
    assert extractor._address_from("오도로 10피스\n성수이로 78") == "성수이로 78"
    assert extractor._address_from("성수이로 78 피스빌딩") == "성수이로 78"
    assert extractor._cited_address("오도로 10피스에 4만원망원동 인생 참치초밥집🍣") is None


def test_address_lines_are_still_counted():
    """핀·정식 주소·시·도 생략 주소 줄은 그대로 주소로 센다."""
    assert extractor._cited_address("📍 서울 마포구 성미산로 71 1층") == "서울 마포구 성미산로 71 1층"
    assert extractor._cited_address("📍 성수이로 78 2층") == "성수이로 78 2층"
    assert extractor._cited_address("나랑가 성수이로 78") == "성수이로 78"


# --------------------------------------------------------------------------- #
# 2. #8 재현: 한 곳 글은 다중으로 세지 않고 exact 좌표를 유지한다
# --------------------------------------------------------------------------- #
def test_single_place_post_keeps_exact_coordinates(monkeypatch):
    """실서버에서 exact 좌표(kakao:18257463)를 받았던 #8은 다중 오인 없이 exact로 남는다."""
    monkeypatch.setattr(extractor.ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **_kwargs: True)
    monkeypatch.setattr(
        extractor.ai_extractor,
        "extract_fields",
        lambda *_args, **_kwargs: {
            "name": "나랑가",
            "region": "망원동",
            "address": "서울 마포구 성미산로 71 1층",
            "category": "맛집",
            "menus": [],
            "summary": "9석 다찌만 있는 작은 초밥집.",
            "tags": ["웨이팅"],
            "lat": 37.5600763925794,
            "lng": 126.915680639528,
        },
    )
    monkeypatch.setattr(extractor, "match_shared_place", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(
        geocode, "geocode", lambda *_args, **_kwargs: (37.5600763925794, 126.915680639528, "exact")
    )

    result = extractor.extract_place(text=CAPTION_8, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert draft["name"] == "나랑가"
    assert draft["address"] == "서울 마포구 성미산로 71 1층"
    assert signals["multiple_addresses"] is False
    assert signals["multiple_places"] is False
    assert signals["multiple_place_count"] == 0
    # 다중 강등 없이 정확 좌표가 유지된다.
    assert draft["coord_accuracy"] == "exact"
    assert "coords" not in result["needs_review"]
    assert "address" not in result["needs_review"]
    assert "name" not in result["needs_review"]
    assert not any("여러 곳" in warning for warning in result["warnings"])


def test_single_place_post_offline_has_no_multi_warning():
    """네트워크·AI 없이도 #8 캡션은 다중 글로 보지 않는다(회귀)."""
    result = _extract(CAPTION_8)
    signals = result["signals"]
    assert signals["multiple_places"] is False
    assert signals["multiple_addresses"] is False
    assert signals["multiple_place_count"] == 0
    assert not any("여러 곳" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 3. 진짜 여러 곳 글은 계속 여러 곳으로 잡는다 (과잉 축소 방지)
# --------------------------------------------------------------------------- #
def test_two_cited_addresses_are_still_multiple():
    """번호·머리글 없이 주소 두 줄만 적은 글도 여러 곳이다(주소로 적은 줄은 그대로 센다)."""
    caption = "오늘 다녀온 성수동 두 곳\n📍 서울 성동구 성수이로 78 2층\n📍 서울 성동구 연무장길 12"
    result = _extract(caption)
    assert result["signals"]["multiple_addresses"] is True
    assert result["signals"]["multiple_places"] is True
    assert any("여러 곳" in warning for warning in result["warnings"])


def test_loose_address_lines_are_still_multiple():
    """시·도를 생략한 주소 줄 두 개도 여러 곳으로 센다."""
    caption = "성수동 카페 두 곳\n📍 성수이로 78 2층\n📍 연무장길 12"
    result = _extract(caption)
    assert result["signals"]["multiple_places"] is True
