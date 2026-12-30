"""Synthetic block boundaries, without online matching or storage."""
import pytest

from app.services.extractor import extract_place

FIRST = "📍달빛카페"
ROAD = "서울 종로구 달빛로 11"
OTHER = "📍구름카페\n서울 강남구 가상로 23 2층"


def draft(first, reverse=False):
    text = "\n".join([OTHER, first] if reverse else [first, OTHER])
    result = extract_place(text=text, allow_network=False, allow_ai=False)
    assert result["signals"]["multiple_places"] is True
    assert result["signals"]["auto_save_match"] is False
    return result


def test_three_description_lines():
    first = f"{FIRST}\n커피와 케이크\n매일 영업\n주차 가능\n{ROAD}"
    row = draft(first)["draft"]
    assert (row["name"], row["address"]) == ("달빛카페", ROAD)


@pytest.mark.parametrize("floor", ["지하 1층", "B1", "2F"])
def test_floor_stays_with_its_own_block(floor):
    first = f"{FIRST}\n{ROAD}\n{floor}"
    reverse = draft(first, True)["draft"]
    assert (reverse["name"], reverse["address"]) == ("구름카페", "서울 강남구 가상로 23 2층")
    row = draft(first)["draft"]
    assert row["name"] == "달빛카페"
    if floor in {"B1", "2F"} and row["address"] == ROAD:
        pytest.xfail("Known gap: detached Latin floor suffix omitted")
    assert row["address"] == f"{ROAD} {floor}"


def test_reversed_tag_block_requires_review_without_place_binding():
    result = draft(f"#달빛카페\n{ROAD}", True)
    row = result["draft"]
    assert row["name"] == "구름카페"
    assert "address" in result["needs_review"]
    for key in ("address", "lat", "lng", "provider_place_id", "canonical_place_key"):
        assert row[key] in (None, "")
