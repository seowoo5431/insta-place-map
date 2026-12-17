"""구름이 11차(2026-12-18) P0 오인율 수정 회귀 테스트.

실서버 14개 링크 실측(`work/ssokpin-compare-1218/live14_results.json`)에서 드러난
오인 3건(#2·#8·#14)과 지역 라벨 오류 2건(#6·#9)을 같은 캡션으로 고정한다.

- A. 비장소 게시물 가드: 레시피·제작 과정 신호 + 명시 주소 없음 → 해시태그만으로
  확정 상호명·exact 좌표를 만들지 않는다(#8). #11·#12·#13은 계속 안전하게 남는다.
- B. 다중 장소 누락 방지: `5개` 머리글 + `1.상호` 번호 목록(#2), `🐓 상호 / 📍 주소`
  목록(#14)을 다중으로 잡고, 후보 3개 제한을 풀어 전체 목록을 내린다.
- C. 지역 라벨은 검증된 주소의 행정구역(구·시)에서 파생한다(#6 대덕구, #9 유성구).
  캡션·해시태그 추정과 충돌하면 라벨을 숨긴다.
"""

from __future__ import annotations

import pytest

from app.services import extractor, geocode, multi_place

# 실서버 실측에 쓴 캡션 그대로(2026-12-18).
CAPTION_2 = (
    "대전 맛집 5개 소개합니다. 순서랑 순위는 무관하고 기준은 그냥 제가 좋아하고 자주 가는 곳들입니다.\n\n"
    "1.토미야\n월평동에 있는 우동 맛집\n토리텐 붓카케 : 9,500원\n차가운 쯔유를 부어 먹는 붓카케우동을 추천드려요.\n\n"
    "2.피제리아다알리\n지족동에 있는 화덕피자 맛집\n마르게리따 : 23,000원\n\n"
    "3.돈태일\n대전 야구장 근처에 있는 일본식 돈카츠 맛집\n제주 난축맛돈 등심 : 18,000원\n\n"
    "4.숯골원냉면\n신성동에 있는 대전 대표 평냉 맛집.\n물냉면 : 11,000원\n\n"
    "5.버거베이트\n도안동에 본점이 있고 시청역 근처에도 지점이 있는 수제버거 맛집.\n더블치즈버거 : 11,900원\n\n"
    "#대전맛집 #대전현지인맛집 #대전맛집추천"
)
CAPTION_6 = (
    "대전 중리동에 숨어있는 23년 내공 가브리살 원조집\n직접담근 김치에 23년내공 족발까지 레전드 찐맛집\n\n"
    "#왕가장충동왕족발\n\n대전 중리동에는 연예인들 싸인 싹 걸린 20년 넘은 족발 찐 맛집이 하나 있는데\n\n"
    "▪️< 왕가장충동왕족발 >\n◾️대전 대덕구 쌍청당로 8 1층\n▪️매일 15:00 ~ 24:00\n\n"
    "#대전가브리살보쌈 #대전보쌈  #대전족발 #중리동맛집"
)
CAPTION_8 = (
    "🐵\n계속 보게되는 빵만드는 영상\n\n필링은 푸딩처럼 부드럽고\n쿠키는 고소해서 너무 맛있는 몽스 에그타르트입니다 🫠\n\n"
    "#에그타르트#몽스베이커리#mongsbakery#bakery#분당맛집"
)
CAPTION_9 = (
    "크림순대국밥에 직화곱창 먹으러 달려가실 분?\n\n📍광주서울곱창 대전봉명점\n➡️ 대전 유성구 봉명동 617-4\n\n"
    "✅ 크림순대국밥+깍두기 최강조합 미쳤음\n✅ 곱창은 매운맛 시켜서 마요네즈 찍먹이 진리\n\n"
    "#대전맛집 #봉명동맛집 #대전곱창 #광주서울곱창대전봉명점"
)
CAPTION_11 = (
    "From frozen berries to Raspberry White Chocolate Fudge. \n\nRich, chewy, and bursting with real raspberry flavor.\n"
    "No baking, no refrigeration—just one irresistible !\n\n"
    "#pastrychef #raspberrywhitechocolatefudge #fyp #nobakenofreeze"
)
CAPTION_12 = (
    "If you’re a fan of honey butter toast (which we actually do too 😏) you’re gonna LOVE THESE \n\n"
    "#artisanbakery #asianbakery #honeybuttertoast"
)
CAPTION_13 = (
    "Les meilleurs croissant chocolat de Paris chez @cedricgrolet🥐 \n.\n.\n.\n.\n.\n.\n"
    "#chocolate #croissant #paris #food"
)
CAPTION_14 = (
    "음식과 타협하지 않는 미식가 다이나믹듀오의 최자.\n’최자로드 시즌 7‘에 나온 최자 애착 제주 맛집을 소개합니다.\n\n"
    "🐓 골목식당\n📍 제주 제주시 중앙로 63-9\n\n"
    "🌮 라스또르따스\n📍 제주시 광양11길 8-1\n\n"
    "🐓 성미가든\n📍 제주시 조천읍 교래1길 2\n\n"
    "🥩 연정식당\n📍 제주시 신광로10길 29\n\n"
    "🥘 만민식당\n📍 제주시 한림읍 중산간서로 4618-1\n\n"
    "🥗 참솔식당\n📍 제주시 애월읍 유수암평화5길 21 \n\n"
    "🐟 도두횟집\n📍 제주 제주시 도두3길 48\n\n"
    "🥘 산지해장국\n📍 제주 제주시 노형9길 16-1\n\n"
    "🍜 곰막식당\n📍 제주시 구좌읍 구좌해안로 64\n\n"
    "📸 최자로드\n-\n#제주 #최자로드"
)


