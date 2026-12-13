"""아웃바운드 클릭 누적 UPSERT 가 PostgreSQL 에서도 도는지 지킨다(2026-12-13 실서버 500 회귀).

왜 이 테스트가 있나
- 운영은 PostgreSQL 이다. `ON CONFLICT ... DO UPDATE` 안에서는 기존 행과 `excluded` 가 동시에
  보여서, `count = count + 1` 처럼 컬럼을 한정하지 않으면
  `AmbiguousColumn: column reference "count" is ambiguous` 로 **500** 이 난다.
- SQLite(단위 테스트 기본)는 이 모호함을 잡지 못해, 2026-12-13 실서버 E2E 로 처음 드러났다
  (`POST /api/places/{id}/outbound` → 모든 유형이 500, 길찾기 클릭 수가 하나도 안 쌓임).
- 그래서 ① 문장 모양을 늘 검사하고(빠름), ② `TEST_POSTGRES_URL` 이 있으면 진짜 PostgreSQL 에서
  세 번 눌러 1·2·3 으로 쌓이는지까지 확인한다(PGlite 소켓 서버 예:
  `TEST_POSTGRES_URL=postgresql://postgres@127.0.0.1:55432/postgres python -m pytest tests/test_outbound_postgres_sql.py`).
"""

from __future__ import annotations

import os

import pytest

from app import db


def test_upsert_qualifies_count_with_table_name():
    """DO UPDATE 의 자기 참조는 `outbound_clicks.count` 로 한정해야 한다(PostgreSQL 모호성)."""
    sql = " ".join(db._OUTBOUND_UPSERT.split())
    assert "count = outbound_clicks.count + 1" in sql
    # 한정 없는 자기 참조로 되돌아가면 실서버가 500 이 된다.
    assert "count = count + 1" not in sql


def test_outbound_counts_accumulate_on_sqlite(client, login):
    """같은 유형은 누적되고, 유형이 다르면 따로 센다(SQLite 실행 경로)."""
    session = login()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    place = client.post(
        "/api/places",
        json={"name": "회귀 점검집", "region": "대전", "category": "맛집", "lat": 36.35, "lng": 127.43,
              "coord_accuracy": "manual"},
        headers=headers,
    ).json()
    assert place.get("id"), place
    for expected in (1, 2, 3):
        response = client.post(f"/api/places/{place['id']}/outbound", json={"type": "kakao_route"}, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["count"] == expected
    other = client.post(f"/api/places/{place['id']}/outbound", json={"type": "naver_route"}, headers=headers)
    assert other.json()["count"] == 1


URL = os.environ.get("TEST_POSTGRES_URL", "").strip()


@pytest.mark.skipif(not URL, reason="TEST_POSTGRES_URL 이 없어 실제 PostgreSQL 검증을 건너뜁니다")
def test_upsert_accumulates_on_real_postgres(monkeypatch):
    """진짜 PostgreSQL 에서 같은 문장을 세 번 실행해 1·2·3 이 되는지 확인한다."""
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("PINMAP_DB_POOL_MAX_SIZE", "1")
    monkeypatch.setenv("PINMAP_DB_PREPARE_THRESHOLD", "off")
    monkeypatch.delenv("INSTA_PLACE_DB", raising=False)
    db.close_pool()
    try:
        db.init_db(seed=False)
        with db.get_conn() as conn:
            conn.execute("DELETE FROM outbound_clicks WHERE place_id = ?", ("pl_outbound_pg",))
            conn.commit()
        for expected in (1, 2, 3):
            with db.get_conn() as conn:
                conn.execute(db._OUTBOUND_UPSERT, ("pl_outbound_pg", "kakao_route", db._now()))
                row = conn.execute(
                    "SELECT count FROM outbound_clicks WHERE place_id = ? AND event_type = ?",
                    ("pl_outbound_pg", "kakao_route"),
                ).fetchone()
                conn.commit()
            assert int(row["count"]) == expected
    finally:
        db.close_pool()
