"""100건 실서버 전수 테스트(2026-12-13)에서 나온 가게명 오류 25건의 회귀 테스트.

표본: `work/insta-100-test/learning_dataset.jsonl`(인스타 맛집 링크 100개).
오류는 대부분 **표지 줄(📍/📌) 파서**와 **주소로 찾은 지도 상호의 덮어쓰기**에서 나왔다.
여기서 쓰는 캡션은 그때 문제를 일으킨 실제 표기의 축약본이다.
모든 테스트는 네트워크 없이 돈다(지도 검색은 가짜 함수, `GEOCODE_PROVIDER=offline`).
"""

from __future__ import annotations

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


# --------------------------------------------------------------------------- #
# ① 표지 줄: 상호와 주소를 함께 파싱하고, 주소·역·메뉴·안내·핸들은 이름에서 뺀다
# --------------------------------------------------------------------------- #
def test_marker_landmark_and_address_lines_do_not_become_name():
    """`📍삼각지역 1번출구`·`📍… 107호, 108호`는 이름이 아니다(표본 #20·#9)."""
    caption = (
        "용산점📍#필앳홈스테이크하우스\n"
        "📍삼각지역 1번출구\n"
        "📍서울 용산구 한강대로62길 45-17 (주차불가) 1층 107호, 108호, 109호\n"
        "⏰오전 11시부터 21시까지\n"
        "#용산맛집 #이태원맛집"
    )
    result = _extract(caption)

    assert result["draft"]["name"] == "필앳홈스테이크하우스"
    assert result["draft"]["address"] == "서울 용산구 한강대로62길 45-17"


def test_marker_uses_hashtag_shop_name_and_branch_fragment_is_dropped():
    """`📍 #모멘트커피 2호점` → 이름 모멘트커피, `2호점`은 버린다(표본 #39)."""
    result = _extract("📍 #모멘트커피 2호점 📍\n: 서울 마포구 월드컵북로4길 29\n#홍대카페")

    assert result["draft"]["name"] == "모멘트커피"


def test_marker_handle_menu_and_notice_lines_are_rejected():
    """핸들·메뉴 줄·안내 문구는 이름이 아니다(표본 #14·#22·#46·#94)."""
    handle = _extract("📍[비캔드] @beekend.seoul\n- 위치: 서울 마포구 망원로10길 11-12 1층\n#망원동카페")
    menu = _extract("⚲\n윤멘\n서울 마포구 합정동 395-1\n•모츠츠케멘 단일메뉴\n200g (₩15,500)\n#윤멘")
    notice = _extract(
        "위치 : 기승전골 강남점(서울 강남구 봉은사로21길 8 )\n"
        "영상 속 메뉴\n- 뼈구이(소) 35,000원\n- 셀프바 <- 리뷰 작성시 무료\n"
        "⭐️9월20일까지 이벤트⭐️"
    )

    assert handle["draft"]["name"] == "비캔드"
    assert menu["draft"]["name"] == "윤멘"
    assert notice["draft"]["name"] == "기승전골 강남점"


def test_marker_menu_price_and_building_name_are_not_names():
    """`생망고빙수 29.9`·`204호`·`2호점`은 이름이 아니다(표본 #49·#54)."""
    drink = _extract("📍 #커피콩\n서울 노원구 동일로191가길 19 1층\n📋MENU\n✔생망고빙수 29.9")
    floor = _extract("가게정보▼\n- #키오스크\n- 서울 마포구 월드컵로19길 74 204호")

    assert drink["draft"]["name"] == "커피콩"
    assert floor["draft"]["name"] == "키오스크"


# --------------------------------------------------------------------------- #
# ② 캡션에 명시 상호가 있으면 지도 검색 이름으로 덮어쓰지 않는다
# --------------------------------------------------------------------------- #
def _dummy_searcher(name: str, address: str):
    def search(query, limit=5, **_):
        return {
            "items": [
                {
                    "name": name,
                    "road_address": address,
                    "address": address,
                    "lat": 37.5,
                    "lng": 126.7,
                    "place_url": "https://place.map.kakao.com/123456",
                    "precision": "exact",
                }
            ]
        }

    return search


