"""정책·지원 페이지 테스트 (issue #4).

App Store·Google Play 심사에 넣는 공개 URL(`/privacy`·`/terms`·`/support`)이
로그인 없이 열리고, 심사에서 보는 핵심 문구가 실제 코드 동작과 같은 내용으로 들어 있는지 고정한다.
"""

from __future__ import annotations

from app import legal
from app.services import billing

LEGAL_PAGES = ["/privacy", "/terms", "/support"]


def test_legal_pages_open_without_login(client):
    """세 페이지 모두 토큰 없이 200 + HTML 로 열린다(심사 봇·브라우저가 그대로 읽는다)."""
    for path in LEGAL_PAGES:
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.headers["content-type"].startswith("text/html"), path
        assert "public" in response.headers.get("cache-control", ""), path
        assert '<html lang="ko">' in response.text, path


def test_legal_pages_have_titles_and_cross_links(client):
    """각 페이지는 자기 제목을 갖고, 다른 정책 페이지로 이동할 수 있다."""
    expected_titles = {
        "/privacy": "개인정보 처리방침",
        "/terms": "서비스 이용약관",
        "/support": "고객 지원",
    }
    for path, title in expected_titles.items():
        body = client.get(path).text
        assert f"<title>{title} · 땅콩</title>" in body, path
        for other in LEGAL_PAGES:
            if other == path:
                continue
            assert f'href="http://testserver{other}"' in body, (path, other)


def test_privacy_policy_has_required_app_store_content(client):
    """개인정보 처리방침: 수집 항목·위치 처리·계정 삭제·문의처가 실제 동작과 같은 문구로 있다."""
    body = client.get("/privacy").text
    assert "개인정보 처리방침" in body
    # 계정: Apple/Google 로그인 식별자·이메일, 비밀번호는 받지 않는다.
    assert "Apple" in body and "Google" in body
    assert "계정 식별자" in body
    assert "이메일" in body
    assert "비밀번호를 받지 않습니다" in body
    # 저장 항목: 장소·메모
    assert "메모" in body
    assert "저장한 장소" in body
    # 위치: 주변 조회 계산에만 쓰고 서버에 저장하지 않는다(좌표 로그도 마스킹).
    assert "땅콩 서버에 저장하지 않습니다" in body
    assert "계산에만" in body
    assert "마스킹" in body
    # 계정·데이터 즉시 삭제 경로
    assert "DELETE /api/auth/me" in body
    assert "공유 링크" in body and "함께 삭제" in body
    # 사진(앨범)은 실제로 서버에 저장된다 — '수집하지 않는다'라고 쓰지 않는다.
    assert "앨범(사진첩)" in body and "장소 사진으로 서버에 저장" in body
    assert "사진·카메라" not in body  # 2026-12-14: 옛 모순 문구 제거
    # 사진은 공유 링크·공유 폴더·파티에도 보이고, 방문 사진은 나만 본다(2026-12-19).
    assert "일반 사진은 그 장소를 공유 링크·공유 폴더·파티로 보여 줄 때도 함께 보이고" in body
    assert "방문 사진은 나만 봅니다" in body
    assert "사진 설명(캡션)은 공유 화면에 나가지 않습니다" in body
    # 사진 파일의 촬영 정보(EXIF)가 서버에 그대로 저장될 수 있음을 숨기지 않는다.
    assert "촬영 정보(EXIF)를 따로 읽지 않지만" in body
    assert "서버에 그대로 저장될 수 있으며" in body
    # 광고는 AdMob 으로 게재하고, 맞춤 광고 추적은 하지 않는다.
    assert "광고 식별자" in body
    assert "맞춤 광고를 위한 추적" in body
    # 위치는 앱을 쓰는 동안('사용 중')에만 — 옛 '근처 알림/항상 허용'은 없다.
    assert "'사용 중'" in body
    assert "근처 알림" not in body
    assert "지오펜스" not in body
    # 문의처
    assert legal.CONTACT_EMAIL in body
    # 시행일
    assert legal.EFFECTIVE_DATE in body


