"""추천 점수/이유 테스트."""

from __future__ import annotations

from app.services import recommender


def _place(**overrides):
    base = {
        "id": "pl_test",
        "name": "테스트 카페",
        "region": "성수동",
        "category": "카페",
        "tags": [],
        "rating": 0,
        "status": "before",
        "note": None,
        "coord_accuracy": "approx",
    }
    base.update(overrides)
    return base


def test_sweet_mood_prefers_dessert():
    dessert = _place(id="a", name="도넛집", category="디저트", tags=["디저트", "데이트"], rating=4)
    bar = _place(id="b", name="술집", category="바", tags=["술집", "야식"], rating=5)
    result = recommender.recommend([bar, dessert], mood="sweet", limit=2)
    assert result["mood"] == "sweet"
    assert result["items"][0]["place"]["id"] == "a"
    assert "디저트" in result["items"][0]["reason"]


def test_visited_places_score_lower_than_before():
    before = _place(id="before", tags=["데이트"], rating=3, status="before")
    visited = _place(id="visited", tags=["데이트"], rating=3, status="visited")
    scored_before, _ = recommender.score_place(before, "date")
    scored_visited, _ = recommender.score_place(visited, "date")
    assert scored_before > scored_visited


def test_mood_alias_and_fallback():
    assert recommender.normalize_mood("비오는날") == "rainy"
    assert recommender.normalize_mood("달달") == "sweet"
    assert recommender.normalize_mood("알수없는값") == "any"
    assert recommender.normalize_mood(None) == "any"


def test_scores_are_normalized_and_reasons_exist():
    places = [_place(id=str(i), tags=["혼밥", "가성비"], rating=i % 6) for i in range(6)]
    result = recommender.recommend(places, mood="budget", limit=3)
    assert len(result["items"]) == 3
    scores = [item["score"] for item in result["items"]]
    assert scores == sorted(scores, reverse=True)
    assert all(0 <= score <= 1 for score in scores)
    assert all(item["reason"] for item in result["items"])


def test_mood_list_contains_all_labels():
    moods = recommender.mood_list()
    keys = {mood["key"] for mood in moods}
    assert {"rainy", "sweet", "solo", "date", "budget", "quiet", "late_night"} <= keys
    assert all(mood["label"] for mood in moods)
