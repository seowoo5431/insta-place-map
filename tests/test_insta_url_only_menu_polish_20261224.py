"""인스타 공유 실서버 테스트(2026-12-24) URL-only·메뉴/인용 조각 정리 회귀 테스트.

실서버 테스트(`insta-extract-test-2026-12-24/REPORT.md`, main `d094eb2`)의 두 이슈를 고정한다.

1) `extract-many` URL만 받으면 0곳 — 캡션 텍스트를 함께 보내야 동작했다(T5).
   이제 URL만 오면 단일 `extract`와 같은 안전 공개 경로(정규화 → `fetch_page_meta` →
   og 설명/구조화 캡션 → 공개 oEmbed)로 캡션을 보충해 여러 곳을 그대로 뽑는다.
   캡션이 함께 오면 예전처럼 네트워크를 타지 않는다.
2) 메뉴·요약에 문장 조각과 인용 부호가 섞임 — T6의 메뉴 2건이 캡션 문장 조각이었고
   (`여수에서 인사되는곳 장어구이 2인` / `도 일단 안주값이 식사와 함께 둘이`), T2의
   AI 요약 headline·bullet에 `“ 롯데백화점 바로 뒤 골목에는…`가 잘린 채 노출됐다.
   좁은 필터로 문장 조각만 버리고 짧은 진짜 메뉴 이름은 그대로 둔다.
"""

from __future__ import annotations

from app.services import ai_extractor, ai_summary, extractor, multi_place

# 실서버 T5(`/hojoonnnn/reel/DcnY1z2JULM/`) 캡션 그대로 — 대전 맛집 5곳.
CAPTION_T5 = (
    "대전 맛집 5개 소개합니다. 순서랑 순위는 무관하고 기준은 그냥 제가 좋아하고 자주 가는 곳들입니다.\n\n"
    "1.토미야\n월평동에 있는 우동 맛집\n토리텐 붓카케 : 9,500원\n"
    "차가운 쯔유를 부어 먹는 붓카케우동을 추천드려요. 바로 옆에 앤크라는 카페가 있는데 쁘띠갸또 맛있어요. "
    "주말에는 통계인재개발원 주차장 이용 가능합니다.\n\n"
    "2.피제리아다알리\n지족동에 있는 화덕피자 맛집\n마르게리따 : 23,000원\n"
    "매장 앞에 2대정도 주차 가능해요. 양이 적은편이니 넉넉히 주문하세요.\n\n"
    "3.돈태일\n대전 야구장 근처에 있는 일본식 돈카츠 맛집\n제주 난축맛돈 등심 : 18,000원\n"
    "매장 앞에 3대정도 주차 가능. 야구장에서 걸어서 10분이에요. 서울에서도 보기 어려운 다양하고 귀한 원육들이 있음. "
    "돈카츠 마니아들 꼭 방문해보시길.\n\n"
    "4.숯골원냉면\n신성동에 있는 대전 대표 평냉 맛집.\n물냉면 : 11,000원\n"
    "서울의 유명 평냉집에서 먹어보고 식겁하셨던 분들 여기 가보세요. 동치미를 섞어 새콤한 맛이고 난해하지 않음\n\n"
    "5.버거베이트\n도안동에 본점이 있고 시청역 근처에도 지점이 있는 수제버거 맛집.\n더블치즈버거 : 11,900원\n"
    "패티 2장짜리 더블을 먹어도 뻑뻑하지 않은 육즙 가득한 패티가 맛있어요.\n"
    "지하철 시청역 바로 옆이고, 대전 시청 주차장 1시간 무료입니다.\n\n"
    "#대전맛집 #대전현지인맛집 #대전맛집추천"
)
T5_URL = "https://www.instagram.com/hojoonnnn/reel/DcnY1z2JULM/?igsh=MWo3Zm95a2gxanpqMA=="
T5_NAMES = ["토미야", "피제리아다알리", "돈태일", "숯골원냉면", "버거베이트"]

LOGIN_WALL = "Instagram을 다시 방문해주셔서 감사합니다. 로그인하여 친구, 가족 및 전 세계 관심 계정에서 캡처하고 공유하는 내용을 확인해보세요."

