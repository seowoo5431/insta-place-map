"""테스트 공통 설정: 임시 SQLite + 오프라인 지오코딩 + TestClient + 인증 픽스처."""

from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import auth, db  # noqa: E402
from app.services import billing  # noqa: E402


def _prepare_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, filename: str = "test.db") -> None:
    monkeypatch.setenv("INSTA_PLACE_DB", str(tmp_path / filename))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("GEOCODE_PROVIDER", "offline")
    monkeypatch.setenv("GEOCODE_CACHE_TTL", "0")
    monkeypatch.setenv("PLACE_SEARCH_RATE_LIMIT", "600")
    # 가게 자료 메모리 캐시는 테스트에서 기본으로 끈다 — 테스트마다 새 DB를 쓰므로 프로세스
    # 메모리에 남은 줄이 다른 테스트로 새면 안 된다. 켜는 테스트가 직접 값을 넣는다.
    monkeypatch.setenv("PINMAP_VENUE_MEMO_SECONDS", "0")
    # 구글 매장 사진 채우기(백그라운드)는 테스트에서 기본으로 끈다 — 네트워크 없이 돈다.
    # 켜는 테스트는 `PINMAP_VENUE_PHOTO_FILL=1`과 httpx 대역을 함께 등록한다.
    monkeypatch.setenv("PINMAP_VENUE_PHOTO_FILL", "0")
    # 사진 자동 채우기는 허용된 테스트 계정에서만 돈다. 켜는 테스트가 직접 허용 목록이나
    # `PINMAP_VENUE_PHOTO_ALLOW_ALL=1`을 넣는다(기본은 아무도 부르지 않는다).
    monkeypatch.delenv("PINMAP_VENUE_PHOTO_OWNERS", raising=False)
    monkeypatch.delenv("PINMAP_VENUE_PHOTO_ALLOW_ALL", raising=False)
    # 랭킹 표본 가드 기본값(3명)을 테스트 환경에서는 끈다(익명 저장만 있는 테스트 DB 포함).
    # 가드 자체는 tests/test_rankings.py 에서 3명 기준으로 따로 검증한다.
    monkeypatch.setenv("PINMAP_RANKING_MIN_USERS", "0")
    monkeypatch.setenv("PINMAP_RANKING_CACHE_TTL", "60")
    # 인증: 테스트는 네트워크 없이 개발용 identity token을 쓴다.
    monkeypatch.setenv("PINMAP_AUTH_SECRET", "test-secret")
    monkeypatch.setenv("PINMAP_ALLOW_DEV_TOKENS", "true")
    monkeypatch.delenv("PINMAP_AUTH_REQUIRED", raising=False)
    monkeypatch.delenv("PINMAP_APPLE_CLIENT_ID", raising=False)
    for name in ("PINMAP_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"):
        monkeypatch.delenv(name, raising=False)
    # AI 하이브리드 추출은 테스트마다 명시적으로 켠다(환경에 키가 있어도 네트워크로 나가지 않게).
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_MODEL", raising=False)
    # 소셜 로그인(카카오·네이버) 키는 테스트마다 명시적으로 켠다.
    for name in ("KAKAO_REST_API_KEY", "KAKAO_CLIENT_SECRET", "NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET"):
        monkeypatch.delenv(name, raising=False)
    # 네이버 플레이스(가게 사진·메뉴·영업시간)는 테스트에서 기본으로 끈다 — 네트워크 없이 돈다.
    # 켜는 테스트는 `NAVER_PLACE_ENABLED=1`이나 `naver_place.enabled` 대역을 직접 넣는다.
    monkeypatch.setenv("NAVER_PLACE_ENABLED", "0")
    # 빠른 길(2026-12-13): 인증·장소 행을 요청 사이에 짧게 담아 두는 메모리 캐시는 테스트에서 끈다.
    # 직접 고친 행이 다음 요청에 바로 보여야 하는 테스트가 캐시에 가려지지 않게 한다.
    # 캐시 자체는 `tests/test_venue_bundle.py`가 켜서 따로 검사한다.
    monkeypatch.setenv("PINMAP_AUTH_CACHE_SECONDS", "0")
    # 계정 행 메모(2026-12-14, 계정 id 기준 15초)도 테스트에서는 끈다 — 위와 같은 이유다.
    monkeypatch.setenv("PINMAP_USER_MEMO_SECONDS", "0")
    monkeypatch.setenv("PINMAP_PLACE_MEMO_SECONDS", "0")
    # 지도 이름표 조회 메모(10분)도 테스트에서는 끈다 — 공공자료를 고친 뒤의 응답을 메모가
    # 가리지 않게 한다. 켜는 테스트는 값을 직접 넣는다.
    monkeypatch.setenv("PINMAP_SYMBOL_MEMO_SECONDS", "0")