def _extract(text: str) -> dict:
    return extractor.extract_place(text=text, allow_network=False, allow_ai=False)


# --------------------------------------------------------------------------- #
# A. 비장소 게시물 가드 (#8 유형)
# --------------------------------------------------------------------------- #
def test_recipe_post_without_address_is_not_confirmed_by_hashtags(monkeypatch):
    """#8: `빵만드는 영상` + 주소 없음 + 해시태그만 → 이름·좌표를 확정하지 않는다."""
    monkeypatch.setattr(extractor.ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **_kwargs: True)
    monkeypatch.setattr(
        extractor.ai_extractor,
        "extract_fields",
        lambda *_args, **_kwargs: {
            "name": "몽스 에그타르트", "region": "분당", "address": None,
            "category": "카페", "menus": [], "summary": "에그타르트.", "tags": ["디저트"],
        },
    )
    monkeypatch.setattr(extractor, "match_shared_place", lambda *_args, **_kwargs: None)
    # 실서버에서는 지오코딩 검색이 exact 좌표를 돌려줬다.
    monkeypatch.setattr(geocode, "geocode", lambda *_args, **_kwargs: (37.3844, 127.1315, "exact"))

    result = extractor.extract_place(text=CAPTION_8, allow_network=False, allow_ai=True)
    draft, signals = result["draft"], result["signals"]

    assert signals.get("non_place_guard") is True
    assert signals.get("non_place_signal") == "recipe"
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert {"name", "coords", "address"}.issubset(set(result["needs_review"]))
    assert extractor.NON_PLACE_WARNING in result["warnings"]
    assert signals["auto_save_match"] is False