# 실서버 T2(`/daejeon_matjini/reel/Db7kzUSt153/`) 캡션 첫 부분 — 인용 부호와 잘린 문장.
T2_TEXT = (
    "이게 국밥이라고?“ 롯데백화점 바로 뒤 골목에는 얼핏보면 리조또 아니야? 싶은 말도 안되는 국밥이 있는데, "
    "자칫 느끼할수 있는 크림을 깊은 사골 육수가 싹 잡아줘서 케미가 미쳤더라고요. "
    "여기에 100번을 넘게 뒤집어 구워낸 곱창구이는 불향 가득 쫄깃 고소해서 1인 1접시도 쌉가능! "
    "식감 미친 막창 안을 꽉꽉 채운 암뽕순대에 시원한 하이볼까지 먹어주면, 요즘같은 더위에 몸보신이 따로 필요 없다니까요\n\n"
    "🚩광주서울곱창 대전롯데점\n✔️대전 서구 도산로369번길 67"
)
# 실서버 T6(`/matnanyong/p/DcK66ELj7nC/`) 캡션 그대로 — 메뉴 자리에 문장 조각 2건.
T6_TEXT = (
    "전라남도 여수 #화양식당\n\n"
    "한때 장범준이 여수밤바다로 먹여살린 여수에서 인사되는곳 장어구이 2인 40,000원에 이 한상이 다 나온다 "
    "장어구이부터 장어탕 손 맛 죽이는 반찬\n"
    "갈치토막도 서비스로 주심 완존@@@ 맛있겠다 야미@@@@@\n\n"
    "지코바 양념스러운 장어 밥 위에 턱 올려서 파김치랑 슥 먹으면 소주 대마이있게 들어간다 약 300병 정도 "
    "일단 안주값이 식사와 함께 둘이 40,000원 끝\n"
    "소주만 계속 마시면된다 장어탕도 단품 시킨 것 마냥 양 많은것도 포인또\n\n"
    "@matnanyong 팔로잉해주시면 전국 맛집정보가 파다닥🔥\n\n#여수맛집 #여수맛집추천 #여수여행 #여수데이트"
)


# --------------------------------------------------------------------------- #
# 1) extract-many URL만 받기
# --------------------------------------------------------------------------- #
def _og_fetcher(caption: str, *, seen: list[str] | None = None):
    def fetcher(url: str):
        if seen is not None:
            seen.append(url)
        return {"ok": True, "status": 200, "meta": {"og:description": caption}, "html": ""}

    return fetcher


def test_extract_many_url_only_fetches_public_caption_and_returns_all_places():
    seen: list[str] = []
    result = multi_place.extract_many(T5_URL, None, 30, fetcher=_og_fetcher(CAPTION_T5, seen=seen))

    assert seen == ["https://www.instagram.com/reel/DcnY1z2JULM/"], "아이디·igsh를 정리한 주소로 한 번만 연다"
    assert result["fetched_source"] == "instagram_og"
    assert result["count"] == 5 and result["total"] == 5 and result["remaining"] == 0
    assert result["reason"] is None
    assert [item["draft"]["name"] for item in result["items"]] == T5_NAMES
    assert result["warnings"] == []
    assert all(item["draft"]["source_url"] == T5_URL for item in result["items"])


def test_extract_many_url_only_reads_caption_through_oembed_when_html_is_login_wall():
    def wall_fetcher(url: str):
        return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": f"<html><body>{LOGIN_WALL}</body></html>"}

    oembed_urls: list[str] = []

    def oembed(url: str):
        oembed_urls.append(url)
        return {"ok": True, "title": CAPTION_T5, "author_name": "hojoonnnn"}

    result = multi_place.extract_many(
        T5_URL, None, 30, fetcher=wall_fetcher, instagram_oembed_fetcher=oembed,
    )

    assert oembed_urls == ["https://www.instagram.com/reel/DcnY1z2JULM/"]
    assert result["fetched_source"] == "instagram_oembed"
    assert [item["draft"]["name"] for item in result["items"]] == T5_NAMES
    assert LOGIN_WALL not in result["items"][0]["draft"].get("source_text", "")


def test_extract_many_url_only_blocked_returns_no_invented_places():
    def wall_fetcher(url: str):
        return {"ok": False, "reason": "login_wall", "status": 200, "meta": {}, "html": ""}

    result = multi_place.extract_many(
        T5_URL, None, 30, fetcher=wall_fetcher, instagram_oembed_fetcher=lambda url: {"ok": False, "reason": "http", "status": 404},
    )

    assert result["count"] == 0 and result["items"] == [] and result["reason"] == "single"
    assert result["fetched_source"] == "instagram_blocked"
    assert any("캡션" in warning for warning in result["warnings"])


def test_extract_many_with_caption_still_does_not_fetch():
    def must_not_fetch(url: str):
        raise AssertionError("캡션이 함께 오면 네트워크를 타지 않는다")

    result = multi_place.extract_many(T5_URL, CAPTION_T5, 30, fetcher=must_not_fetch)

    assert result["count"] == 5
    assert [item["draft"]["name"] for item in result["items"]] == T5_NAMES
    assert result["fetched_source"] is None


