"""The second venue must not change the first venue's geocoding region."""
from app.services import extractor, geocode


def test_paired_region_is_independent_of_other_venues(monkeypatch):
    original = geocode.geocode
    queries = []

    def trace(name, region, address, **kwargs):
        queries.append((name, region, address))
        return original(name, region, address, allow_network=False)

    monkeypatch.setattr(geocode, "geocode", trace)
    address = "부산광역시 기장군 일광읍 가상리 51-1"
    points = set()
    for district in ("해운대구", "수영구", "동래구"):
        text = f"📍달빛횟집\n{address}\n📍구름식당\n부산광역시 {district} 가상순환로8번길 78"
        result = extractor.extract_place(text=text, allow_ai=False, allow_network=False)
        draft = result["draft"]
        assert result["signals"]["multiple_places"] is True
        assert result["signals"]["auto_save_match"] is False
        assert draft["address"] == address
        points.add((draft["lat"], draft["lng"]))
    assert queries == [("달빛횟집", "일광읍", address)] * 3
    assert len(points) == 1
