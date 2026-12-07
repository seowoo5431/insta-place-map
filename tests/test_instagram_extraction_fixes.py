"""인스타 12건 실서버 검증(2026-12-07)에서 찾은 추출 보완 5가지의 회귀 테스트.

실제 게시물의 캡션·og:title 을 그대로 옮겨 왔다(네트워크 없이 돈다).

1. 도로명 번호 잘림(486→48)과 `구좌읍`·`표선면` 주소
2. 다른 낱말에 붙은 지역 이름(`부산돼지국밥대전`) 오인
3. 주소의 구·시로 동네(region) 채우기
4. 본문에 상호가 없을 때 계정 표시명(og:title) 활용
5. 주소 없는 exact 좌표·여러 곳 나열 게시물 보수화
"""

from __future__ import annotations

import pytest

from app.services import extractor, geocode


def _extract(text=None, url=None, fetcher=None, searcher=None):
    return extractor.extract_place(
        text=text,
        url=url,
        fetcher=fetcher,
        allow_network=False,
        searcher=searcher or (lambda query, limit=5, **_: {"items": []}),
    )


def _fetcher(meta=None):
    def fetch(url: str):
        return {"ok": True, "status": 200, "meta": meta or {}, "html": "", "final_url": url}

    return fetch


# 실제 검증 게시물 A·D·G·H·I·J·K·L 의 본문(서버가 읽은 source_text).
CAPTION_A = """키릴

아메리카노 4.8
라떼 5.0
까눌레 3.8
에끌레어 8.0
그 외 10.0~

케이크 디자인을 보면 납득이 가는 가격이다. 디저트 다 먹어보기 도전!

주소: 서울 강서구 공항대로53길 23 1층 키릴 파티스리
근처역 : 증미역 4번 출구, 등촌역 1번 출구
휴무 : 월,화
오픈 : 12:30~19:00(디저트 소진시 마감)
전화 : 02-3664-2398
"""

CAPTION_D = """최근 김연아도 다녀간 강서구 대형 핫플카페!!
#강서구 #오플로우

리버뷰+선셋뷰가 장난없는 곳임ㄷㄷ
낙동강뷰와 지하정원으로 힐링 제대로임!!
빵돌이들 눈 돌아가는 베이커리 클라스 보소?
당일생산+당일판매로 믿먹이고!!
제일 인기가 핫한 시오빵은 필먹임!!
1인 3개 한정으로 맘껏 즐기러ㄱㄱ!!

지하1층부터 3층루프탑까지 있는 왕 큰 카페임!!
눈 앞에 시원하게 펼쳐진 낙동강 물멍하러 가자!@

✅부산 강서구 가락대로 1206
✅10:00 - 22:00 (LO 21:30)

#부산신상카페 #명지카페 #강서구카페 #리버뷰카페
"""

CAPTION_G = """#소주물검단신도시점
.
나는 진짜 검단신도시에 사는게 너무너무 좋다.
맛집 발굴이 짜릿해!
오늘 진짜 찐 추천하는 집은 생긴지 얼마 되지 않은
따끈한 고깃집 !
시그니처 메뉴가 마늘이 올라간 소고기 주물럭 고기👍🏻
신선한 소고기에 달큰 은은한 양념
그위에 가득 올라간 마늘!
진짜 우리 동네에 소주물 생겨서 넘 좋다!
.
📌소주물 검단신도시점
인천 서구 바리미로5번길 16 1층 110, 111호
주차 공간은 건물 지하주차장 이용가능 / 최대 2시간 제한
"""

CAPTION_H = """💚그리트💚
0507-1313-4345
제주 서귀포시 표선면 일주동로 6010
매일 10:00~20:00/ 월요일 휴무

오늘은 서귀포 표선면에 위치한
"그리트"라는 카페에 대해 소개하려고 해요

본격적인 귤시즌을 대비한 감성카페랍니다~
"""

CAPTION_I = """🦞월정크랩🦞
📞064-784-9553
📌제주 제주시 구좌읍 해맞이해안로 486 월정에비뉴 202호
🕛매일 11:00 - 22:00 / 마지막 주문 20:30

제주시 구좌읍에 위치한
월정크랩에 대해
소개해드릴려고 해요
"""

