"""공유 링크 웹 페이지(#13): 앱 없는 방문자의 담기·갱신 안내."""

from __future__ import annotations


def _share(client, headers) -> dict:
    place = client.post("/api/places", json={"name": "성수 카페", "region": "성수동", "category": "카페"}, headers=headers)
    assert place.status_code == 201, place.text
    response = client.post("/api/collections", json={"title": "성수 코스"}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def test_share_page_offers_guest_save_and_freshness(client, login, bearer):
    headers = bearer(login("apple", "web-page")["access_token"])
    body = _share(client, headers)
    html = client.get(f"/m/{body['slug']}").text

    # 앱을 설치하지 않은 사람도 담을 수 있다(웹 전용 게스트 담기, #13).
    assert 'id="btnClone"' in html
    assert "/web-clone" in html and "webToken" in html
    assert "앱을 설치하지 않아도 웹에서 바로 담겨요" in html

    # 지난 방문과 비교해 '호스트가 N곳 더 담았어요'를 알려 준다.
    assert 'id="freshNote"' in html
    assert "호스트가 " in html and "곳을 더 담았어요" in html
    assert "ttangkong.share." in html and "localStorage" in html
    assert "30000" in html, "열어 둔 동안에도 갱신을 확인해야 한다"

    # 계정 식별자는 페이지에 없다.
    assert "owner_id" not in html and "us_" not in html


def test_share_page_lists_place_ids_for_comparison(client, login, bearer):
    headers = bearer(login("apple", "web-ids")["access_token"])
    body = _share(client, headers)
    html = client.get(f"/m/{body['slug']}").text
    assert "var placeIds = [" in html
    # JSON 배열이 문자열로 감싸지지 않고 그대로 들어간다.
    assert 'var placeIds = "[\\"' not in html