def test_privacy_policy_lists_external_services(client):
    """외부로 나가는 요청(지오코딩·길찾기·분석·진단·결제)을 숨기지 않고 표로 알린다."""
    body = client.get("/privacy").text
    for service in [
        "카카오", "네이버", "Nominatim", "AdMob", "App Store", "OpenAI",
        "PostHog", "한국관광공사", "Google Places", "Expo", "Sentry",
        "Render", "Supabase", "Apple",
    ]:
        assert service in body, service
    # 계정 내부 id는 PostHog 집계·분석에만 쓰고, 이메일·이름은 어디에도 넘기지 않는다.
    assert "이메일과 이름은 어느 경우에도 외부 서비스로 넘기지 않습니다" in body
    assert "계정 내부 id는 서버의 AI 사용량 집계와 앱 이용 흐름 분석" in body
    assert "계정 정보(식별자·이메일)는 어느 경우에도 넘기지 않습니다" not in body
    # PostHog·Sentry 는 설정한 배포·빌드에서만 동작한다.
    assert "POSTHOG_PROJECT_API_KEY" in body and "EXPO_PUBLIC_POSTHOG_KEY" in body
    assert "EXPO_PUBLIC_SENTRY_DSN" in body
    # 모바일 PostHog 는 로그인하면 계정 내부 id, 아니면 앱을 켤 때마다 만든 임의 식별자를 쓴다.
    assert "로그인·게스트 계정의 내부 id 또는 앱을 켤 때마다 만든 임의 식별자" in body
    # Sentry 는 계정 id 를 보내지 않고, 오류 메시지에 내용 일부가 들어갈 수 있음을 밝힌다.
    assert "계정 id는 보내지 않으며" in body
    assert "오류 메시지에는 처리 중이던 내용 일부가 들어갈 수 있음" in body
    # 네이버 플레이스는 기본 켜짐임을 숨기지 않는다.
    assert "기본 켜짐, 배포에서 끌 수 있음" in body


def test_privacy_policy_covers_cross_border_transfer_and_update_date(client):
    """국외 이전 고지: 받는 곳·국가·시점·항목·목적·보유 기간과 2026-12-23 수정일."""
    body = client.get("/privacy").text
    assert legal.LAST_UPDATED == "2026-12-23" and legal.EFFECTIVE_DATE == "2026-12-23"
    assert "시행일 2026-12-23 · 최종 수정 2026-12-23" in body
    assert 'id="overseas"' in body and "4.1 국외로 이전되는 정보" in body
    for header in ("받는 곳", "국가", "이전 시점·방법", "이전 항목", "이용 목적", "보유 기간"):
        assert f"<th>{header}</th>" in body, header
    for row in ("<td>PostHog, Inc.</td><td>미국</td>", "<td>Functional Software, Inc.(Sentry)</td><td>미국</td>",
                "<td>Render, Inc.</td><td>싱가포르</td>", "<td>Supabase, Inc.</td><td>호주</td>"):
        assert row in body, row
    # 이미 외부로 보낸 기록은 계정 삭제로 바로 지워지지 않을 수 있음을 밝힌다.
    assert "계정 삭제와 함께 바로 지워지지 않고" in body
    # 약관·지원 페이지도 같은 수정일을 보여 준다.
    assert "최종 수정 2026-12-23" in client.get("/terms").text
    assert "최종 수정 2026-12-23" in client.get("/support").text


def test_privacy_policy_covers_route_directions_coordinate_notice(client):
    """동선 실제 길찾기 고지(R1): 자동 조회 시점·전송처와 값 구분·10분 캐시 재사용·제3자 표 행."""
    body = client.get("/privacy").text
    # 자동 조회 시점: 두 곳 이상을 담거나 순서·이동 수단을 바꿀 때
    assert "동선에 장소를 두 곳 이상 담거나 순서·이동 수단을 바꾸면" in body
    assert "경로를 자동으로 조회" in body
    # 앱 → 땅콩 서버: 장소 이름·좌표 / 서버 → 길찾기 제공사: 구간별 출발지·도착지 좌표만
    assert "동선에 담긴 장소의 이름·좌표" in body
    assert "구간별 출발지·도착지 좌표만" in body
    assert "도보·대중교통은 카카오, 자동차는 카카오모빌리티" in body
    assert "장소 이름은 보내지 않습니다" in body
    # 같은 구간 재조회: 서버 메모리에 둔 경로를 10분간 재사용할 수 있음(정확한 삭제 시각 아님)
    assert "서버 메모리에 둔 경로를 10분간 재사용할 수 있습니다" in body
    assert "10분은 재사용 기준이며 정확한 삭제 시각을 뜻하지 않습니다" in body
    # 캐시 경로에 양 끝점이 남으므로 동선 고지에서 '저장하지 않는다' 표현은 쓰지 않는다.
    route_notice = body[body.index("동선의 실제 길찾기") :]
    route_notice = route_notice[: route_notice.index("</li>")]
    assert "저장하지 않" not in route_notice
    # 제3자 제공 표 행
    assert (
        "<tr><td>동선 실제 길찾기(도보·대중교통·자동차)를 불러올 때</td>"
        "<td>카카오(길찾기 API), 카카오모빌리티(자동차 길찾기)</td>"
        "<td>동선에 담긴 장소의 좌표(구간별 출발지·도착지 좌표만 전달)</td></tr>"
    ) in body


def test_terms_page_covers_free_tier_and_ad_free_purchase(client):
    """이용약관: 무료 기본 제공, 광고 제거 1회 결제 금액(코드와 같은 값), 제휴 링크 고지."""
    body = client.get("/terms").text
    assert "기본 기능은 무료" in body
    assert billing.AD_FREE_PRICE_LABEL in body  # 가격 표기가 코드와 갈라지지 않는다
    assert "한 번 결제" in body or "1회 결제" in body
    assert "App Store" in body and "Google Play" in body  # 결제·환불은 스토어 정책
    assert "제휴" in body and "광고" in body
    assert legal.CONTACT_EMAIL in body


