"""2차 속도 개선(SQLite 기본 백엔드): 요청 하나 = 커넥션 하나.

실서버(Render 싱가포르 ↔ Supabase 서울)에서 DB 왕복 1회가 **190ms**였다. 그래서
- 한 HTTP 요청이 `get_conn()` 을 여러 번 불러도 커넥션을 한 번만 빌리고,
- 블록별 커밋·예외 롤백 의미는 그대로 두고,
- 요청 밖(백그라운드 워커·스크립트)은 예전처럼 독립 연결을 쓰는지
를 여기서 확인한다. 실제 `psycopg_pool` 검증은 `tests/test_pool_postgres_scope.py`.
"""

from __future__ import annotations

import sqlite3

import pytest

from app import db


def _count_opens(monkeypatch) -> list[bool]:
    """`db._open_conn` 이 몇 번 불렸는지(shared 여부와 함께) 센다."""
    calls: list[bool] = []
    real = db._open_conn

    def counting(*, shared: bool = False):
        calls.append(shared)
        return real(shared=shared)

    monkeypatch.setattr(db, "_open_conn", counting)
    return calls


def _login(client, login, bearer, sub: str) -> dict[str, str]:
    return bearer(login("apple", sub)["access_token"])


def test_places_list_opens_one_connection_for_the_whole_request(client, login, bearer, monkeypatch):
    headers = _login(client, login, bearer, "scope-list")
    for index in range(2):
        client.post("/api/places", json={"name": f"공유 {index}", "category": "카페"}, headers=headers)

    calls = _count_opens(monkeypatch)
    response = client.get("/api/places", params={"category": "카페"}, headers=headers)
    assert response.status_code == 200, response.text
    assert len(response.json()["items"]) == 2
    # 인증 + 목록(+개수) + 사진 + 폴더가 모두 같은 연결 하나를 쓴다.
    assert calls == [True], calls


def test_auth_me_opens_one_connection(client, login, bearer, monkeypatch):
    headers = _login(client, login, bearer, "scope-me")
    calls = _count_opens(monkeypatch)
    response = client.get("/api/auth/me", headers=headers)
    assert response.status_code == 200, response.text
    assert calls == [True], calls


def test_save_place_opens_one_connection(client, login, bearer, monkeypatch):
    headers = _login(client, login, bearer, "scope-save")
    calls = _count_opens(monkeypatch)
    response = client.post("/api/places", json={"name": "한 번만", "category": "카페"}, headers=headers)
    assert response.status_code == 201, response.text
    assert calls == [True], calls


def test_health_does_not_open_a_connection(client, monkeypatch):
    calls = _count_opens(monkeypatch)
    assert client.get("/api/health").status_code == 200
    assert calls == []


def test_request_scope_is_cleared_when_the_request_ends(client, login, bearer, monkeypatch):
    headers = _login(client, login, bearer, "scope-reset")
    opened: list[db.Connection] = []
    real = db._open_conn

    def tracking(*, shared: bool = False):
        conn = real(shared=shared)
        opened.append(conn)
        return conn

    monkeypatch.setattr(db, "_open_conn", tracking)
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert len(opened) == 1
    assert db._REQUEST_SCOPE.get() is None
    # 요청이 끝나면 SQLite 파일 핸들도 닫혀 있다(연결 누수 없음).
    assert opened[0]._raw is not None
    with pytest.raises(sqlite3.ProgrammingError):
        opened[0]._raw.execute("SELECT 1")


def test_blocks_inside_a_request_share_one_connection():
    with db.request_scope():
        first = db.get_conn()
        with db.get_conn() as conn:
            assert conn is first
        assert db.get_conn() is first
        # 요청 안에서 close() 를 불러도 반납하지 않는다(요청이 끝날 때 한 번).
        first.close()
        assert first._raw.execute("SELECT 1 AS ok").fetchone()["ok"] == 1


