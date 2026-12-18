"""Offline route-level regression for the second geocode pass."""
from types import SimpleNamespace

import pytest

from app import main


@pytest.mark.parametrize("uncertain", [True, False])
def test_region_retry_respects_unresolved_block(monkeypatch, uncertain):
    text = (
        "부산 맛집 2곳\n\n1.달빛횟집\n\n바다가 보이는 포구의 작은 횟집\n\n"
        "📍 부산광역시 기장군 일광면 달빛리 51-1\n\n2.구름식당\n\n"
        "다대기 풀면서 속까지 확 풀리는 해운대 원탑 대구탕\n\n"
        "📍 부산광역시 해운대구 구름로8번길 78\n\n*순서는 무관합니다.\n\n#최자맛집 #구름로드"
    )
    if uncertain:
        result = main.extractor.extract_place(text=text, allow_network=False, allow_ai=False)
        assert result["signals"]["coord_source"] == "block_uncertain"
        assert result["draft"]["region"] and result["draft"]["lat"] is None
    else:
        result = {"draft": {"name": "달빛횟집", "region": "해운대"}, "signals": {}}
    calls = []

    def lookup(*args):
        calls.append(args)
        return 35.159, 129.16, "approx"

    monkeypatch.setattr(main, "_rate_limit", lambda *a, **kw: None)
    monkeypatch.setattr(main.extractor, "extract_place", lambda **kw: result)
    monkeypatch.setattr(main.geocode, "geocode", lookup)
    ctx = SimpleNamespace(owner_id=None, user=None)
    response = main.extract_place(main.ExtractRequest(text=text, save=False), ctx)
    assert response["saved"] is None
    if uncertain:
        assert not calls
        assert "address" in response["needs_review"]
        for key in ("lat", "lng", "address", "provider_place_id", "canonical_place_key"):
            assert response["draft"][key] is None
    else:
        assert len(calls) == 1
        assert response["draft"]["coord_accuracy"] == "approx"
