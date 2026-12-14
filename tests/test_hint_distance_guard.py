"""힌트가 가리키는 동네와 동떨어진 좌표는 '정확'으로 붙이지 않는다.

실서버 E2E(2026-12-14)에서 `#땀땀서면`이 이름만 보고 서울의 같은 이름 가게를 집어와
부산 서면에서 322km 떨어진 좌표를 `exact`로 저장했다. 힌트를 담은 후보를 찾지 못했을
때는 동네 중심(`approx`)으로 남긴다.
"""

from __future__ import annotations

from app.services import extractor


def _extract(**kwargs):
    return extractor.extract_place(
        allow_network=False, allow_ai=False, searcher=lambda *args, **kw: {"items": []}, **kwargs
    )


def test_far_coordinate_from_name_only_search_becomes_approx(monkeypatch):
    # 이름+지역 검색이 동네 밖(서울)의 같은 이름 가게를 'exact'로 돌려주는 상황.
    monkeypatch.setattr(
        extractor.geocode, "geocode", lambda name=None, region=None, address=None, allow_network=None: (37.5365, 127.0021, "exact")
    )
    monkeypatch.setattr(extractor.geocode, "district_coords", lambda region: (35.1570, 129.0560))
    draft = _extract(text="#땀땀서면 #서면맛집")["draft"]
    assert draft["name"] == "땀땀"
    assert draft["region"] == "부산 서면"
    assert draft["coord_accuracy"] == "approx"
    assert (round(draft["lat"], 4), round(draft["lng"], 4)) == (35.157, 129.056)


def test_hashtag_only_post_uses_hint_center_for_the_guard(monkeypatch):
    # `#땀땀서면`처럼 해시태그만 있고 지역이 없어도 힌트(`서면`) 중심으로 먼 좌표를 막는다.
    monkeypatch.setattr(
        extractor.geocode, "geocode", lambda name=None, region=None, address=None, allow_network=None: (37.5365, 127.0021, "exact")
    )
    draft = _extract(text="#땀땀서면")["draft"]
    assert draft["name"] == "땀땀"
    assert draft["coord_accuracy"] == "approx"
    assert (round(draft["lat"], 2), round(draft["lng"], 2)) == (35.16, 129.06)


def test_nearby_coordinate_from_name_search_is_kept(monkeypatch):
    # 동네 안에서 찾은 결과는 그대로 exact로 둔다(성수 0.1km).
    monkeypatch.setattr(
        extractor.geocode, "geocode", lambda name=None, region=None, address=None, allow_network=None: (37.5450, 127.0560, "exact")
    )
    monkeypatch.setattr(extractor.geocode, "district_coords", lambda region: (37.5445, 127.0557))
    draft = _extract(text="#스타벅스성수 #성수맛집")["draft"]
    assert draft["coord_accuracy"] == "exact"
    assert round(draft["lat"], 4) == 37.545