def test_map_search_does_not_overwrite_caption_name():
    """같은 건물의 다른 업체명(`코코호도 상동점`)이 캡션 상호 `천객가`를 덮지 않는다(표본 #92)."""
    address = "경기 부천시 원미구 상동로117번길 31"
    # 이름 근거가 약한 캡션(주소 + 해시태그 상호): 예전에는 주소 검색이 이름을 덮어썼다.
    caption = f"📍 {address}\n#천객가\n꿔바로우 세트 31,000원"
    result = _extract(caption, searcher=_dummy_searcher("코코호도 상동점", address))

    assert result["draft"]["name"] == "천객가"
    assert "name" in result["needs_review"]  # 앱에서 한 번 확인하게 한다
    # 좌표·주소는 같은 건물이라 지도에서 받아도 된다.
    assert result["draft"]["coord_accuracy"] == "exact"


def test_explicit_shop_label_never_goes_to_map_search():
    """`상호명: #천객가`처럼 작성자가 밝힌 상호는 주소 검색 대상이 아니다(표본 #92·#97)."""
    address = "경기 부천시 원미구 상동로117번길 31"
    caption = f"상호명: #천객가\n위치: {address} 1층 105호\n#부천상동맛집"
    result = _extract(caption, searcher=_dummy_searcher("코코호도 상동점", address))

    assert result["draft"]["name"] == "천객가"
    assert result["signals"]["name_source"] == "label"


def test_map_search_name_is_adopted_when_caption_has_no_name():
    """캡션에 상호가 없고 주소만 있으면 주소로 찾은 상호를 쓴다(기존 동작 유지)."""
    address = "서울 광진구 영화사로 19"
    caption = "오마카세 26ps 판초밥을 1인 2만원대에\n주소 : " + address
    result = _extract(caption, searcher=_dummy_searcher("테시오", address))

    assert result["draft"]["name"] == "테시오"
    assert result["signals"]["name_source"] == "address_search"


def test_map_search_matching_caption_name_is_accepted():
    """지도 이름이 캡션 상호와 같으면 그대로 채택한다(주소·좌표 확정)."""
    address = "서울 광진구 영화사로 19"
    caption = "📍테시오\n서울 광진구 영화사로 19"
    result = _extract(caption, searcher=_dummy_searcher("테시오", address))

    assert result["draft"]["name"] == "테시오"


# --------------------------------------------------------------------------- #
# ③ 공백 있는 괄호 표지
# --------------------------------------------------------------------------- #
def test_bracket_name_with_spaces_and_trailing_text():
    """`[ 뉴욕베이글 마켓 ]`·`[ 미스틱래빗 ] 다녀왔는데요?`(표본 #24·#9)."""
    market = _extract(
        "망원동에 위치한 [ 뉴욕베이글 마켓 ] 입니다\n"
        "400도 넘는 화덕에 구운\n📍서울 마포구 월드컵로13길 69 1층"
    )
    rabbit = _extract("복숭아 폭탄\n[ 미스틱래빗 ] 다녀왔는데요?\n📍서울 송파구 백제고분로 426 1층")

    assert market["draft"]["name"] == "뉴욕베이글 마켓"
    assert rabbit["draft"]["name"] == "미스틱래빗"


def test_bracket_only_line_with_hashtag_name():
    """괄호만 있는 줄에 `#상호`를 적은 표기(표본 #7)."""
    result = _extract("[ #미쁘동 연남본점 ]\n📍서울 마포구 동교로38길 33-21 2층\n#연남동맛집")

    assert result["draft"]["name"] == "미쁘동 연남본점"


def test_region_bracket_is_not_a_name_but_its_line_is():
    """`[인천서구_당하동] 20대 사장님이 이룬 …`에서 지역 괄호는 이름이 아니다(표본 #80)."""
    result = _extract(
        "[인천서구_당하동] 20대 사장님이 이룬 인천 상위권 중식당 맛집\n"
        "🔎 수란 본점 (당하동 1079-5)\n"
        "#인천중식당맛집"
    )

    assert result["draft"]["name"] == "수란 본점"


