"""공유·초대 웹의 관심 클릭과 ref 계측 (D-1·D-7, 2026-12-18).

- D-7: `/m`·`/p`·`/party`·`/f` 상단에 `땅콩 · 저장한 곳을 같이 가는 계획으로`가 고정된다.
- D-1: 출시 전에는 이메일을 받지 않고 '출시 알림 신청(관심 클릭)'만 세고, 스토어 주소가
  생기면 같은 버튼이 설치 링크가 된다. ref id는 링크·딥링크에 실려 다닌다.
"""

from __future__ import annotations

from app import db
from app.services import share_interest


def _create(client, headers, **payload):
    response = client.post("/api/places", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _collection(client, headers, **payload):
    place = _create(client, headers, name="도쿄 츠키지 스시", region="도쿄")
    response = client.post(
        "/api/collections",
        json={"title": "도쿄 3일", "place_ids": [place["id"]], **payload},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# D-7: 상단 고정 줄
# --------------------------------------------------------------------------- #
def test_value_line_is_fixed_on_share_and_invite_pages(client, login, bearer):
    headers = bearer(login("apple", "value-line")["access_token"])
    place = _create(client, headers, name="어니언 성수", region="성수동")
    place_share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    collection = _collection(client, headers)

    escape = share_interest.SITE_VALUE_LINE.split(" · ")[1]  # HTML에서 강조 태그 사이에 끼는 부분
    for path in (f"/m/{collection['slug']}", f"/p/{place_share['slug']}"):
        body = client.get(path).text
        assert "저장한 곳을 같이 가는 계획으로" in body, path
        assert "땅콩" in body
        assert escape in share_interest.SITE_VALUE_LINE


# --------------------------------------------------------------------------- #
# D-1: 관심 클릭 카운터
# --------------------------------------------------------------------------- #
def test_interest_click_counts_without_collecting_email(client, login, bearer):
    headers = bearer(login("apple", "interest")["access_token"])
    collection = _collection(client, headers)
    slug = collection["slug"]

    page = client.get(f"/m/{slug}")
    assert "출시 알림 신청" in page.text
    # 이메일을 받는 입력칸은 없다(개인정보 처리방침에 수집 항목을 늘리지 않는다).
    assert 'type="email"' not in page.text and "이메일 주소" not in page.text

    first = client.post("/api/share/interest", json={"kind": "interest", "target": f"m:{slug}", "ref": f"m-{slug}"})
    assert first.status_code == 200, first.text
    assert first.json() == {
        "recorded": True,
        "kind": "interest",
        "target": f"m:{slug}",
        "ref": f"m-{slug}",
        "count": 1,
    }
    second = client.post("/api/share/interest", json={"kind": "interest", "target": f"m:{slug}", "ref": f"m-{slug}"})
    assert second.json()["count"] == 2

    saved = db.share_interest_totals(1)
    assert saved["totals"] == {"interest": 2}

    summary = client.get("/api/share/interest/summary?days=1")
    assert summary.status_code == 200, summary.text
    assert summary.json()["summary"]["totals"] == {"interest": 2}
    # 공유물·방문자 단위 값은 돌려주지 않는다.
    assert "items" not in summary.json()["summary"]
    # 스토어 주소가 없으니 출시 전 모드다.
    assert summary.json()["app_store_url"] is None


def test_interest_target_is_normalized_and_install_click_is_counted(client):
    bad = client.post("/api/share/interest", json={"kind": "interest", "target": "../etc/passwd", "ref": ""})
    assert bad.status_code == 200
    assert bad.json()["target"] == "web"
    assert bad.json()["ref"] == ""

    install = client.post("/api/share/interest", json={"kind": "install_click", "target": "p:abc123", "ref": ""})
    assert install.status_code == 200, install.text
    # ref가 비면 공유물에서 기본 ref를 만든다(항상 하나는 남는다).
    assert install.json()["ref"] == "p-abc123"


def test_store_url_turns_interest_button_into_install_link(client, login, bearer, monkeypatch):
    headers = bearer(login("apple", "store-url")["access_token"])
    place = _create(client, headers, name="도쿄 라멘", region="신주쿠")
    share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()

    monkeypatch.setenv("PINMAP_APP_STORE_URL", "https://apps.apple.com/kr/app/id6842753859")
    body = client.get(f"/p/{share['slug']}").text
    assert "출시 알림 신청" not in body
    assert "땅콩 설치하기" in body
    assert f"https://apps.apple.com/kr/app/id6842753859?ref=p-{share['slug']}" in body


def test_first_open_attribution_records_ref(client):
    response = client.post("/api/attribution/first-open", json={"ref": "m-ab12cd34", "platform": "ios"})
    assert response.status_code == 200, response.text
    assert response.json()["count"] == 1
    assert db.share_interest_totals(1)["totals"] == {"app_open": 1}

    rejected = client.post("/api/attribution/first-open", json={"ref": "가짜 ref!!", "platform": "ios"})
    assert rejected.status_code == 400
    assert rejected.json()["error"]["code"] == "invalid_ref"


# --------------------------------------------------------------------------- #
# ref 전달: 링크·딥링크·API 응답
# --------------------------------------------------------------------------- #
def test_share_links_carry_ref_id(client, login, bearer):
    headers = bearer(login("apple", "ref-links")["access_token"])
    collection = _collection(client, headers)
    slug = collection["slug"]
    share = collection
    assert share["ref"] == f"m-{slug}"
    assert share["share_url_ref"].endswith(f"/m/{slug}?ref=m-{slug}")
    # 기존 필드는 그대로 둔다(앱이 지금 쓰는 값).
    assert share["share_url"].endswith(f"/m/{slug}")
    assert share["deep_link"] == f"pinmap://m/{slug}"
    assert share["deep_link_ref"] == f"pinmap://m/{slug}?ref=m-{slug}"

    place = _create(client, headers, name="오사카 타코야키", region="난바")
    place_share = client.post(f"/api/places/{place['id']}/share", json={}, headers=headers).json()
    assert place_share["ref"] == f"p-{place_share['slug']}"
    assert place_share["share_url_ref"].endswith(f"?ref=p-{place_share['slug']}")

    page = client.get(f"/m/{slug}?ref=friend-01").text
    # 넘겨받은 ref가 링크 복사·딥링크에 그대로 실린다(누가 데려온 방문인지 이어진다).
    assert "friend-01" in page


def test_folder_and_party_pages_show_value_line_and_cta(client, login, bearer):
    headers = bearer(login("apple", "folder-party")["access_token"])
    folder = client.post("/api/folders", json={"title": "오사카 먹거리"}, headers=headers).json()
    share = client.post(f"/api/folders/{folder['id']}/share", json={}, headers=headers).json()
    body = client.get(f"/f/{share['share_code']}").text
    assert "저장한 곳을 같이 가는 계획으로" in body
    assert "출시 알림 신청" in body
    # 구름이 3차 확인 요청: `/f/{code}`에도 ref가 실제로 붙는지(상단 문구·버튼과 함께).
    code = share["share_code"]
    assert f'data-ref="f-{code}"' in body
    assert f'data-target="f:{code}"' in body
    assert f"pinmap://f/{code}?ref=f-{code}" in body

    party = client.post("/api/parties", json={"title": "도쿄 여행", "theme": "여행"}, headers=headers).json()
    page = client.get(f"/party/{party['invite_code']}").text
    assert "저장한 곳을 같이 가는 계획으로" in page
    assert "출시 알림 신청" in page
