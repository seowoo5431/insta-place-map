"""수익화(issue #13): 길찾기 딥링크 · 제휴 링크 · 익명 클릭 카운터 · 광고 제거 결제.

- 길찾기: 카카오/네이버 앱 스킴과 웹 폴백 주소, 좌표 없음 → 링크 없음, 이름 인코딩.
- 제휴: 기본 비활성, 설정한 `https` 템플릿만 사용, 카테고리별 파트너, `제휴` 라벨.
- 카운터: 장소·유형별 누적 수만 저장(사용자 식별자 없음), 내 장소만 셀 수 있음.
- 결제: 테스트 모드/스토어 검증 훅, 계정별 `ad_free`, 실패 시 상태가 바뀌지 않음.
"""

from __future__ import annotations

import pytest

from app import db
from app.services import affiliate, billing, map_links

CATCHTABLE_ENV = "PINMAP_CATCHTABLE_PARTNER_URL"
YEOGI_ENV = "PINMAP_YEOGI_PARTNER_URL"


def _create(client, headers, **payload):
    body = {"name": "테스트 장소", "region": "성수동", "category": "카페", "lat": 37.5445, "lng": 127.0557, **payload}
    response = client.post("/api/places", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _auth_headers(login_result):
    return {"Authorization": f"Bearer {login_result['access_token']}"}


# --------------------------------------------------------------------------- #
# 카카오·네이버 길찾기 링크
# --------------------------------------------------------------------------- #
def test_kakao_route_links_have_app_scheme_and_web_fallback():
    links = map_links.kakao_route_links("어니언 성수", 37.5445, 127.0557)
    assert links is not None
    assert links["app"] == "kakaomap://route?ep=37.5445,127.0557&by=car"
    assert links["web"] == f"https://map.kakao.com/link/to/{'%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98'},37.5445,127.0557"
    assert links["provider"] == "kakao"


def test_naver_route_links_use_lng_lat_order_on_web_and_appname_on_app():
    links = map_links.naver_route_links("어니언 성수", 37.5445, 127.0557)
    assert links is not None
    name = "%EC%96%B4%EB%8B%88%EC%96%B8%20%EC%84%B1%EC%88%98"
    assert links["app"] == (
        f"nmap://route/public?dlat=37.5445&dlng=127.0557&dname={name}&appname=com.seowoo.pinmap"
    )
    # 네이버 웹 길찾기는 (경도, 위도) 순서다.
    assert links["web"] == f"https://map.naver.com/p/directions/-/127.0557,37.5445,{name},,/-/transit"


def test_route_links_need_both_coordinates():
    assert map_links.route_links("어니언", None, 127.0557) is None
    assert map_links.kakao_route_links("어니언", 37.5445, None) is None
    assert map_links.naver_route_links("어니언", 999, 127.0557) is None  # 범위 밖


def test_route_links_encode_names_with_special_characters():
    links = map_links.kakao_route_links("A&B, Cafe/1", 37.5, 127.0)
    assert links is not None
    assert "A%26B%2C%20Cafe%2F1" in links["web"]
    assert "," not in links["web"].split("/to/")[1].split(",")[0]


# --------------------------------------------------------------------------- #
# 제휴 링크
# --------------------------------------------------------------------------- #
FOOD_PLACE = {"name": "어니언 성수", "category": "카페", "tags": [], "summary": None}
LODGING_PLACE = {"name": "성수 부티크 호텔", "category": "기타", "tags": [], "summary": "조용한 숙소"}


def test_affiliate_is_disabled_by_default(monkeypatch):
    monkeypatch.delenv("PINMAP_AFFILIATE_ENABLED", raising=False)
    monkeypatch.setenv(CATCHTABLE_ENV, "https://partner.example.com/search?q={query}")
    assert affiliate.place_affiliate(FOOD_PLACE) is None


def test_affiliate_food_links_to_configured_partner(monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, "https://partner.example.com/ct/search?keyword={query}&pid=pinmap")
    item = affiliate.place_affiliate(FOOD_PLACE)
    assert item is not None
    assert item["provider"] == "catchtable"
    assert item["provider_label"] == "캐치테이블"
    assert item["url"] == "https://partner.example.com/ct/search?keyword=%EC%96%B4%EB%8B%88%EC%96%B8+%EC%84%B1%EC%88%98&pid=pinmap"
    assert item["disclosure"] == "제휴"
    assert item["label"].startswith("🍽️")


def test_affiliate_lodging_uses_stay_partner(monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(YEOGI_ENV, "https://stay.example.com/search?keyword={query}")
    item = affiliate.place_affiliate(LODGING_PLACE)
    assert item is not None
    assert item["provider"] == "yeogi"
    assert item["provider_label"] == "여기어때"


def test_affiliate_skips_places_without_partner(monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, "https://partner.example.com/search?q={query}")
    assert affiliate.place_affiliate({"name": "무신사 스토어", "category": "기타", "tags": []}) is None
    # 식당인데 파트너 주소를 설정하지 않았으면 링크를 만들지 않는다(샘플 주소로 대신하지 않는다).
    assert affiliate.place_affiliate(FOOD_PLACE) is not None
    monkeypatch.delenv(CATCHTABLE_ENV)
    assert affiliate.place_affiliate(FOOD_PLACE) is None


@pytest.mark.parametrize(
    "template",
    [
        "http://partner.example.com/search?q={query}",  # https 아님
        "javascript:alert('{query}')",  # 스킴 위험
        "https://partner.example.com/search",  # {query} 없음
        "",
    ],
)
def test_affiliate_only_uses_safe_https_templates(monkeypatch, template):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, template)
    assert affiliate.place_affiliate(FOOD_PLACE) is None


def test_affiliate_status_hides_raw_urls(monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, "https://secret-partner.example.com/{query}")
    status = affiliate.status()
    assert status["enabled"] is True
    assert "secret-partner.example.com" not in str(status)
    catchtable = next(item for item in status["providers"] if item["provider"] == "catchtable")
    assert catchtable["configured"] is True


# --------------------------------------------------------------------------- #
# API: 장소 상세에 길찾기·제휴 정보
# --------------------------------------------------------------------------- #
def test_place_detail_includes_route_links(client, login):
    headers = _auth_headers(login())
    place = _create(client, headers)
    assert place["route_links"]["kakao"]["app"].startswith("kakaomap://route?ep=")
    assert place["route_links"]["naver"]["web"].startswith("https://map.naver.com/p/directions/")
    assert place["affiliate"] is None  # 기본 비활성

    fetched = client.get(f"/api/places/{place['id']}", headers=headers).json()
    assert fetched["route_links"] == place["route_links"]


def test_place_without_coords_has_no_route_links(client, login):
    headers = _auth_headers(login())
    place = _create(client, headers)
    cleared = client.patch(f"/api/places/{place['id']}", json={"lat": None, "lng": None}, headers=headers)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["has_coords"] is False
    assert cleared.json()["route_links"] is None


def test_place_detail_exposes_affiliate_when_enabled(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, "https://partner.example.com/search?q={query}")
    headers = _auth_headers(login())
    place = _create(client, headers, name="어니언 성수", category="카페")
    assert place["affiliate"]["provider"] == "catchtable"
    assert place["affiliate"]["url"].startswith("https://partner.example.com/")


def test_meta_reports_monetization_settings(client, monkeypatch):
    monkeypatch.setenv("PINMAP_AFFILIATE_ENABLED", "true")
    monkeypatch.setenv(CATCHTABLE_ENV, "https://partner.example.com/search?q={query}")
    body = client.get("/api/meta").json()
    assert body["monetization"]["ad_free"]["price_krw"] == 4900
    assert body["monetization"]["ad_free"]["product_id"] == billing.AD_FREE_PRODUCT_ID
    assert body["monetization"]["affiliate"]["enabled"] is True
    assert body["monetization"]["affiliate"]["disclosure"] == "제휴"


# --------------------------------------------------------------------------- #
# 익명 클릭 카운터
# --------------------------------------------------------------------------- #
def test_outbound_counts_clicks_without_identity(client, login):
    headers = _auth_headers(login())
    place = _create(client, headers)

    first = client.post(f"/api/places/{place['id']}/outbound", json={"type": "kakao_route"}, headers=headers)
    assert first.status_code == 200, first.text
    assert first.json() == {"recorded": True, "type": "kakao_route", "count": 1}

    second = client.post(f"/api/places/{place['id']}/outbound", json={"type": "kakao_route"}, headers=headers)
    assert second.json()["count"] == 2
    booking = client.post(f"/api/places/{place['id']}/outbound", json={"type": "affiliate_booking"}, headers=headers)
    assert booking.json()["count"] == 1

    # 저장되는 것은 장소·유형·누적 수뿐이다.
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM outbound_clicks WHERE place_id = ?", (place["id"],)).fetchone()
    assert dict(row).keys() == {"place_id", "event_type", "count", "updated_at"}
    assert "owner" not in str(dict(row))


@pytest.mark.parametrize("event_type", ["kakao_route", "naver_route", "affiliate_booking"])
def test_outbound_accepts_supported_types(client, login, event_type):
    headers = _auth_headers(login())
    place = _create(client, headers)
    response = client.post(f"/api/places/{place['id']}/outbound", json={"type": event_type}, headers=headers)
    assert response.status_code == 200, response.text
    assert db.outbound_count(place["id"], event_type) == 1


def test_outbound_rejects_unknown_type(client, login):
    headers = _auth_headers(login())
    place = _create(client, headers)
    response = client.post(f"/api/places/{place['id']}/outbound", json={"type": "ad_impression"}, headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


def test_outbound_cannot_count_another_users_place(client, login):
    owner_headers = _auth_headers(login())
    place = _create(client, owner_headers)
    other_headers = _auth_headers(login())
    response = client.post(f"/api/places/{place['id']}/outbound", json={"type": "kakao_route"}, headers=other_headers)
    assert response.status_code == 404
    assert db.outbound_count(place["id"], "kakao_route") == 0


def test_outbound_totals_are_aggregate(client, login):
    headers = _auth_headers(login())
    first = _create(client, headers)
    second = _create(client, headers, name="두 번째 카페")
    db.record_outbound(first["id"], "kakao_route")
    db.record_outbound(second["id"], "kakao_route")
    assert db.outbound_totals() == {"kakao_route": 2}


def test_deleting_place_removes_its_counters(client, login):
    headers = _auth_headers(login())
    place = _create(client, headers)
    db.record_outbound(place["id"], "naver_route")
    assert client.delete(f"/api/places/{place['id']}", headers=headers).status_code == 200
    assert db.outbound_count(place["id"], "naver_route") == 0


# --------------------------------------------------------------------------- #
# 광고 제거(1회 결제)
# --------------------------------------------------------------------------- #
def test_me_reports_ad_free_false_by_default(client, login):
    headers = _auth_headers(login())
    body = client.get("/api/auth/me", headers=headers).json()
    assert body["user"]["ad_free"] is False


def test_verify_ad_free_in_test_mode_sets_account_flag(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    session = login()
    headers = _auth_headers(session)
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "test", "receipt": "dev-receipt-1"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ad_free"] is True
    assert body["verified"] is True
    assert body["mode"] == "test"
    assert body["user"]["ad_free"] is True
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is True

    # 같은 영수증을 다시 보내도 결과가 같다(멱등).
    again = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "test", "receipt": "dev-receipt-1"},
        headers=headers,
    )
    assert again.status_code == 200
    assert again.json()["ad_free"] is True


def test_ad_free_applies_only_to_the_buyer(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "true")
    buyer = login()
    other = login()
    client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "test", "receipt": "r1"},
        headers=_auth_headers(buyer),
    )
    assert client.get("/api/auth/me", headers=_auth_headers(other)).json()["user"]["ad_free"] is False


