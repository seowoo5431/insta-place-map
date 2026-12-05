"""Central Save + 피드맵에서 가져온 4가지.

1) AI 핵심 요약(추천 메뉴·분위기·방문 팁)  2) 자유 태그 + 통합 검색
3) 캡처(스크린샷) 최대 10장 일괄 담기     4) 내 위치에서 가까운 순 정렬
"""

from __future__ import annotations

import base64

from app import db
from app.services import ai_summary, capture, extractor
from app.services.tags import normalize_tag, normalize_tags

# 1×1 투명 PNG — 실제 이미지 시그니처를 갖춘 가장 작은 픽스처.
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)

CAPTION = """
📍성수동 어니언 성수
서울 성동구 아차산로9길 8
오래된 공장을 고친 카페라 분위기가 좋아요.
시그니처 팡도르 7,000원, 아메리카노 6,000원
주말엔 웨이팅 30분이라 오픈런 추천!
주차는 건물 뒤편에 3대만 가능해요.
"""


# --------------------------------------------------------------------------- #
# 1) AI 핵심 요약
# --------------------------------------------------------------------------- #
def test_ai_summary_picks_menu_mood_and_visit_tip():
    summary = ai_summary.build_ai_summary(
        CAPTION,
        name="어니언 성수",
        region="성수동",
        category="카페",
        menus=[{"name": "팡도르", "price": 7000}],
    )
    keys = [bullet["key"] for bullet in summary["bullets"]]
    assert keys[0] == "menu"
    assert "팡도르" in summary["bullets"][0]["text"]
    assert "mood" in keys
    assert "tip" in keys
    tip = next(bullet for bullet in summary["bullets"] if bullet["key"] == "tip")
    assert "웨이팅" in tip["text"] or "주차" in tip["text"]
    assert summary["headline"]
    assert len(summary["headline"]) <= ai_summary.HEADLINE_MAX
    assert summary["signals"]["tip_kind"] in {"웨이팅", "주차"}


def test_ai_summary_is_deterministic_and_works_without_text():
    first = ai_summary.build_ai_summary(CAPTION, name="어니언", region="성수동", category="카페")
    second = ai_summary.build_ai_summary(CAPTION, name="어니언", region="성수동", category="카페")
    assert first == second

    empty = ai_summary.build_ai_summary("", name="이름만 있는 곳")
    assert empty["bullets"] == []
    assert "이름만 있는 곳" in empty["headline"]


def test_summary_to_note_fits_memo_limit():
    summary = ai_summary.build_ai_summary(CAPTION, name="어니언", region="성수동", category="카페")
    note = ai_summary.summary_to_note(summary)
    assert note.startswith(summary["headline"])
    assert len(note) <= 200


def test_extract_returns_ai_summary_and_saves_it(client):
    result = client.post("/api/places/extract", json={"text": CAPTION})
    assert result.status_code == 200, result.text
    draft = result.json()["draft"]
    assert draft["ai_summary"]["headline"]
    assert any(bullet["key"] == "tip" for bullet in draft["ai_summary"]["bullets"])

    saved = client.post("/api/places/extract", json={"text": CAPTION, "save": True})
    assert saved.status_code == 200, saved.text
    place = saved.json()["saved"]
    assert place["ai_summary"]["headline"] == draft["ai_summary"]["headline"]

    fetched = client.get(f"/api/places/{place['id']}").json()
    assert fetched["ai_summary"]["bullets"][0]["label"] == "추천 메뉴"


