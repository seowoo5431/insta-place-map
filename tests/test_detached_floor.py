"""Detached floor suffixes in synthetic multi-place captions."""

import pytest

from app.services.extractor import extract_place

ROAD = "서울 종로구 달빛로 11"
OTHER = "📍구름카페\n서울 강남구 가상로 23 2층"


@pytest.mark.parametrize("suffix", ["B1", "2F", "12F", "📍B1", "주차 가능\n2F", "B12", "2F 행사"])
@pytest.mark.parametrize("reverse", [False, True])
def test_detached_floor_is_local(suffix, reverse):
    first = f"📍달빛카페\n{ROAD}\n{suffix}"
    text = f"{OTHER}\n{first}" if reverse else f"{first}\n{OTHER}"
    result = extract_place(text=text, allow_network=False, allow_ai=False)
    assert result["signals"]["multiple_places"]
    assert not result["signals"]["auto_save_match"]
    expected = f"{ROAD} {suffix}" if suffix in {"B1", "2F", "12F"} else ROAD
    assert result["draft"]["address"] == ("서울 강남구 가상로 23 2층" if reverse else expected)