def test_extract_many_url_only_single_place_caption_keeps_single_reason():
    caption = "📍연남동 카페 노티드\n우유 생크림 도넛 4,500원\n#연남동맛집"

    def fetcher(url: str):
        return {"ok": True, "status": 200, "meta": {"og:description": caption}, "html": ""}

    result = multi_place.extract_many("https://www.instagram.com/p/Cabc123/", None, 30, fetcher=fetcher)

    assert result["count"] <= 1 and result["reason"] == "single"


def test_extract_many_url_only_endpoint_uses_caption_path(client, login, bearer, monkeypatch):
    headers = bearer(login()["access_token"])
    calls: list[str] = []

    def fake_caption(url, **kwargs):
        calls.append(url)
        return {
            "ok": True, "text": CAPTION_T5, "fetched_source": "instagram_og",
            "source_url": "https://www.instagram.com/reel/DcnY1z2JULM/", "warnings": [],
        }

    monkeypatch.setattr(extractor, "fetch_instagram_caption", fake_caption)
    response = client.post(
        "/api/places/extract-many", headers=headers, json={"url": T5_URL, "limit": 30},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert calls == [T5_URL]
    assert body["count"] == 5 and body["fetched_source"] == "instagram_og"
    assert [item["draft"]["name"] for item in body["items"]] == T5_NAMES


def test_extract_many_rejects_non_http_url(client, login, bearer):
    headers = bearer(login()["access_token"])
    response = client.post(
        "/api/places/extract-many", headers=headers, json={"url": "file:///etc/passwd"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "unsafe_url"


# --------------------------------------------------------------------------- #
# 2) 메뉴 문장 조각·인용 부호 정리
# --------------------------------------------------------------------------- #
def test_t6_sentence_fragment_menus_are_dropped():
    assert extractor._menus_from(T6_TEXT, priced_only=True) == []

    result = extractor.extract_place(text=T6_TEXT, allow_ai=False, allow_network=False)
    draft = result["draft"]
    assert draft["menus"] == []
    assert "여수에서 인사되는곳" not in draft["ai_summary"]["headline"]
    assert "안주값이" not in str(draft["ai_summary"])


def test_legitimate_short_menu_names_are_preserved():
    text = (
        "📍대전 연탄구이\n"
        "장어구이 2인 40,000원\n"
        "우유 생크림 도넛 4,500원\n"
        "제주 난축맛돈 등심 : 18,000원\n"
        "물냉면 11,000원"
    )
    menus = extractor._menus_from(text, priced_only=True)
    assert {menu["name"]: menu["price"] for menu in menus} == {
        "장어구이 2인": 40000,
        "우유 생크림 도넛": 4500,
        "제주 난축맛돈 등심": 18000,
        "물냉면": 11000,
    }
    assert all(not extractor.looks_like_menu_fragment(menu["name"]) for menu in menus)


def test_quoted_menu_names_are_unwrapped_without_losing_the_name():
    menus = extractor._menus_from("메뉴: “흑임자 라떼”, ‘팡도르’, 아메리카노", priced_only=False)
    names = [menu["name"] for menu in menus]
    assert "흑임자 라떼" in names and "팡도르" in names and "아메리카노" in names
    assert all("“" not in name and "”" not in name and "‘" not in name and "’" not in name for name in names)


def test_t2_summary_drops_stray_quote_and_cut_sentence_fragment():
    summary = ai_summary.build_ai_summary(
        T2_TEXT, name="광주서울곱창 대전롯데점", region="서구", category="맛집",
    )
    blob = summary["headline"] + " " + " ".join(bullet["text"] for bullet in summary["bullets"])
    assert "“" not in blob and "”" not in blob
    assert "롯데백화점" not in blob
    assert summary["headline"] == "서구 맛집"
    assert summary["bullets"] == []


def test_summary_keeps_a_complete_quoted_sentence_with_quotes_removed():
    summary = ai_summary.build_ai_summary(
        "“오픈런” 필수인 웨이팅 맛집이에요. 분위기가 아늑한 카페입니다.",
        name="어니언", region="성수동", category="카페",
    )
    texts = " ".join(bullet["text"] for bullet in summary["bullets"])
    assert "오픈런 필수인 웨이팅 맛집이에요" in texts
    assert "“" not in texts and "”" not in texts


def test_ai_clean_menus_drops_quotes_and_sentence_fragments():
    menus = ai_extractor._clean_menus([
        {"name": "“흑임자 라떼”", "price": 6500},
        {"name": "일단 안주값이 식사와 함께 둘이", "price": 40000},
        {"name": "팡도르", "price": "7,000원"},
    ])
    assert [menu["name"] for menu in menus] == ["흑임자 라떼", "팡도르"]