def test_verify_ad_free_requires_login(client):
    response = client.post("/api/billing/ad-free/verify", json={"provider": "test", "receipt": "r1"})
    assert response.status_code == 401


def test_verify_ad_free_requires_receipt(client, login):
    headers = _auth_headers(login())
    response = client.post(
        "/api/billing/ad-free/verify", json={"provider": "test", "receipt": "   "}, headers=headers
    )
    assert response.status_code == 422
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is False


def test_verify_ad_free_rejects_test_mode_when_disabled(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "test", "receipt": "dev-receipt-1"},
        headers=_auth_headers(login()),
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "test_mode_disabled"


def test_verify_ad_free_without_store_verifier_returns_503(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    headers = _auth_headers(login())
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "store-receipt"},
        headers=headers,
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "receipt_verifier_unavailable"
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is False


def test_store_verifier_hook_marks_ad_free(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    seen: list[tuple[str, str | None]] = []
    session = login()
    headers = _auth_headers(session)
    account_id = client.get("/api/billing/app-account-token", headers=headers).json()["app_account_token"]

    def verifier(receipt: str, product_id: str | None) -> dict:
        seen.append((receipt, product_id))
        # Play 는 결제를 시작할 때 넣은 obfuscatedAccountId 를 이 이름으로 돌려준다.
        return {
            "verified": True,
            "product_id": billing.AD_FREE_PRODUCT_ID,
            "transaction_id": "tx_1",
            "external_account_id": account_id,
        }

    billing.set_receipt_verifier("google", verifier)
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "google", "receipt": "play-receipt", "product_id": billing.AD_FREE_PRODUCT_ID},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["mode"] == "store"
    assert response.json()["provider"] == "google"
    assert seen == [("play-receipt", billing.AD_FREE_PRODUCT_ID)]
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is True