def test_extract_api_does_not_refill_guarded_coordinates(client, login, bearer, monkeypatch):
    """비장소 가드로 좌표를 비운 초안을 `/api/places/extract`가 다시 지오코딩하지 않는다."""
    calls: list[str] = []

    def fake_extract(**_kwargs):
        return {
            "draft": {"name": "몽스 에그타르트", "region": "분당", "address": None,
                      "category": "카페", "lat": None, "lng": None, "coord_accuracy": None,
                      "source_platform": "instagram"},
            "confidence": 0.3, "candidates": [], "warnings": [extractor.NON_PLACE_WARNING],
            "source_platform": "instagram", "source_label": "인스타그램",
            "signals": {"non_place_guard": True, "non_place_signal": "recipe", "auto_save_match": False},
            "needs_review": ["name", "address", "coords"], "seek_text": True,
        }

    def fake_geocode(*args, **kwargs):
        calls.append(str(args))
        return 37.3844, 127.1315, "exact"

    monkeypatch.setattr(extractor, "extract_place", fake_extract)
    monkeypatch.setattr("app.main.geocode.geocode", fake_geocode)
    headers = bearer(login()["access_token"])
    response = client.post("/api/places/extract", headers=headers,
                           json={"url": "https://www.instagram.com/reel/DbKXIwGyC96/", "save": False})
    assert response.status_code == 200, response.text
    draft = response.json()["draft"]
    assert draft["lat"] is None and draft["lng"] is None
    assert calls == []


@pytest.mark.parametrize("caption", [CAPTION_11, CAPTION_12, CAPTION_13])
def test_non_place_and_overseas_recipes_stay_safe(caption):
    """#11·#12·#13: 이름 미확인·좌표 없음·확인 필요가 유지된다(회귀)."""
    result = _extract(caption)
    draft = result["draft"]
    assert draft["name"] == "이름 미확인"
    assert draft["lat"] is None and draft["lng"] is None
    assert draft["coord_accuracy"] is None
    assert {"name", "address", "coords"}.issubset(set(result["needs_review"]))


def test_normal_address_post_is_not_treated_as_recipe(monkeypatch):
    """주소가 있는 정상 게시물(실측 #1)은 레시피 가드에 걸리지 않는다.

    #1 캡션에는 `#불닭볶음면레시피` 해시태그가 있지만 본문은 신메뉴 소개이고 주소가 있다.
    """
    caption = (
        "세상에서 제일 고능한 조합 🍕✨\n\n고구마피자+불닭볶음면st 신메뉴\n\n"
        "📍부산 수영구 광남로 77 #앙시앙\n\n#광안리카페 #불닭볶음면레시피"
    )
    result = _extract(caption)
    assert not result["signals"].get("non_place_guard")
    assert result["draft"]["region"] == "수영구"
    assert extractor.NON_PLACE_WARNING not in result["warnings"]


# --------------------------------------------------------------------------- #
# B. 다중 장소 누락 방지 (#2·#14)
# --------------------------------------------------------------------------- #
def test_numbered_five_place_post_is_flagged_and_lists_all_candidates():
    """#2: `5개` 머리글 + `1.상호` 번호 목록 → 다중 경고 + 후보 전체."""
    result = _extract(CAPTION_2)
    signals = result["signals"]
    names = [row["name"] for row in result["candidates"]]

    assert signals["multiple_places"] is True
    assert signals["multiple_place_count"] == 5
    assert "name" in result["needs_review"]
    assert result["draft"]["coord_accuracy"] != "exact"
    assert any("여러 곳(5곳)" in warning for warning in result["warnings"])
    for expected in ("토미야", "피제리아다알리", "돈태일", "숯골원냉면", "버거베이트"):
        assert expected in names


def test_marker_address_nine_place_post_lists_all_remaining_candidates():
    """#14: 9곳을 1곳만 뽑고 끝내지 않는다 — 후보 3개 제한을 풀어 나머지 8곳을 내린다."""
    result = _extract(CAPTION_14)
    signals = result["signals"]
    names = [row["name"] for row in result["candidates"]]

    assert signals["multiple_places"] is True
    assert signals["multiple_place_count"] == 9
    assert result["draft"]["name"] == "골목식당"
    assert result["draft"]["coord_accuracy"] != "exact"
    assert "name" in result["needs_review"]
    assert any("여러 곳(9곳)" in warning for warning in result["warnings"])
    for expected in ("라스또르따스", "성미가든", "연정식당", "만민식당", "참솔식당",
                     "도두횟집", "산지해장국", "곰막식당"):
        assert expected in names
    assert "최자로드" not in names