@pytest.fixture(autouse=True)
def _reset_auth_hooks():
    """검증 훅·JWKS 캐시는 테스트 사이에 새지 않게 매번 비운다."""
    auth.reset_identity_verifiers()
    auth.clear_jwks_cache()
    # 계정 행 메모(2026-12-14)도 테스트 사이에 새지 않게 비운다.
    auth.invalidate_user_cache()
    billing.reset_receipt_verifiers()
    yield
    auth.reset_identity_verifiers()
    auth.clear_jwks_cache()
    auth.invalidate_user_cache()
    billing.reset_receipt_verifiers()


@pytest.fixture(autouse=True)
def _reset_venue_photo_state():
    """사진 캐시·가게 자료 메모리 캐시·구글 Places 예산 카운터가 테스트 사이에 새지 않게 비운다."""
    from app import main as main_module
    from app.services import places_budget, venue_photos

    db.reset_venue_cache_memo()
    main_module.reset_symbol_memo()
    venue_photos.clear_image_cache()
    places_budget.reset()
    yield
    db.reset_venue_cache_memo()
    venue_photos.clear_image_cache()
    places_budget.reset()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    _prepare_env(tmp_path, monkeypatch)

    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    reset_rate_limits()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def local_save_pg_client(tmp_path, monkeypatch):
    """Dedicated disposable PostgreSQL only. Never inherit the app database URL."""
    import os

    if os.getenv("RUN_LOCAL_SAVE_PG") != "1":
        pytest.skip("requires an isolated local PostgreSQL instance")
    _prepare_env(tmp_path, monkeypatch)
    monkeypatch.setenv("DATABASE_URL", "postgresql://save_qa@127.0.0.1:55439/save_qa")
    monkeypatch.setenv("PINMAP_DB_POOL_MAX_SIZE", "4")
    monkeypatch.setenv("PINMAP_DB_POOL_MIN_SIZE", "1")
    monkeypatch.setenv("PGOPTIONS", "-c lock_timeout=5000 -c statement_timeout=15000")
    for key in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"):
        monkeypatch.delenv(key, raising=False)
    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    db.close_pool()
    reset_rate_limits()
    try:
        with TestClient(app) as pg_client:
            with db.get_conn() as first, db.get_conn() as second:
                assert first.dialect == second.dialect == "postgres"
                query = "SELECT pg_backend_pid() AS pid"
                assert first.execute(query).fetchone()["pid"] != second.execute(query).fetchone()["pid"]
            yield pg_client
    finally:
        db.close_pool()


@pytest.fixture()
def empty_client(tmp_path, monkeypatch):
    """시드 없이 빈 DB로 시작하는 클라이언트."""
    _prepare_env(tmp_path, monkeypatch, filename="empty.db")

    from fastapi.testclient import TestClient

    from app.main import app, reset_rate_limits

    reset_rate_limits()
    with TestClient(app) as test_client:
        for place in db.list_places(limit=1000):
            db.delete_place(place["id"])
        yield test_client


@pytest.fixture()
def bearer():
    def _bearer(token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    return _bearer


@pytest.fixture()
def login(client):
    """개발용 identity token으로 로그인하고 `{access_token, user}`를 돌려준다."""

    def _login(provider: str = "apple", sub: str | None = None, *, email: str | None = None, name: str | None = None):
        subject = sub or f"sub_{uuid.uuid4().hex[:8]}"
        identity = auth.make_dev_identity_token(provider, subject, email=email, name=name)
        if provider == "apple":
            response = client.post("/api/auth/apple", json={"identity_token": identity})
        else:
            response = client.post("/api/auth/google", json={"id_token": identity})
        assert response.status_code == 200, response.text
        return response.json()

    return _login