def test_place_patch_can_replace_ai_summary(client):
    place = client.post("/api/places", json={"name": "요약 바꿀 카페"}).json()
    assert place["ai_summary"] is None
    patched = client.patch(
        f"/api/places/{place['id']}",
        json={"ai_summary": {"headline": "직접 고친 요약", "bullets": [{"key": "tip", "label": "방문 팁", "text": "오픈런"}]}},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["ai_summary"]["headline"] == "직접 고친 요약"


# --------------------------------------------------------------------------- #
# 2) 자유 태그 + 통합 검색
# --------------------------------------------------------------------------- #
def test_free_tags_keep_unknown_words_and_drop_long_ones():
    assert normalize_tags(["#데이트", "웨이팅주의", "브런치", "데이트"]) == ["데이트", "웨이팅주의", "브런치"]
    assert normalize_tag("이 태그는 열두 자를 넘습니다") is None
    assert len(normalize_tags([f"태그{i}" for i in range(12)])) == 8


def test_unified_search_covers_name_memo_ai_summary_tag_and_url(client):
    client.post(
        "/api/places",
        json={
            "name": "검색 카페",
            "region": "성수동",
            "note": "창가 자리가 좋아요",
            "tags": ["웨이팅주의"],
            "source_url": "https://blog.example.com/onion",
            "ai_summary": {"headline": "성수동 카페 · 팡도르", "bullets": []},
        },
    )

    def names(q: str) -> list[str]:
        return [item["name"] for item in client.get("/api/places", params={"q": q}).json()["items"]]

    assert "검색 카페" in names("검색")
    assert "검색 카페" in names("창가")  # 한줄 메모
    assert "검색 카페" in names("팡도르")  # AI 요약
    assert "검색 카페" in names("웨이팅주의")  # 태그
    assert "검색 카페" in names("blog.example.com")  # 원본 링크


def test_tag_filter_matches_free_tag(client):
    client.post("/api/places", json={"name": "태그 카페", "tags": ["브런치모임"]})
    client.post("/api/places", json={"name": "다른 카페", "tags": ["데이트"]})
    items = client.get("/api/places", params={"tag": "브런치모임"}).json()["items"]
    assert [item["name"] for item in items] == ["태그 카페"]


# --------------------------------------------------------------------------- #
# 3) 캡처 일괄 담기
# --------------------------------------------------------------------------- #
def _capture(text_hint: str | None = None, **extra) -> dict:
    return {"data_base64": PNG_B64, "mime": "image/png", "text_hint": text_hint, **extra}


def test_capture_without_ocr_returns_editable_candidate(client):
    response = client.post("/api/places/extract-captures", json={"captures": [_capture()]})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ocr_available"] is False
    assert body["provider"] == "offline_rules"
    item = body["items"][0]
    assert item["has_name"] is False
    assert "name" in item["needs_review"]
    assert item["text_source"] == "none"
    assert capture.OCR_UNAVAILABLE_HINT in item["warnings"]


def test_capture_with_text_hint_makes_candidate():
    item = capture.extract_capture(0, base64.b64decode(PNG_B64), text_hint=CAPTION, engine=None)
    assert item["has_name"] is True
    assert item["draft"]["name"] == "어니언 성수"
    assert item["draft"]["ai_summary"]["headline"]
    assert item["text_source"] == "text_hint"


def test_capture_limit_is_ten(client):
    too_many = client.post("/api/places/extract-captures", json={"captures": [_capture()] * 11})
    assert too_many.status_code == 422
    assert client.post("/api/places/extract-captures", json={"captures": []}).status_code == 422


def test_capture_rejects_non_image(client):
    bad = base64.b64encode(b"not an image at all, just text").decode()
    response = client.post(
        "/api/places/extract-captures", json={"captures": [{"data_base64": bad, "mime": "image/png"}]}
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "unsupported_photo"


def test_batch_save_attaches_capture_as_photo(client):
    response = client.post(
        "/api/places/batch",
        json={
            "items": [
                {
                    "place": {"name": "캡처 카페", "region": "성수동", "category": "카페", "tags": ["캡처이유"]},
                    "photo": {"data_base64": PNG_B64, "mime": "image/png"},
                },
                {"place": {"name": "캡처 맛집", "region": "을지로", "category": "맛집"}},
            ]
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["count"] == 2 and body["failed_count"] == 0
    cafe = next(item for item in body["created"] if item["name"] == "캡처 카페")
    assert cafe["photo_count"] == 1
    assert cafe["photos"][0]["caption"] == "캡처로 저장"
    assert cafe["tags"] == ["캡처이유"]
    assert client.get(cafe["photos"][0]["url"]).status_code == 200


def test_batch_save_skips_existing_and_reports_bad_item(client):
    first = client.post(
        "/api/places/batch", json={"items": [{"place": {"name": "중복 카페", "region": "성수동"}}]}
    )
    assert first.status_code == 201
    again = client.post(
        "/api/places/batch",
        json={
            "items": [
                {"place": {"name": "중복 카페", "region": "성수동"}},
                {"place": {"name": "새 카페", "region": "연남동"}},
            ]
        },
    )
    body = again.json()
    assert body["count"] == 1
    assert body["skipped_count"] == 1
    assert body["skipped"][0]["name"] == "중복 카페"

    bad_photo = client.post(
        "/api/places/batch",
        json={
            "items": [
                {
                    "place": {"name": "사진 깨진 카페"},
                    "photo": {
                        "data_base64": base64.b64encode(b"not an image, just some bytes here").decode(),
                        "mime": "image/png",
                    },
                }
            ]
        },
    )
    assert bad_photo.status_code == 201
    assert bad_photo.json()["failed_count"] == 1
    assert bad_photo.json()["failed"][0]["code"] == "unsupported_photo"


def test_batch_limit_is_ten(client):
    items = [{"place": {"name": f"장소 {index}"}} for index in range(11)]
    assert client.post("/api/places/batch", json={"items": items}).status_code == 422


# --------------------------------------------------------------------------- #
# 4) 가까운 순 정렬
# --------------------------------------------------------------------------- #
def _distance(items: list[dict], name: str) -> int | None:
    return next(item["distance_m"] for item in items if item["name"] == name)


def test_near_sort_orders_by_distance_and_labels(client):
    # 샘플(카페·맛집·술집)과 섞이지 않게 '숙소' 카테고리로만 거리 순서를 고정한다.
    nearby = client.post(
        "/api/places", json={"name": "가까운 곳", "category": "숙소", "lat": 37.5445, "lng": 127.0557}
    ).json()
    far = client.post(
        "/api/places", json={"name": "먼 곳", "category": "숙소", "lat": 37.5665, "lng": 126.9780}
    ).json()
    nowhere = client.post("/api/places", json={"name": "좌표 없는 곳", "category": "숙소"}).json()
    assert nowhere["has_coords"] is False

    body = client.get(
        "/api/places",
        params={"sort": "near", "lat": 37.5445, "lng": 127.0557, "category": "숙소"},
    ).json()
    names = [item["name"] for item in body["items"]]
    assert names[0] == nearby["name"]
    assert names.index(far["name"]) < names.index(nowhere["name"])  # 좌표 없는 곳은 맨 뒤
    assert _distance(body["items"], "가까운 곳") == 0
    assert body["items"][0]["distance_label"] == "10m"
    assert body["items"][1]["distance_label"].endswith("km")
    assert body["filters"]["sort"] == "near"


def test_near_sort_requires_location(client):
    response = client.get("/api/places", params={"sort": "near"})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "no_location"


def test_near_sort_respects_filters(client):
    client.post("/api/places", json={"name": "가까운 카페", "category": "카페", "lat": 37.5445, "lng": 127.0557})
    client.post("/api/places", json={"name": "가까운 숙소", "category": "숙소", "lat": 37.5446, "lng": 127.0558})
    body = client.get(
        "/api/places", params={"sort": "near", "lat": 37.5445, "lng": 127.0557, "category": "숙소"}
    ).json()
    assert [item["name"] for item in body["items"]] == ["가까운 숙소"]


def test_db_roundtrip_keeps_ai_summary(client):
    place = client.post(
        "/api/places",
        json={"name": "요약 저장", "ai_summary": {"headline": "한 줄", "bullets": [{"key": "menu", "label": "추천 메뉴", "text": "팡도르"}]}},
    ).json()
    row = db.get_place(place["id"])
    assert row["ai_summary"]["bullets"][0]["text"] == "팡도르"
    assert extractor.TAG_VOCAB  # 추천 태그 사전은 그대로 남아 있다(자유 태그와 별개)


def test_batch_save_skips_same_address_or_nearby_and_keeps_other_branch(client):
    def batch(name, address, lat, lng):
        response = client.post(
            "/api/places/batch",
            json={"items": [{"place": {
                "name": name, "address": address, "lat": lat, "lng": lng,
                "coord_accuracy": "exact", "category": "카페",
            }}]},
        )
        assert response.status_code == 201, response.text
        return response.json()

    first = batch("배치 카페", "서울 성동구 연무장길 1", 37.5445, 127.0557)
    first_id = first["created"][0]["id"]

    # 띄어쓰기만 다른 같은 이름 + 같은 주소, 그리고 표기만 다른 같은 자리(30m 안) 모두 건너뛴다.
    same_address = batch("배치카페", "서울 성동구 연무장길 1", 37.5445, 127.0557)
    assert same_address["count"] == 0 and same_address["skipped_count"] == 1
    assert same_address["skipped"][0]["place_id"] == first_id

    nearby = batch("배치 카페", "서울 성동구 연무장길 1 2층", 37.5446, 127.0558)
    assert nearby["count"] == 0 and nearby["skipped"][0]["place_id"] == first_id

    # 같은 이름이어도 주소와 좌표가 다른 지점은 새로 담는다.
    branch = batch("배치 카페", "서울 성동구 연무장길 100", 37.5545, 127.0657)
    assert branch["count"] == 1 and branch["created"][0]["id"] != first_id