def test_google_purchase_without_account_id_needs_restore(client, login, monkeypatch):
    """계정 식별값이 없는 Play 결제는 '구매 복원'(restore=true)에서만 적용된다(7차)."""
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    billing.set_receipt_verifier(
        "google",
        lambda receipt, product_id: {"verified": True, "product_id": billing.AD_FREE_PRODUCT_ID, "transaction_id": "tx_old"},
    )
    headers = _auth_headers(login())
    body = {"provider": "google", "receipt": "legacy-receipt", "product_id": billing.AD_FREE_PRODUCT_ID}

    automatic = client.post("/api/billing/ad-free/verify", json=body, headers=headers)
    assert automatic.status_code == 409
    assert automatic.json()["error"]["code"] == "account_id_missing"
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is False

    restored = client.post("/api/billing/ad-free/verify", json={**body, "restore": True}, headers=headers)
    assert restored.status_code == 200, restored.text
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is True


def test_store_verifier_rejection_keeps_account_unchanged(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    billing.set_receipt_verifier("apple", lambda receipt, product_id: {"verified": False})
    headers = _auth_headers(login())
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "forged"},
        headers=headers,
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_receipt"
    assert client.get("/api/auth/me", headers=headers).json()["user"]["ad_free"] is False


def test_store_verifier_wrong_product_is_rejected(client, login, monkeypatch):
    monkeypatch.setenv("PINMAP_BILLING_TEST_MODE", "false")
    billing.set_receipt_verifier(
        "apple",
        lambda receipt, product_id: {"verified": True, "product_id": "com.seowoo.pinmap.other"},
    )
    response = client.post(
        "/api/billing/ad-free/verify",
        json={"provider": "apple", "receipt": "r"},
        headers=_auth_headers(login()),
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "wrong_product"


def test_ad_free_column_survives_existing_sqlite_file(tmp_path, monkeypatch):
    """이전 버전 DB 파일(ad_free 없음)을 열어도 마이그레이션으로 컬럼이 채워진다."""
    import sqlite3

    path = tmp_path / "old.db"
    conn = sqlite3.connect(str(path))
    conn.executescript(
        """
        CREATE TABLE users (
            id TEXT PRIMARY KEY, provider TEXT NOT NULL, provider_sub TEXT NOT NULL,
            email TEXT, display_name TEXT, created_at TEXT NOT NULL
        );
        INSERT INTO users (id, provider, provider_sub, created_at) VALUES ('us_old', 'apple', 'sub', '2026-01-01');
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setenv("INSTA_PLACE_DB", str(path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.init_db(seed=False)

    user = db.get_user("us_old")
    assert user is not None
    assert user["ad_free"] is False
    assert db.set_ad_free("us_old", True)["ad_free"] is True
