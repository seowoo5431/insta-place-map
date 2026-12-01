"""화면 계약: 풀스크린 지도 셸·화이트 팔레트·온보딩 노출 범위(웹).

클라이언트 JS는 브라우저에서 도는데, 테스트는 서버가 내려주는 정적 파일의 계약을 확인한다.
- 지도 화면이 앱 셸의 본문이고 헤더·배너·기분 영역이 없다.
- 디자인 토큰(화이트/쿨그레이/코랄/피넛)이 CSS 변수에 있다.
- 온보딩은 메인 홈(/)에만 있고 `/m/{slug}` 공유 랜딩에는 없다.
- 목록의 로딩·오류·빈 상태와 패널 뒤로 가기가 마크업에 있다.
"""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "app" / "static"


def _index(client) -> str:
    response = client.get("/")
    assert response.status_code == 200
    return response.text


def _app_js() -> str:
    return (STATIC / "app.js").read_text(encoding="utf-8")


def _app_css() -> str:
    return (STATIC / "app.css").read_text(encoding="utf-8")


def test_home_is_fullscreen_map_shell(client):
    html = _index(client)
    # 지도가 본문이고, 헤더·공유 배너·기분 영역은 없다.
    assert 'class="map-canvas"' in html
    assert 'id="mapSearchInput"' in html
    assert 'id="miniSheet"' in html
    assert 'id="filterChips"' in html
    assert 'id="btnHelp"' in html
    assert "app-header" not in html
    assert "mood-section" not in html
    assert "share-cta" not in html
    # 하단 탭은 지도·저장·핫플·심기.
    assert html.count('class="tab ') == 1  # 활성 탭 하나 + 나머지는 class="tab"
    for view in ("map", "list", "ranking", "add"):
        assert f'data-view="{view}"' in html
    assert html.count('data-back-map') == 3


def test_home_copy_is_trimmed(client):
    html = _index(client)
    js = _app_js()
    for copy in (
        "링크로 찾은 곳을 콕",
        "담아 둔 곳에서 골라 드려요",
        "링크 한 줄이면 친구가 통째로 담아요",
        "요즘 다들 담는 핫플",
    ):
        assert copy not in html
        assert copy not in js


def test_design_tokens_are_white_coral_peanut(client):
    css = _app_css()
    for token, value in (
        ("--bg", "#FFFFFF"),
        ("--surface-2", "#F5F6F8"),
        ("--coral", "#FF6B57"),
        ("--accent", "#E08E45"),
        ("--ink", "#111827"),
        ("--ink-2", "#4B5563"),
        ("--line", "#EAECEF"),
    ):
        assert f"{token}: {value};" in css
    # 칩·플로팅 버튼은 최소 44px 터치 영역을 지킨다.
    chip_rule = css.split("\n.chip {", 1)[1].split("}", 1)[0]
    assert "min-height: 44px" in chip_rule
    fab_rule = css.split(".fab {", 1)[1].split("}", 1)[0]
    assert "width: 44px" in fab_rule and "height: 44px" in fab_rule


def test_list_has_loading_error_and_empty_states(client):
    html = _index(client)
    assert 'id="listSkeleton"' in html
    assert 'id="listError"' in html
    assert 'id="listRetry"' in html
    assert 'id="listEmpty"' in html
    # 핫플 빈 상태에서도 바로 심기로 갈 수 있다.
    rank_empty = html.split('id="rankingEmpty"', 1)[1].split("</div>\n      </section>", 1)[0]
    assert "data-goto-add" in rank_empty


def test_onboarding_is_home_only_and_skips_automation(client):
    html = _index(client)
    js = _app_js()
    assert 'id="onboarding"' in html
    assert 'id="onboardingSkip"' in html
    assert 'id="onboardingNext"' in html
    assert html.count('class="onboarding-step"') == 3
    # 같은 저장 키를 웹·앱이 함께 쓴다.
    assert "ttangkong.onboarding.v1" in js
    # 메인 홈(/)에서만, 공유 딥링크·자동화 브라우저에서는 뜨지 않는다.
    assert "window.location.pathname" in js
    assert "navigator.webdriver" in js
    assert "params.get('url')" in js


def test_share_landing_has_no_onboarding(client, login, bearer):
    headers = bearer(login("apple", "ui-share")["access_token"])
    client.post(
        "/api/places",
        headers=headers,
        json={"name": "어니언 성수", "region": "성수동", "category": "카페"},
    )
    slug = client.post("/api/collections", headers=headers, json={"title": "성수동 카페"}).json()["slug"]
    page = client.get(f"/m/{slug}")
    assert page.status_code == 200
    html = page.text
    assert "onboarding" not in html
    assert "ttangkong.onboarding" not in html
    # 공유 랜딩은 앱 셸 스크립트를 싣지 않는다(온보딩이 끼어들 경로 자체가 없다).
    assert "/static/app.js" not in html
    assert "핀치에 통째로 내 지도에 담기" in html
    # 랜딩도 같은 화이트 베이스를 쓴다.
    assert '<meta name="theme-color" content="#FFFFFF" />' in html
