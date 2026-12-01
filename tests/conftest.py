"""테스트 공통 설정: 임시 SQLite + 오프라인 지오코딩 + TestClient."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import db  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("GEOCODE_CACHE_TTL", "0")
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "600")

    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    reset_rate_limits()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def empty_client(tmp_path, monkeypatch):
    """시드 없이 빈 DB로 시작하는 클라이언트."""
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "empty.db"))
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("GEOCODE_CACHE_TTL", "0")
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "600")

    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    reset_rate_limits()
    with TestClient(app) as test_client:
        for place in db.list_places(limit=1000):
            db.delete_place(place["id"])
        yield test_client