def test_extract_many_returns_all_places_and_reports_remaining():
    """`여러 곳 담기` API: #2 5곳 전부, #14는 limit 8에서 9곳 중 8곳 + 남은 1곳."""
    two = multi_place.extract_many(None, CAPTION_2, 8)
    assert two["count"] == 5 and two["total"] == 5 and two["remaining"] == 0
    assert [item["draft"]["name"] for item in two["items"]] == [
        "토미야", "피제리아다알리", "돈태일", "숯골원냉면", "버거베이트",
    ]

    fourteen = multi_place.extract_many(None, CAPTION_14, 8)
    assert fourteen["count"] == 8
    assert fourteen["total"] == 9
    assert fourteen["remaining"] == 1
    assert fourteen["truncated"] is True
    assert "골목식당" in [item["draft"]["name"] for item in fourteen["items"]]

    full = multi_place.extract_many(None, CAPTION_14, 12)
    assert full["count"] == 9 and full["remaining"] == 0


def test_single_place_post_is_still_not_multi():
    result = _extract("📍성수동 어니언 성수\n팡도르 7,000원\n#성수카페")
    assert result["signals"]["multiple_places"] is False
    assert result["signals"]["multiple_place_count"] == 0


# --------------------------------------------------------------------------- #
# C. 지역 라벨 — 검증된 주소의 행정구역 (#6·#9)
# --------------------------------------------------------------------------- #
def test_address_region_is_used_instead_of_brand_town_name():
    """#6: 상호 `왕가장충동왕족발` 안의 `장충동`이 아니라 주소의 대덕구를 쓴다."""
    result = _extract(CAPTION_6)
    assert result["draft"]["region"] == "대덕구"
    assert not result["signals"].get("region_label_hidden")


def test_ai_region_cannot_override_verified_address_region(monkeypatch):
    """#9: AI가 `명동`이라고 답해도 주소(대전 유성구)의 행정구역을 쓴다."""
    monkeypatch.setattr(extractor.ai_extractor, "available", lambda allow_network=None: True)
    monkeypatch.setattr(extractor.ai_extractor, "needs_refinement", lambda **_kwargs: True)
    monkeypatch.setattr(
        extractor.ai_extractor,
        "extract_fields",
        lambda *_args, **_kwargs: {
            "name": "광주서울곱창 대전봉명점", "region": "명동", "address": None,
            "category": "맛집", "menus": [], "summary": "곱창.", "tags": [],
        },
    )
    monkeypatch.setattr(extractor, "match_shared_place", lambda *_args, **_kwargs: None)

    result = extractor.extract_place(text=CAPTION_9, allow_network=False, allow_ai=True)
    assert result["draft"]["region"] == "유성구"


def test_conflicting_caption_region_hides_the_label(monkeypatch):
    """주소는 대전 대덕구인데 해시태그가 성수동을 가리키면 라벨을 숨긴다(region 검토 소음 없이)."""
    # 검증된 좌표가 대전이고 해시태그 추정(성수동)이 170km 떨어져 있어 충돌한다.
    monkeypatch.setattr(geocode, "geocode", lambda *_args, **_kwargs: (36.3629, 127.4354, "exact"))
    caption = "📍 왕가장충동왕족발\n대전 대덕구 쌍청당로 8\n#성수동맛집"
    result = _extract(caption)
    assert result["signals"].get("region_label_hidden") is True
    assert result["draft"]["region"] is None
    assert "region" not in result["needs_review"]
    assert not any("지역을 찾지 못했어요" in warning for warning in result["warnings"])