def test_request_scope_commits_on_success_and_rolls_back_on_failure(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "scope.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.reset_db()

    with db.request_scope():
        db.get_conn().execute(
            "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
            ("scope-ok", "guest", "scope-ok", "2026-12-08T00:00:00+09:00"),
        )

    with pytest.raises(RuntimeError):
        with db.request_scope():
            db.get_conn().execute(
                "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
                ("scope-fail", "guest", "scope-fail", "2026-12-08T00:00:00+09:00"),
            )
            raise RuntimeError("요청 실패")

    with db.get_conn() as conn:
        kept = conn.execute("SELECT 1 FROM users WHERE id = ?", ("scope-ok",)).fetchone()
        dropped = conn.execute("SELECT 1 FROM users WHERE id = ?", ("scope-fail",)).fetchone()
    assert kept is not None
    assert dropped is None


def test_one_block_failure_keeps_work_already_committed_by_another_block(tmp_path, monkeypatch):
    """블록 하나가 예외로 롤백해도, 앞 블록이 이미 커밋한 변경은 남는다(기존 의미 유지)."""
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "scope2.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.reset_db()

    with db.request_scope():
        with db.get_conn() as conn:
            conn.execute(
                "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
                ("scope-keep", "guest", "scope-keep", "2026-12-08T00:00:00+09:00"),
            )
        with pytest.raises(ValueError):
            with db.get_conn() as conn:
                conn.execute(
                    "INSERT INTO users (id, provider, provider_sub, created_at) VALUES (?, ?, ?, ?)",
                    ("scope-drop", "guest", "scope-drop", "2026-12-08T00:00:00+09:00"),
                )
                raise ValueError("이 블록만 실패")

    with db.get_conn() as conn:
        kept = conn.execute("SELECT 1 FROM users WHERE id = ?", ("scope-keep",)).fetchone()
        dropped = conn.execute("SELECT 1 FROM users WHERE id = ?", ("scope-drop",)).fetchone()
    assert kept is not None
    assert dropped is None


def test_outside_a_request_connections_stay_independent(tmp_path, monkeypatch):
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "outside.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.reset_db()

    assert db._REQUEST_SCOPE.get() is None
    first = db.get_conn()
    second = db.get_conn()
    assert first is not second
    assert first._raw is not second._raw
    first.close()
    # 하나를 닫아도 다른 하나는 그대로 쓸 수 있다.
    assert second.execute("SELECT 1 AS ok").fetchone()["ok"] == 1
    second.close()


def test_me_overview_matches_the_two_queries_it_replaces(client, login, bearer):
    headers = _login(client, login, bearer, "scope-overview")
    for index in range(2):
        client.post(
            "/api/places",
            json={"name": f"통계 {index}", "category": "카페", "status": "visited"},
            headers=headers,
        )
    user_id = client.get("/api/auth/me", headers=headers).json()["user"]["id"]
    db.increment_ai_usage(user_id)

    day = db.ai_usage_day()
    stats_row, usage_row = db.me_overview(user_id, day)
    assert stats_row == db.stats(owner_id=user_id)
    assert usage_row == db.get_ai_usage(user_id, day)
    assert usage_row["used"] >= 1


def test_list_places_with_count_matches_count_places(client, login, bearer):
    headers = _login(client, login, bearer, "scope-count")
    for name, category in (("가", "카페"), ("나", "카페"), ("다", "맛집")):
        client.post("/api/places", json={"name": name, "category": category}, headers=headers)
    user_id = client.get("/api/auth/me", headers=headers).json()["user"]["id"]

    items, matched = db.list_places_with_count(owner_id=user_id, category="카페", limit=1)
    assert matched == db.count_places(owner_id=user_id, category="카페") == 2
    assert len(items) == 1
    assert "_matched" not in items[0]  # 내부 컬럼은 응답으로 새지 않는다

    # 페이지가 비면(LIMIT 전에 센 값이 없음) 호출부가 필요할 때만 COUNT 를 한 번 더 센다.
    empty, unmatched = db.list_places_with_count(owner_id=user_id, limit=5, offset=50)
    assert empty == []
    assert unmatched is None


def test_finished_scope_in_a_background_context_does_not_borrow_shared_conn(monkeypatch, tmp_path):
    """요청이 끝난 뒤(응답 뒤 백그라운드 작업)에는 요청 스코프 연결을 다시 빌리지 않는다.

    FastAPI `BackgroundTasks` 는 요청 문맥(ContextVar)을 물려받아 이미 `finish()` 된 스코프를
    계속 본다. 그 상태에서 `get_conn()` 이 스코프 연결을 새로 빌리면(shared) 아무도 반납하지
    않아 **풀 연결이 하나씩 샌다** — 2026-12-13 실서버에서 5개가 새어 전면 503이 났다.
    """
    import contextvars

    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / "background.db"))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    db.reset_db()

    token = db.open_request_scope()
    scope = db._REQUEST_SCOPE.get()
    # 백그라운드 작업이 물려받는 문맥(= 요청 시작 시점의 복사본)
    background_context = contextvars.copy_context()
    db.close_request_scope(token)
    assert scope.closed

    opened: list[bool] = []
    real_open = db._open_conn

    def spy(*args, **kwargs):
        opened.append(bool(kwargs.get("shared")))
        return real_open(*args, **kwargs)

    monkeypatch.setattr(db, "_open_conn", spy)

    def in_background() -> None:
        with db.get_conn() as conn:
            conn.execute("SELECT 1").fetchone()

    background_context.run(in_background)
    # 요청 스코프(shared=True)가 아니라 블록마다 독립 연결(shared=False)을 써야 한다.
    assert opened == [False]