def test_support_page_has_how_to_faq_and_account_deletion(client):
    """Support URL: 이용 방법·자주 묻는 질문·계정 삭제·문의처(App Store 1.5)."""
    body = client.get("/support").text
    assert "이렇게 써요" in body
    assert "자주 묻는 질문" in body
    # 실제 기능(지도·폴더·공동 폴더·맛집 동선·파티·사진)만 쓴다 — 뺀 기능은 쓰지 않는다.
    assert "동선과 파티" in body
    assert "앨범" in body
    assert "기분으로 고르기" not in body
    assert "근처 알림이 오지 않아요" not in body
    assert "위치 권한을 '사용 중'만 허용해도 되나요" in body
    # 사진·메뉴 출처는 네이버 플레이스다(2026-12-13 — 헤이유미 폴백 제거).
    assert 'href="https://m.place.naver.com/">네이버 플레이스</a>' in body
    assert "계정 삭제" in body and "DELETE /api/auth/me" in body
    assert f'href="mailto:{legal.CONTACT_EMAIL}"' in body
    assert 'href="http://testserver/privacy"' in body


def test_legal_pages_are_not_part_of_the_api_schema(client):
    """정책 페이지는 API 문서에 섞이지 않는다(모바일 클라이언트 계약은 /api/* 뿐)."""
    schema = client.get("/openapi.json").json()
    assert not {"/privacy", "/terms", "/support"} & set(schema["paths"])


def test_legal_pages_open_even_when_auth_is_required(tmp_path, monkeypatch):
    """운영 설정(PINMAP_AUTH_REQUIRED=true)에서도 심사용 URL은 로그인 없이 열린다.

    같은 설정에서 `/api/*` 는 401 이므로, 스토어 심사자가 계정 없이도 정책 페이지를 볼 수 있다.
    """
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "auth-required.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("PINMAP_AUTH_REQUIRED", "true")
    monkeypatch.setenv("PINMAP_AUTH_SECRET", "prod-like-secret")

    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as client:
        for path in LEGAL_PAGES:
            assert client.get(path).status_code == 200, path
        assert client.get("/api/places").status_code == 401  # 앱은 토큰이 필요하다


def test_page_urls_build_absolute_https_links():
    """배포 도메인 기준 절대 주소를 만든다(App Store Connect에는 HTTPS URL을 넣는다)."""
    urls = legal.page_urls("https://pinmap.onrender.com/")
    assert urls == {
        "home": "https://pinmap.onrender.com/",
        "privacy": "https://pinmap.onrender.com/privacy",
        "terms": "https://pinmap.onrender.com/terms",
        "support": "https://pinmap.onrender.com/support",
    }


def test_rendered_pages_escape_values():
    """도메인 같은 바깥 값이 HTML로 그대로 주입되지 않는다."""
    body = legal.render_support_page('https://example.com/"><script>alert(1)</script>')
    assert "<script>alert(1)</script>" not in body
    assert "&lt;script&gt;" in body


def test_web_app_shell_shows_peanut_icon_and_name(client):
    """홈 화면 웹 앱: 아이폰 '홈 화면에 추가'에서 땅콩 아이콘·이름으로 뜨는 메타가 있다."""
    body = client.get("/").text
    assert "<title>땅콩 – 링크로 맛집·카페 저장하는 내 지도</title>" in body
    assert 'rel="icon" href="/static/icon.png"' in body
    assert 'rel="apple-touch-icon" href="/static/apple-touch-icon.png"' in body
    assert 'name="apple-mobile-web-app-title" content="땅콩"' in body
    assert 'rel="manifest" href="/static/manifest.webmanifest"' in body
    # 아이콘·매니페스트 파일이 실제로 내려간다(깨진 경로면 홈 화면 아이콘이 비어 보인다).
    for path in ("/static/icon.png", "/static/apple-touch-icon.png", "/static/manifest.webmanifest"):
        assert client.get(path).status_code == 200, path


def test_share_page_has_peanut_cta(client, login, bearer):
    """공유 랜닝: 받은 사람이 바로 누를 수 있는 '비트에 담기' CTA 와 앱 안내가 있다."""
    headers = bearer(login("apple", "rebrand-cta")["access_token"])
    client.post(
        "/api/places",
        headers=headers,
        json={"name": "어니언 성수", "region": "성수동", "category": "카페"},
    )
    slug = client.post("/api/collections", headers=headers, json={"title": "성수동 카페"}).json()["slug"]
    body = client.get(f"/m/{slug}").text
    assert "땅콩에 통째로 내 지도에 담기" in body
    assert "앱을 설치하지 않아도 웹에서 바로 담겨요" in body
    assert '<meta name="apple-mobile-web-app-title" content="땅콩" />' in body