# --------------------------------------------------------------------------- #
# ④ 규칙 파서가 불확실하면 AI로 넘기는 조건
# --------------------------------------------------------------------------- #
def test_needs_refinement_with_weak_name_evidence():
    """전체 confidence가 높아도 이름 근거가 약하면 AI에 넘긴다."""
    assert (
        ai_extractor.needs_refinement(
            name="윤멘", confidence=0.9, accuracy="exact", text="본문", name_confidence=0.45
        )
        is True
    )
    assert (
        ai_extractor.needs_refinement(
            name="어니언 성수", confidence=0.9, accuracy="exact", text="본문", name_confidence=0.95
        )
        is False
    )
    # 근거를 넘기지 않는 기존 호출은 예전과 같이 동작한다.
    assert ai_extractor.needs_refinement(name="어니언", confidence=0.9, accuracy="exact", text="본문") is False


def test_ai_does_not_overwrite_explicit_caption_name(monkeypatch):
    """캡션에 작성자가 적은 상호를 AI가 다른 이름으로 덮지 않는다(표본 #26)."""
    monkeypatch.setattr(ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields",
        lambda text, **_: {"name": "필쑤 고기집", "region": "연남동", "category": "맛집"},
    )
    caption = "미친 깍둑삼겹 땜에 연남동 다시 가야 됨; #숲길정육점\n🔍위치_ 서울 마포구 동교로 256 1층"
    result = extractor.extract_place(text=caption, allow_network=False, searcher=lambda q, limit=5, **_: {"items": []})

    assert result["draft"]["name"] == "숲길정육점"


def test_ai_name_keeps_place_when_caption_has_no_name(monkeypatch):
    """캡션에 상호가 없으면 AI가 읽은 이름을 그대로 쓴다(AI 우선순위 유지)."""
    monkeypatch.setattr(ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(
        ai_extractor,
        "extract_fields",
        lambda text, **_: {"name": "별달돈까스", "region": "둔산동", "category": "맛집"},
    )
    result = extractor.extract_place(
        text="대전 1인 모듬돈까스 13,500원 미친가성비\n치즈카츠+등심카츠+왕새우튀김",
        allow_network=False,
        searcher=lambda q, limit=5, **_: {"items": []},
    )

    assert result["draft"]["name"] == "별달돈까스"
    assert result["signals"]["ai_used"] is True


# --------------------------------------------------------------------------- #
# ⑤ 여러 곳 감지: 표지 개수가 아니라 이름·위치가 갈라지는지로 본다
# --------------------------------------------------------------------------- #
def test_multiple_places_from_two_distinct_marker_places():
    caption = "📍성수동 어니언 성수\n📍연남동 카페 노티드\n#성수카페 #연남동카페"
    result = _extract(caption)

    assert result["signals"]["multiple_places"] is True
    assert any("여러 곳" in warning for warning in result["warnings"])


def test_single_place_with_name_and_address_markers_is_not_multiple():
    """`📍상호` + `📍주소` + 영문 병기 줄은 한 곳이다(오탐 방지)."""
    caption = (
        "📍 낙원역\n🏷 서울특별시 종로구 수표로28길 33-5\n"
        "📍 Nakwon Station\n🏷 33-5, Supyo-ro 28-gil, Jongno-gu, Seoul"
    )
    result = _extract(caption)

    assert result["signals"]["multiple_places"] is False
    assert result["draft"]["name"] == "낙원역"


def test_price_floor_and_lot_numbers_are_not_addresses():
    """`세트로 31,000원`·`샤로수길 2층`·`(지번: …)`은 다른 주소가 아니다(표본 #92·#36·#44).

    예전에는 이 숫자들을 번지로 읽어 한 곳짜리 글에 “여러 곳” 경고를 띄웠다.
    """
    price = _extract(
        "상호명: #천객가\n위치: 경기 부천시 원미구 상동로117번길 31 1층 105호\n"
        "세트로 31,000원에 두 메뉴 다 즐길 수 있습니다!\n#부천상동맛집"
    )
    floor = _extract("🔎 매장 :후추스시\n▫ 주소 :서울 관악구 관악로14길 87 2층\n서울대입구 샤로수길 2층에 숨겨진 찮맛집")
    lot = _extract(
        "🍑#예커피 🍑\n서울 구로구 고척로21나길 63\n( 지번: 서울 구로구 개봉동 56-10 )\n카이막 12,000원"
    )

    for result in (price, floor, lot):
        assert result["signals"]["multiple_places"] is False
        assert not any("여러 곳" in warning for warning in result["warnings"])
    assert price["draft"]["name"] == "천객가"
    assert floor["draft"]["name"] == "후추스시"
    assert lot["draft"]["name"] == "예커피"