CAPTION_J = """외부에서 잘 보이지 않다보니 물결이 어디있는지 문의하시는 분들이 계세요.
산지등대가 보이면 다 오신거에요. 이렇게 들어가도 되나(?) 싶을 정도로 과감하게 들어오세요!!

#카페물결 #산지등대
#제로웨이스트 #친환경카페
#제주항카페 #건입동카페
"""

CAPTION_K = """변우석 팬이라면 저장 필수🤎
요즘 핫한 변우석 PICK 카페만 모아봤어☕️

한남동부터 해방촌, 성수까지
변우석이 직접 다녀간 카페들이라
팬들 사이에서는 이미 성지순례 코스로 유명한 곳들✨

같은 자리에 앉아 사진도 찍고📸
변우석 PICK 메뉴도 따라 먹어보자!
"""

CAPTION_L = """부산 국밥 1등, 없었습니다

3만 8,194명이 투표한
부산돼지국밥대전

✔️ TOP3 (가나다순)
수변최고돼지국밥 (민락동)
영진돼지국밥 (신평동)
합천국밥집 (용호동)

부산시는 1등을 안 정했어요
득표수도 비공개고요

여러분 마음속 1등은
어디예요? 댓글로 🍲

#부산돼지국밥 #부산맛집 #충효일기
"""


# --------------------------------------------------------------------------- #
# 1. 도로명 번호·읍/면 주소
# --------------------------------------------------------------------------- #
def test_road_number_is_not_truncated_before_a_word_starting_with_month():
    assert extractor._loose_address("제주 제주시 구좌읍 해맞이해안로 486 월정에비뉴 202호") == (
        "해맞이해안로 486"
    )
    # 486을 48로 자르지 않는다.
    assert "48" not in extractor._loose_address("해맞이해안로 486 월정에비뉴").split()


def test_full_address_keeps_eup_and_myeon_parts():
    assert extractor._full_address("제주 서귀포시 표선면 일주동로 6010") == "제주 서귀포시 표선면 일주동로 6010"
    assert extractor._full_address("제주 제주시 구좌읍 해맞이해안로 486 월정에비뉴 202호") == (
        "제주 제주시 구좌읍 해맞이해안로 486"
    )


def test_caption_keeps_full_road_number():
    draft = _extract(text=CAPTION_I)["draft"]
    assert draft["address"] == "제주 제주시 구좌읍 해맞이해안로 486"
    assert draft["address"].endswith("486")


def test_caption_keeps_myeon_in_address():
    draft = _extract(text=CAPTION_H)["draft"]
    assert draft["address"] == "제주 서귀포시 표선면 일주동로 6010"


# --------------------------------------------------------------------------- #
# 2. 붙어 있는 지역 이름
# --------------------------------------------------------------------------- #
def test_find_districts_prefers_the_word_boundary_match():
    assert geocode.find_districts("부산돼지국밥대전") == []
    assert geocode.find_sido("부산돼지국밥대전") == "부산"


def test_glued_district_does_not_become_the_pin_region():
    draft = _extract(text=CAPTION_L)["draft"]
    assert draft["region"] != "대전"


def test_hashtag_region_still_reads():
    assert geocode.find_districts("#성수카페")[0][0] == "성수동"
    assert geocode.find_districts("성수동 어니언")[0][0] == "성수동"


# --------------------------------------------------------------------------- #
# 3. 주소의 구·시로 region 채우기
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("address", "region"),
    [
        ("서울 강서구 공항대로53길 23 1층", "강서구"),
        ("부산 강서구 가락대로 1206", "강서구"),
        ("인천 서구 바리미로5번길 16 1층", "서구"),
        ("서울 성동구 성수이로 78 2층", "성수동"),
        ("대전 중구 계룡로 924-1", "대전"),
    ],
)
def test_region_from_address(address, region):
    assert geocode.region_from_address(address) == region


def test_sido_only_address_has_no_region():
    assert geocode.region_from_address("서울특별시") is None
    assert geocode.region_from_address("") is None


@pytest.mark.parametrize("caption,region", [(CAPTION_A, "강서구"), (CAPTION_D, "강서구"), (CAPTION_G, "서구")])
def test_full_address_fills_region_and_removes_warning(caption, region):
    result = _extract(text=caption)
    draft = result["draft"]
    assert draft["region"] == region
    assert "region" not in result["needs_review"]
    assert not any("지역을 찾지 못했어요" in warning for warning in result["warnings"])


# --------------------------------------------------------------------------- #
# 4. 계정 표시명
# --------------------------------------------------------------------------- #
def test_account_display_name_is_used_when_caption_has_only_a_menu():
    result = _extract(
        url="https://www.instagram.com/p/DdD0aCNGa9m/",
        fetcher=_fetcher({
            "og:title": 'Instagram의 경동양과점님 : "9월_ 무화과 홀케이크"',
            "og:description": (
                '12 likes, 0 comments - kyungdong_bakery - September 3, 2026: "'
                "9월_ 무화과 홀케이크\\n\\n잘 익은 달콤한 무화과를 가득 담고, 부드러운 바닐라 크림에\\n"
                '📍예약문의 : 프로필링크의 카카오톡채널"'
            ),
        }),
    )
    draft = result["draft"]
    assert draft["name"] == "경동양과점"
    assert result["signals"]["name_source"] == "account"
    # 계정 표시명은 확정이 아니라 후보이므로 확인을 요청한다.
    assert "name" in result["needs_review"]


def test_account_name_is_not_used_when_caption_has_a_marker_name():
    result = _extract(
        url="https://www.instagram.com/p/DdD0aCNGa9m/",
        fetcher=_fetcher({
            "og:title": 'Instagram의 경동양과점님 : "…"',
            "og:description": '1 likes, 0 comments - a - January 1, 2026: "📍성수동 어니언 성수\\n팡도르 7,000원"',
        }),
    )
    assert result["draft"]["name"] == "어니언 성수"


def test_account_name_completes_a_truncated_hashtag_name():
    result = _extract(
        url="https://www.instagram.com/p/CTt4CEjFKW6/",
        fetcher=_fetcher({
            "og:title": 'Instagram의 카페물결님 : "외부에서 잘 보이지 않다보니…"',
            "og:description": '1 likes, 0 comments - wave - January 1, 2021: "물결이 어디있는지 문의하시는 분들이 계세요.\\n#카페물결 #산지등대 #제주항카페"',
        }),
    )
    assert result["draft"]["name"] == "카페물결"


# --------------------------------------------------------------------------- #
# 5. 좌표 정확도·여러 곳 나열
# --------------------------------------------------------------------------- #
def test_name_only_search_in_a_broad_region_is_not_exact(monkeypatch):
    """주소 없이 `물결`+`제주`로 찾은 다른 지점(10.9km)을 exact 로 두지 않는다."""

    def fake_search(query, *, limit=5, allow_network=None, address=None, origin=None, **_):
        if "물결" in query:
            return {"provider": "kakao", "items": [{
                "name": "물결", "lat": 33.54, "lng": 126.66, "precision": "exact",
                "road_address": "제주 제주시 조천읍 함덕로 1", "address": "제주 제주시 조천읍 함덕리 1",
                "place_url": "https://place.map.kakao.com/1",
            }]}
        return {"provider": "kakao", "items": []}

    monkeypatch.setattr(geocode, "search_places", fake_search)
    result = _extract(text=CAPTION_J)
    draft = result["draft"]
    assert draft["coord_accuracy"] == "approx"
    assert "coords" in result["needs_review"]


def test_address_search_keeps_exact():
    def searcher(query, limit=5, **_):
        return {"items": [{
            "name": "키릴 파티스리", "lat": 37.55, "lng": 126.85, "precision": "exact",
            "road_address": "서울 강서구 공항대로53길 23", "address": "서울 강서구 등촌동 1-1",
            "place_url": "https://place.map.kakao.com/9",
        }]}

    result = _extract(text=CAPTION_A, searcher=searcher)
    assert result["draft"]["coord_accuracy"] == "exact"


@pytest.mark.parametrize("caption", [CAPTION_L, CAPTION_K])
def test_multiple_place_post_is_flagged(caption):
    result = _extract(text=caption)
    assert result["signals"]["multiple_places"] is True
    assert "name" in result["needs_review"]
    assert any("여러 곳" in warning for warning in result["warnings"])


def test_single_place_post_is_not_flagged_as_multi():
    result = _extract(text="📍성수동 어니언 성수\n팡도르 7,000원\n#성수카페")
    assert result["signals"]["multiple_places"] is False


def test_junk_road_name_is_not_an_address():
    assert extractor._loose_address("여러분 마음속 1등은 어디예요? 댓글로 🍲") is None
    draft = _extract(text=CAPTION_L)["draft"]
    assert draft["address"] is None
