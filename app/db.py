"""저장소: SQLite(기본) + PostgreSQL(`DATABASE_URL`) 얇은 추상화.

MVP 단계에서는 별도 ORM 없이 표준 `sqlite3`만 사용했는데, 이제 배포용 PostgreSQL도
같은 코드로 다루기 위해 (1) 접속·커서·트랜잭션만 감싸는 얇은 어댑터, (2) 두 방언에
맞는 스키마 DDL, (3) `?`/`:name` 플레이스홀더 변환만 둔다. SQL은 한 벌로 유지하고
방언 차이는 `Connection` 안에서만 흡수한다.

- `INSTA_PLACE_DB`: SQLite 파일 경로(기본 `app/data/places.db`).
- `DATABASE_URL`: `postgresql://…` 가 설정되면 SQLite 대신 PostgreSQL을 쓴다.
  (설정 시 `INSTA_PLACE_DB`는 무시된다. Supabase·Fly Postgres 모두 이 형식을 쓴다.)
"""

from __future__ import annotations

import contextlib
import contextvars
import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
import uuid
from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .services.categories import group_from_category
from .services.geo import distance_meters

KST = timezone(timedelta(hours=9))
DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "places.db"

# 세분화된 6종 카테고리(핀맵 보완). 예전 5종 값은 CATEGORY_ALIASES로 옮긴다.
CATEGORIES = ["맛집", "카페", "술집", "쇼핑", "숙소", "기타"]

# 예전 저장값 → 새 카테고리. `_migrate`가 기존 행을 한 번에 옮긴다(식당→맛집, 디저트→카페, 바→술집).
CATEGORY_ALIASES: dict[str, str] = {"식당": "맛집", "디저트": "카페", "바": "술집"}


def normalize_category(value: str | None) -> str:
    """카테고리 값을 6종 중 하나로 맞춘다. 모르는 값(빈 값 포함)은 '기타'."""
    text = (value or "").strip()
    text = CATEGORY_ALIASES.get(text, text)
    return text if text in CATEGORIES else "기타"

# --------------------------------------------------------------------------- #
# 스키마
# --------------------------------------------------------------------------- #
# 테이블은 컬럼 마이그레이션(_migrate)보다 먼저, 새 컬럼을 쓰는 인덱스는 그 뒤에 만든다.
# (기존 SQLite 파일에는 owner_id/canonical_place_key가 없어서 인덱스를 먼저 만들면 실패한다.)
SCHEMA_TABLES = """
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    provider      TEXT NOT NULL,
    provider_sub  TEXT NOT NULL,
    email         TEXT,
    display_name  TEXT,
    ad_free       INTEGER NOT NULL DEFAULT 0,
    referral_code TEXT,
    referred_by   TEXT,
    referral_reward_until TEXT,
    apple_refresh_token TEXT,
    apple_refresh_token_at TEXT,
    app_account_token TEXT,
    created_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS places (
    id                  TEXT PRIMARY KEY,
    owner_id            TEXT,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    sub_category        TEXT,
    menus               TEXT NOT NULL DEFAULT '[]',
    summary             TEXT,
    ai_summary          TEXT,
    tags                TEXT NOT NULL DEFAULT '[]',
    note                TEXT,
    rating              INTEGER NOT NULL DEFAULT 0,
    status              TEXT NOT NULL DEFAULT 'before',
    visited             INTEGER NOT NULL DEFAULT 0,
    visited_at          TEXT,
    visit_verdict       TEXT,
    visit_note          TEXT,
    lat                 REAL,
    lng                 REAL,
    coord_accuracy      TEXT,
    source_url          TEXT,
    source_text         TEXT,
    source_photo_url    TEXT,
    station             TEXT,
    source_platform     TEXT,
    is_sample           INTEGER NOT NULL DEFAULT 0,
    venue_photo_place_id TEXT,
    venue_photo_checked_at TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    title       TEXT NOT NULL,
    emoji       TEXT,
    color       TEXT,
    share_code  TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_share ON collections(share_code);
CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS collection_members (
    collection_id TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'editor',
    joined_at     TEXT NOT NULL,
    PRIMARY KEY (collection_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_members_user ON collection_members(user_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS collection_places (
    collection_id TEXT NOT NULL,
    place_id      TEXT NOT NULL,
    position      INTEGER NOT NULL DEFAULT 0,
    added_at      TEXT NOT NULL,
    PRIMARY KEY (collection_id, place_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_places_place ON collection_places(place_id);

CREATE TABLE IF NOT EXISTS shared_collections (
    id             TEXT PRIMARY KEY,
    slug           TEXT NOT NULL,
    owner_id       TEXT,
    title          TEXT NOT NULL,
    description    TEXT,
    region         TEXT,
    place_ids_json TEXT NOT NULL DEFAULT '[]',
    include_notes  INTEGER NOT NULL DEFAULT 0,
    include_visits INTEGER NOT NULL DEFAULT 0,
    view_count     INTEGER NOT NULL DEFAULT 0,
    clone_count    INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outbound_clicks (
    place_id   TEXT NOT NULL,
    event_type TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (place_id, event_type)
);
CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    -- 3차 C(2026-12-18): 계정별 일일 AI 호출·추정 원가. 프롬프트·이미지·응답 본문은 없다.
    ai_calls           INTEGER NOT NULL DEFAULT 0,
    ai_images          INTEGER NOT NULL DEFAULT 0,
    tokens_in          INTEGER NOT NULL DEFAULT 0,
    tokens_out         INTEGER NOT NULL DEFAULT 0,
    est_cost_microusd  INTEGER NOT NULL DEFAULT 0,
    endpoints          TEXT,
    models             TEXT,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS route_directions_daily_quota (
    day        TEXT NOT NULL,
    mode       TEXT NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (day, mode)
);
CREATE TABLE IF NOT EXISTS ad_free_purchases (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    provider       TEXT NOT NULL DEFAULT 'apple',
    product_id     TEXT,
    created_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS place_photos (
    id          TEXT PRIMARY KEY,
    place_id    TEXT NOT NULL,
    owner_id    TEXT,
    kind        TEXT NOT NULL DEFAULT 'place',
    mime        TEXT NOT NULL,
    caption     TEXT,
    width       INTEGER,
    height      INTEGER,
    byte_size   INTEGER NOT NULL DEFAULT 0,
    data_base64 TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pin_likes (
    collection_slug TEXT NOT NULL,
    place_id        TEXT NOT NULL,
    liker_key       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    PRIMARY KEY (collection_slug, place_id, liker_key)
);
CREATE TABLE IF NOT EXISTS pin_comments (
    id              TEXT PRIMARY KEY,
    collection_slug TEXT NOT NULL,
    place_id        TEXT NOT NULL,
    owner_id        TEXT,
    author_name     TEXT,
    body            TEXT NOT NULL,
    hidden          INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pin_comment_reports (
    comment_id   TEXT NOT NULL,
    reporter_key TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (comment_id, reporter_key)
);
CREATE TABLE IF NOT EXISTS parties (
    id          TEXT PRIMARY KEY,
    invite_code TEXT NOT NULL,
    owner_id    TEXT,
    title       TEXT NOT NULL,
    theme       TEXT,
    memo        TEXT,
    meet_date   TEXT,
    end_date    TEXT,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS party_members (
    party_id     TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    display_name TEXT,
    joined_at    TEXT NOT NULL,
    PRIMARY KEY (party_id, user_id)
);
CREATE TABLE IF NOT EXISTS party_places (
    id                  TEXT PRIMARY KEY,
    party_id            TEXT NOT NULL,
    place_id            TEXT,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    lat                 REAL,
    lng                 REAL,
    note                TEXT,
    added_by            TEXT,
    added_by_name       TEXT,
    created_at          TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS party_votes (
    party_id   TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    voter_key  TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (party_id, item_id, voter_key)
);
CREATE TABLE IF NOT EXISTS place_shares (
    slug           TEXT PRIMARY KEY,
    owner_id       TEXT,
    place_id       TEXT,
    name           TEXT NOT NULL,
    region         TEXT,
    address        TEXT,
    category       TEXT NOT NULL DEFAULT '기타',
    summary        TEXT,
    tags_json      TEXT NOT NULL DEFAULT '[]',
    menus_json     TEXT NOT NULL DEFAULT '[]',
    lat            REAL,
    lng            REAL,
    note           TEXT,
    rating         INTEGER NOT NULL DEFAULT 0,
    visited        INTEGER NOT NULL DEFAULT 0,
    visit_verdict  TEXT,
    include_notes  INTEGER NOT NULL DEFAULT 0,
    include_visits INTEGER NOT NULL DEFAULT 0,
    view_count     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    followee_id TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (follower_id, followee_id)
);
CREATE TABLE IF NOT EXISTS venue_cache (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    place_id    TEXT,
    payload     TEXT NOT NULL,
    fetched_at  TEXT NOT NULL,
    failed_at   TEXT,
    fail_reason TEXT
);
CREATE TABLE IF NOT EXISTS feedback (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    category    TEXT NOT NULL,
    message     TEXT NOT NULL,
    app_version TEXT,
    build       TEXT,
    platform    TEXT,
    created_at  TEXT NOT NULL
);
-- 공유·초대 웹의 관심 클릭(D-1). 개인정보 없이 (종류, 공유물, ref, 채널, 날짜)별 횟수만 센다.
CREATE TABLE IF NOT EXISTS share_interest_events (
    kind       TEXT NOT NULL,
    target     TEXT NOT NULL DEFAULT '',
    ref        TEXT NOT NULL DEFAULT '',
    channel    TEXT NOT NULL DEFAULT 'web',
    day        TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (kind, target, ref, channel, day)
);
"""

SCHEMA_INDEXES = """
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_sub ON users(provider, provider_sub);
CREATE INDEX IF NOT EXISTS idx_places_owner ON places(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_status ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_created ON places(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_canonical ON places(canonical_place_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shared_slug ON shared_collections(slug);
CREATE INDEX IF NOT EXISTS idx_shared_owner ON shared_collections(owner_id, created_at DESC);
-- 같은 열람자가 같은 날 같은 공유 링크를 여러 번 열어도 '열람'은 한 번만 센다(앱 폴링으로 부풀지 않게).
-- target 은 'c:<slug>'(공유 지도) · 'p:<slug>'(장소 하나 공유)처럼 종류를 붙여 섞이지 않게 한다.
CREATE TABLE IF NOT EXISTS shared_view_days (
    target     TEXT NOT NULL,
    viewer_key TEXT NOT NULL,
    day        TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (target, viewer_key, day)
);
CREATE INDEX IF NOT EXISTS idx_shared_views_day ON shared_view_days(day);
CREATE INDEX IF NOT EXISTS idx_photos_place ON place_photos(place_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pin_likes_place ON pin_likes(collection_slug, place_id);
CREATE INDEX IF NOT EXISTS idx_pin_comments ON pin_comments(collection_slug, place_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pin_comment_reports ON pin_comment_reports(comment_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_parties_invite ON parties(invite_code);
CREATE INDEX IF NOT EXISTS idx_parties_owner ON parties(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_party_members_user ON party_members(user_id, joined_at DESC);
CREATE INDEX IF NOT EXISTS idx_party_places_party ON party_places(party_id, created_at);
CREATE INDEX IF NOT EXISTS idx_party_votes_item ON party_votes(party_id, item_id);
CREATE INDEX IF NOT EXISTS idx_place_shares_owner ON place_shares(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
"""

CACHE_SCHEMA = """
CREATE TABLE IF NOT EXISTS geocode_cache (
    key        TEXT PRIMARY KEY,
    provider   TEXT NOT NULL,
    query      TEXT NOT NULL,
    payload    TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);
"""

# 외부 제공처(네이버 플레이스)에서 받은 가게 자료 캐시. `key`는 `{장소키}:{구역}`이다.
VENUE_CACHE_SCHEMA = """
CREATE TABLE IF NOT EXISTS venue_cache (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    place_id    TEXT,
    payload     TEXT NOT NULL,
    fetched_at  TEXT NOT NULL,
    failed_at   TEXT,
    fail_reason TEXT
);
"""

# 나중에 추가된 컬럼은 기존 DB 파일에도 ALTER TABLE로 채워 넣는다.
COLUMN_MIGRATIONS: dict[str, str] = {
    "station": "TEXT",
    "source_platform": "TEXT",
    "source_photo_url": "TEXT",
    "owner_id": "TEXT",
    "canonical_place_key": "TEXT",
    # AI 핵심 요약(Central Save): `{"headline": …, "bullets": […]}` JSON 한 덩이를 그대로 둔다.
    "ai_summary": "TEXT",
    # 세부 업종(베이커리·브런치·전시·팝업 등). 카테고리 5종 아래의 칩 필터에 쓴다.
    "sub_category": "TEXT",
    # 구글 Places 사진: 상호·주소가 확인된 지점의 place id만 둔다(사진 바이트는 저장하지 않음).
    # 사진이 없다고 확인된 장소는 id가 비고 `venue_photo_checked_at`만 채워 재조회를 막는다.
    "venue_photo_place_id": "TEXT",
    "venue_photo_checked_at": "TEXT",
}

# 파티 표에 나중에 추가된 컬럼(테마: 데이트·친구·가족·회사·여행·기타).
PARTY_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "theme": {"sqlite": "TEXT", "postgres": "TEXT"},
    "end_date": {"sqlite": "TEXT", "postgres": "TEXT"},
}

# 공유 지도(shared_collections)에 나중에 추가된 컬럼 — 방문 배지 공개(작성자 동의, 기본 비공개).
SHARED_COLLECTION_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "include_visits": {"sqlite": "INTEGER NOT NULL DEFAULT 0", "postgres": "INTEGER NOT NULL DEFAULT 0"},
}

# AI 일일 사용 표에 나중에 추가된 컬럼(3차 C, 2026-12-18): 호출·이미지·토큰·추정 원가.
# 동작을 바꾸지 않는 계측용 값이라 모두 0에서 시작한다(프롬프트·본문 저장 없음).
AI_DAILY_COLUMN_MIGRATIONS: dict[str, str] = {
    "ai_calls": "INTEGER NOT NULL DEFAULT 0",
    "ai_images": "INTEGER NOT NULL DEFAULT 0",
    "tokens_in": "INTEGER NOT NULL DEFAULT 0",
    "tokens_out": "INTEGER NOT NULL DEFAULT 0",
    "est_cost_microusd": "INTEGER NOT NULL DEFAULT 0",
    "endpoints": "TEXT",
    "models": "TEXT",
}

# 사용자 표에 나중에 추가된 컬럼(issue #13: 광고 제거 1회 결제).
USER_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "nickname": {"sqlite": "TEXT", "postgres": "TEXT"},
    "ad_free": {"sqlite": "INTEGER NOT NULL DEFAULT 0", "postgres": "BOOLEAN NOT NULL DEFAULT FALSE"},
    # 추천코드(레퍼럴): 내 코드, 나를 초대한 사람의 코드, 7일 패스 만료 시각.
    "referral_code": {"sqlite": "TEXT", "postgres": "TEXT"},
    "referred_by": {"sqlite": "TEXT", "postgres": "TEXT"},
    "referral_reward_until": {"sqlite": "TEXT", "postgres": "TEXT"},
    # Apple 계정 삭제(5.1.1(v)): authorizationCode → refresh_token 교환 뒤 보관하고,
    # DELETE /api/auth/me 에서 /auth/revoke 로 회수한다. 설정이 없으면 NULL 로 남는다.
    "apple_refresh_token": {"sqlite": "TEXT", "postgres": "TEXT"},
    "apple_refresh_token_at": {"sqlite": "TEXT", "postgres": "TEXT"},
    # StoreKit appAccountToken: App Store 결제 영수증이 어느 계정의 것인지 대조하는 값.
    "app_account_token": {"sqlite": "TEXT", "postgres": "TEXT"},
}

# 핀 코멘트 표에 나중에 추가된 컬럼 — 신고가 쌓여 가린 코멘트(1 = 숨김).
PIN_COMMENT_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "hidden": {"sqlite": "INTEGER NOT NULL DEFAULT 0", "postgres": "INTEGER NOT NULL DEFAULT 0"},
}

# 폴더(컬렉션)에 나중에 추가된 컬럼 — 지도 핀 색.
COLLECTION_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "color": {"sqlite": "TEXT", "postgres": "TEXT"},
}

# 장소 사진 표에 나중에 추가된 컬럼 — 일반 사진('place')과 방문 사진('visit').
PHOTO_COLUMN_MIGRATIONS: dict[str, dict[str, str]] = {
    "kind": {"sqlite": "TEXT NOT NULL DEFAULT 'place'", "postgres": "TEXT NOT NULL DEFAULT 'place'"},
}

# PostgreSQL 배포용 DDL. `docs/migrations/001_init_postgres.sql`과 같은 내용이며
# `tests/test_db.py::test_postgres_schema_matches_migration_file`이 두 벌이 어긋나지 않게 지킨다.
POSTGRES_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    provider      TEXT NOT NULL,
    provider_sub  TEXT NOT NULL,
    email         TEXT,
    display_name  TEXT,
    ad_free       BOOLEAN NOT NULL DEFAULT FALSE,
    referral_code TEXT,
    referred_by   TEXT,
    referral_reward_until TEXT,
    apple_refresh_token TEXT,
    apple_refresh_token_at TEXT,
    app_account_token TEXT,
    created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_sub ON users(provider, provider_sub);

CREATE TABLE IF NOT EXISTS places (
    id                  TEXT PRIMARY KEY,
    owner_id            TEXT REFERENCES users(id) ON DELETE CASCADE,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    sub_category        TEXT,
    menus               TEXT NOT NULL DEFAULT '[]',
    summary             TEXT,
    ai_summary          TEXT,
    tags                TEXT NOT NULL DEFAULT '[]',
    note                TEXT,
    rating              INTEGER NOT NULL DEFAULT 0,
    status              TEXT NOT NULL DEFAULT 'before',
    visited             BOOLEAN NOT NULL DEFAULT FALSE,
    visited_at          TEXT,
    visit_verdict       TEXT,
    visit_note          TEXT,
    lat                 DOUBLE PRECISION,
    lng                 DOUBLE PRECISION,
    coord_accuracy      TEXT,
    source_url          TEXT,
    source_text         TEXT,
    source_photo_url    TEXT,
    station             TEXT,
    source_platform     TEXT,
    is_sample           INTEGER NOT NULL DEFAULT 0,
    venue_photo_place_id TEXT,
    venue_photo_checked_at TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_owner ON places(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_status ON places(status);
CREATE INDEX IF NOT EXISTS idx_places_created ON places(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_places_canonical ON places(canonical_place_key);

CREATE TABLE IF NOT EXISTS collections (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    title       TEXT NOT NULL,
    emoji       TEXT,
    color       TEXT,
    share_code  TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_share ON collections(share_code);
CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS collection_members (
    collection_id TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'editor',
    joined_at     TEXT NOT NULL,
    PRIMARY KEY (collection_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_members_user ON collection_members(user_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS collection_places (
    collection_id TEXT NOT NULL,
    place_id      TEXT NOT NULL,
    position      INTEGER NOT NULL DEFAULT 0,
    added_at      TEXT NOT NULL,
    PRIMARY KEY (collection_id, place_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_places_place ON collection_places(place_id);

CREATE TABLE IF NOT EXISTS shared_collections (
    id             TEXT PRIMARY KEY,
    slug           TEXT NOT NULL,
    owner_id       TEXT REFERENCES users(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    description    TEXT,
    region         TEXT,
    place_ids_json TEXT NOT NULL DEFAULT '[]',
    include_notes  INTEGER NOT NULL DEFAULT 0,
    include_visits INTEGER NOT NULL DEFAULT 0,
    view_count     INTEGER NOT NULL DEFAULT 0,
    clone_count    INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shared_slug ON shared_collections(slug);
CREATE INDEX IF NOT EXISTS idx_shared_owner ON shared_collections(owner_id, created_at DESC);
CREATE TABLE IF NOT EXISTS shared_view_days (
    target     TEXT NOT NULL,
    viewer_key TEXT NOT NULL,
    day        TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (target, viewer_key, day)
);
CREATE INDEX IF NOT EXISTS idx_shared_views_day ON shared_view_days(day);

CREATE TABLE IF NOT EXISTS geocode_cache (
    key        TEXT PRIMARY KEY,
    provider   TEXT NOT NULL,
    query      TEXT NOT NULL,
    payload    TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbound_clicks (
    place_id   TEXT NOT NULL,
    event_type TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (place_id, event_type)
);
CREATE INDEX IF NOT EXISTS idx_outbound_type ON outbound_clicks(event_type, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    -- 3차 C(2026-12-18): 계정별 일일 AI 호출·추정 원가. 프롬프트·이미지·응답 본문은 없다.
    ai_calls           INTEGER NOT NULL DEFAULT 0,
    ai_images          INTEGER NOT NULL DEFAULT 0,
    tokens_in          INTEGER NOT NULL DEFAULT 0,
    tokens_out         INTEGER NOT NULL DEFAULT 0,
    est_cost_microusd  INTEGER NOT NULL DEFAULT 0,
    endpoints          TEXT,
    models             TEXT,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS route_directions_daily_quota (
    day        TEXT NOT NULL,
    mode       TEXT NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (day, mode)
);
CREATE TABLE IF NOT EXISTS ad_free_purchases (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider       TEXT NOT NULL DEFAULT 'apple',
    product_id     TEXT,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ad_free_purchases_user ON ad_free_purchases(user_id);

CREATE TABLE IF NOT EXISTS place_photos (
    id          TEXT PRIMARY KEY,
    place_id    TEXT NOT NULL,
    owner_id    TEXT,
    kind        TEXT NOT NULL DEFAULT 'place',
    mime        TEXT NOT NULL,
    caption     TEXT,
    width       INTEGER,
    height      INTEGER,
    byte_size   INTEGER NOT NULL DEFAULT 0,
    data_base64 TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_place ON place_photos(place_id, created_at);

CREATE TABLE IF NOT EXISTS pin_likes (
    collection_slug TEXT NOT NULL,
    place_id        TEXT NOT NULL,
    liker_key       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    PRIMARY KEY (collection_slug, place_id, liker_key)
);
CREATE INDEX IF NOT EXISTS idx_pin_likes_place ON pin_likes(collection_slug, place_id);

CREATE TABLE IF NOT EXISTS pin_comments (
    id              TEXT PRIMARY KEY,
    collection_slug TEXT NOT NULL,
    place_id        TEXT NOT NULL,
    owner_id        TEXT,
    author_name     TEXT,
    body            TEXT NOT NULL,
    hidden          INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pin_comment_reports (
    comment_id   TEXT NOT NULL,
    reporter_key TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (comment_id, reporter_key)
);
CREATE INDEX IF NOT EXISTS idx_pin_comments ON pin_comments(collection_slug, place_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pin_comment_reports ON pin_comment_reports(comment_id);

CREATE TABLE IF NOT EXISTS parties (
    id          TEXT PRIMARY KEY,
    invite_code TEXT NOT NULL,
    owner_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    theme       TEXT,
    memo        TEXT,
    meet_date   TEXT,
    end_date    TEXT,
    created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_parties_invite ON parties(invite_code);
CREATE INDEX IF NOT EXISTS idx_parties_owner ON parties(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS party_members (
    party_id     TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT,
    joined_at    TEXT NOT NULL,
    PRIMARY KEY (party_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_party_members_user ON party_members(user_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS party_places (
    id                  TEXT PRIMARY KEY,
    party_id            TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
    place_id            TEXT,
    canonical_place_key TEXT,
    name                TEXT NOT NULL,
    region              TEXT,
    address             TEXT,
    category            TEXT NOT NULL DEFAULT '기타',
    lat                 DOUBLE PRECISION,
    lng                 DOUBLE PRECISION,
    note                TEXT,
    added_by            TEXT,
    added_by_name       TEXT,
    created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_party_places_party ON party_places(party_id, created_at);

CREATE TABLE IF NOT EXISTS party_votes (
    party_id   TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
    item_id    TEXT NOT NULL REFERENCES party_places(id) ON DELETE CASCADE,
    voter_key  TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (party_id, item_id, voter_key)
);
CREATE INDEX IF NOT EXISTS idx_party_votes_item ON party_votes(party_id, item_id);

CREATE TABLE IF NOT EXISTS place_shares (
    slug           TEXT PRIMARY KEY,
    owner_id       TEXT,
    place_id       TEXT,
    name           TEXT NOT NULL,
    region         TEXT,
    address        TEXT,
    category       TEXT NOT NULL DEFAULT '기타',
    summary        TEXT,
    tags_json      TEXT NOT NULL DEFAULT '[]',
    menus_json     TEXT NOT NULL DEFAULT '[]',
    lat            DOUBLE PRECISION,
    lng            DOUBLE PRECISION,
    note           TEXT,
    rating         INTEGER NOT NULL DEFAULT 0,
    visited        INTEGER NOT NULL DEFAULT 0,
    visit_verdict  TEXT,
    include_notes  INTEGER NOT NULL DEFAULT 0,
    include_visits INTEGER NOT NULL DEFAULT 0,
    view_count     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_place_shares_owner ON place_shares(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (follower_id, followee_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id, created_at DESC);
CREATE TABLE IF NOT EXISTS venue_cache (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    place_id    TEXT,
    payload     TEXT NOT NULL,
    fetched_at  TEXT NOT NULL,
    failed_at   TEXT,
    fail_reason TEXT
);

CREATE TABLE IF NOT EXISTS feedback (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    category    TEXT NOT NULL,
    message     TEXT NOT NULL,
    app_version TEXT,
    build       TEXT,
    platform    TEXT,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);

-- 공유·초대 웹의 관심 클릭(D-1). 개인정보 없이 (종류, 공유물, ref, 채널, 날짜)별 횟수만 센다.
CREATE TABLE IF NOT EXISTS share_interest_events (
    kind       TEXT NOT NULL,
    target     TEXT NOT NULL DEFAULT '',
    ref        TEXT NOT NULL DEFAULT '',
    channel    TEXT NOT NULL DEFAULT 'web',
    day        TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (kind, target, ref, channel, day)
);
CREATE INDEX IF NOT EXISTS idx_share_interest_day ON share_interest_events(day, kind);
"""

SAMPLE_PLACES: list[dict[str, Any]] = [
    {
        "name": "어니언 성수",
        "region": "성수동",
        "address": "서울 성동구 아차산로9길 8",
        "category": "카페",
        "menus": [
            {"name": "팡도르", "price": 7000},
            {"name": "아메리카노", "price": 6000},
        ],
        "summary": "성수동 붐비는 골목 안, 오래된 공장을 고친 카페.",
        "tags": ["데이트", "분위기", "사진맛집"],
        "note": None,
        "rating": 5,
        "status": "before",
        "lat": 37.5445,
        "lng": 127.0557,
        "coord_accuracy": "approx",
    },
    {
        "name": "익선동 온천집",
        "region": "익선동",
        "address": "서울 종로구 수표로28길 21",
        "category": "맛집",
        "menus": [
            {"name": "스키야키 정식", "price": 19000},
            {"name": "규동", "price": 12000},
        ],
        "summary": "숯불 향 가득한 스키야키, 익선동 골목의 저녁 자리.",
        "tags": ["데이트", "분위기", "노포"],
        "note": "웨이팅 30분, 오픈런 추천",
        "rating": 4,
        "status": "visited",
        "lat": 37.5745,
        "lng": 126.9897,
        "coord_accuracy": "approx",
    },
    {
        "name": "연남동 카페 노티드",
        "region": "연남동",
        "address": "서울 마포구 성미산로 161",
        "category": "카페",
        "menus": [
            {"name": "우유 생크림 도넛", "price": 4500},
            {"name": "딸기 우유", "price": 7000},
        ],
        "summary": "줄 서서 먹는 도넛, 달달한 게 땡길 때.",
        "tags": ["디저트", "데이트", "가성비"],
        "note": None,
        "rating": 4,
        "status": "visited",
        "lat": 37.5623,
        "lng": 126.9255,
        "coord_accuracy": "approx",
    },
    {
        "name": "을지로 장수맥주",
        "region": "을지로",
        "address": "서울 중구 을지로13길 21",
        "category": "술집",
        "menus": [
            {"name": "수제 맥주", "price": 9000},
            {"name": "감자튀김", "price": 8000},
        ],
        "summary": "노포 골목 안, 조용히 한 잔 하기 좋은 곳.",
        "tags": ["술집", "야식", "조용한"],
        "note": None,
        "rating": 3,
        "status": "before",
        "lat": 37.5660,
        "lng": 126.9910,
        "coord_accuracy": "approx",
    },
]


# --------------------------------------------------------------------------- #
# 정규화 키 (같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 키)
# --------------------------------------------------------------------------- #
_KAKAO_ID_PATTERNS = (
    re.compile(r"place\.map\.kakao\.com/(\d+)"),
    re.compile(r"map\.kakao\.com/(\d+)"),
)
_NAVER_ID_PATTERNS = (
    re.compile(r"map\.naver\.com/(?:p/)?(?:entry/)?place/(\d+)"),
    re.compile(r"(?:m\.)?place\.naver\.com/(?:[a-z]+/)?(\d+)"),
    re.compile(r"map\.naver\.com/.*?/place/(\d+)"),
)


def _slug(text: str | None) -> str:
    """비교용 문자열: NFKC → 소문자 → 공백·기호 제거. '어니언 성수'와 '어니언성수'를 같게 본다."""
    if not text:
        return ""
    normalized = unicodedata.normalize("NFKC", text).lower()
    kept = [ch for ch in normalized if ch.isalnum()]
    slug = "".join(kept)
    # '어니언 성수점'과 '어니언 성수'를 같은 가게로 묶는다(2글자 이하 이름은 건드리지 않는다).
    if len(slug) > 2 and slug.endswith("점"):
        slug = slug[:-1]
    return slug


def canonical_place_key(
    name: str | None,
    region: str | None = None,
    address: str | None = None,
    source_url: str | None = None,
) -> str | None:
    """장소를 가리키는 정규화 키.

    - 지도 공유 링크에 장소 id가 있으면 그 id를 그대로 쓴다: `kakao:{id}`, `naver:{id}`
    - 아니면 이름·지역으로 만든다: `norm:{이름}:{지역}` (주소는 지역이 없을 때만 보조로 쓴다)
    """
    url = (source_url or "").strip()
    if url:
        for pattern in _KAKAO_ID_PATTERNS:
            found = pattern.search(url)
            if found:
                return f"kakao:{found.group(1)}"
        for pattern in _NAVER_ID_PATTERNS:
            found = pattern.search(url)
            if found:
                return f"naver:{found.group(1)}"
    slug = _slug(name)
    if not slug:
        return None
    area = _slug(region)
    if not area and address:
        # '서울 성동구 아차산로9길 8' → '서울성동구' 정도만 지역 대용으로 쓴다.
        area = _slug(" ".join((address or "").split()[:2]))
    return f"norm:{slug}:{area}"


# --------------------------------------------------------------------------- #
# 연결/스키마
# --------------------------------------------------------------------------- #
def database_url() -> str | None:
    """`DATABASE_URL`이 PostgreSQL 형식이면 그대로 돌려준다."""
    raw = (os.environ.get("DATABASE_URL") or "").strip()
    if not raw:
        return None
    if raw.startswith(("postgres://", "postgresql://")):
        return raw
    return None


def dialect() -> str:
    return "postgres" if database_url() else "sqlite"


def db_path() -> Path:
    """환경변수로 DB 경로를 바꿀 수 있다(테스트·배포용)."""
    raw = os.environ.get("INSTA_PLACE_DB")
    return Path(raw).expanduser().resolve() if raw else DEFAULT_DB_PATH


def backend_label() -> str:
    """헬스체크에 노출할 백엔드 이름. 호스트·DB 이름은 공개하지 않는다(2차 점검 P1)."""
    return "postgres" if database_url() else "sqlite"


_PG_NAMED = re.compile(r":([a-zA-Z_][a-zA-Z0-9_]*)")


def _pg_sql(sql: str, params: Any) -> str:
    """SQLite 스타일 플레이스홀더를 psycopg 스타일로 바꾼다."""
    if isinstance(params, dict):
        return _PG_NAMED.sub(lambda match: f"%({match.group(1)})s", sql)
    return sql.replace("?", "%s")


def _pg_statements(script: str) -> list[str]:
    return [stmt.strip() for stmt in script.split(";") if stmt.strip()]


# 읽기만 하는 문장 머리(대소문자 무시). `WITH` 는 쓰기일 수도 있어 넣지 않는다(보수적).
_READ_ONLY_SQL = ("SELECT", "PRAGMA", "SHOW", "VALUES", "EXPLAIN")


def _is_write_sql(sql: str) -> bool:
    """이 문장이 데이터를 바꿀 수 있는지(모르면 쓰기로 본다).

    블록을 나갈 때 COMMIT 을 보낼지 정하는 데만 쓴다. 읽기를 쓰기로 잘못 보면 왕복이 한 번 더
    나갈 뿐이고, 쓰기를 읽기로 잘못 보면 조용한 미커밋이 생기므로 모르는 것은 쓰기로 둔다.
    """
    return not sql.lstrip().upper().startswith(_READ_ONLY_SQL)


class Connection:
    """sqlite3.Connection과 psycopg.Connection을 같은 모양으로 감싼다.

    PostgreSQL 커넥션 풀에서 빌린 연결(`pool`)은 `close()`해도 닫지 않고 풀에 돌려준다.
    요청마다 원격 DB에 TLS 핸드셰이크·SCRAM 인증을 새로 하던 비용(실서버 실측 ~845ms)을
    없애는 것이 목적이다.

    반환은 `psycopg_pool` 공식 방식을 따른다: **인자 없이 `pool.putconn(conn)`** 만 호출한다.
    (예전 코드는 `putconn(conn, discard=…)`를 썻는데 그 인자는 실제 라이브러리에 없어
    운영에서 모든 요청이 TypeError 로 500이 되었다 — 2026-12-08 수정.)
    깨진 연결은 닫아 두면 풀이 트랜잭션 상태 UNKNOWN 을 보고 버리고 새 연결을 만든다
    (psycopg_pool `_return_connection`).

    요청 스코프(`shared=True`)로 빌린 연결은 `close()`·블록 종료로 풀에 돌아가지 않는다.
    HTTP 요청 하나가 커넥션 1개를 끝까지 쓰고, 반납은 요청이 끝날 때
    `RequestScope.finish()`가 한 번만 한다(2026-12-08 2차 속도 개선).
    """

    def __init__(self, raw: Any, kind: str, pool: Any = None, *, shared: bool = False) -> None:
        self._raw = raw
        self.dialect = kind
        self._pool = pool
        # 요청 스코프 연결인지. True 면 블록이 끝나도 풀에 돌려주지 않는다.
        self._shared = shared
        # 커밋·롤백이 실패한 연결. 요청이 끝날 때 풀에 돌려주지 않고 버린다.
        self._broken = False
        # 이 체크아웃에서 **성공한** 문장 수. 첫 문장이 끊긴 연결로 실패했을 때만 재시도한다.
        self._done = 0
        # 이 연결로 아직 커밋하지 않은 쓰기가 있는지(요청 스코프에서 읽기 블록의 COMMIT 왕복을 없앤다).
        self._dirty = False

    # -- 커서 ------------------------------------------------------------- #
    def execute(self, sql: str, params: Any = ()) -> Any:
        try:
            return self._execute_once(sql, params)
        except Exception as exc:  # noqa: BLE001 - 연결이 끊겼는지 보고 한 번만 다시 시도한다.
            if not self._recoverable(sql, exc) or not self._reconnect():
                raise
            return self._execute_once(sql, params)

    def _execute_once(self, sql: str, params: Any = ()) -> Any:
        if self.dialect == "postgres":
            cursor = self._raw.execute(_pg_sql(sql, params), params or None)
        else:
            cursor = self._raw.execute(sql, params)
        self._done += 1
        if _is_write_sql(sql):
            self._dirty = True
        return cursor

    def executemany(self, sql: str, seq: Any) -> Any:
        """여러 행을 한 번에 보낸다(원격 DB 왕복을 줄인다 — 가게 자료 4줄 저장 등)."""
        rows = list(seq)
        if not rows:
            return None
        try:
            return self._executemany_once(sql, rows)
        except Exception as exc:  # noqa: BLE001 - execute 와 같은 규칙으로 한 번만 다시 시도한다.
            if not self._recoverable(sql, exc) or not self._reconnect():
                raise
            return self._executemany_once(sql, rows)

    def _executemany_once(self, sql: str, rows: list[Any]) -> Any:
        statement = _pg_sql(sql, rows[0]) if self.dialect == "postgres" else sql
        runner = getattr(self._raw, "executemany", None)
        if runner is not None:
            cursor = runner(statement, rows)
        else:
            # `executemany` 가 없는 연결(테스트 대역)은 한 줄씩 보낸다.
            cursor = None
            for row in rows:
                cursor = self._raw.execute(statement, row)
        self._done += 1
        if _is_write_sql(sql):
            self._dirty = True
        return cursor

    def _needs_commit(self) -> bool:
        """이 블록을 나가면서 COMMIT 을 **보내야 하는지**.

        요청 스코프에서는 읽기만 한 블록의 COMMIT 을 요청 끝으로 미룬다(왕복 1회 = 실서버 190ms).
        읽기 트랜잭션은 커밋할 내용이 없으므로 결과가 달라지지 않고, 쓰기가 있으면 바로 커밋한다.
        오류로 깨진 트랜잭션(INERROR/UNKNOWN)은 반드시 정리해야 하므로 커밋한다.
        """
        if not self._shared or self._dirty:
            return True
        if self.dialect == "sqlite":
            return bool(getattr(self._raw, "in_transaction", False))
        try:
            status = self._raw.info.transaction_status
        except Exception:  # noqa: BLE001 - 상태를 못 읽으면 안전하게 커밋한다.
            return True
        # 0=IDLE, 1=ACTIVE, 2=INTRANS, 3=INERROR, 4=UNKNOWN (psycopg.pq.TransactionStatus)
        return status in (3, 4)

    def _recoverable(self, sql: str, exc: Exception) -> bool:
        """끊긴 연결로 **첫 읽기**가 실패한 경우에만 다시 시도한다.

        쓰기는 첫 문장이어도 다시 보내지 않는다(서버가 이미 반영했는데 응답만 잃었을 수 있다).
        요청 중간에 끊긴 뒤의 문장도 다시 보내지 않는다 — 그 실패는 호출부가 판단한다.
        """
        if self._done or self._pool is None:
            return False
        first = sql.lstrip().upper()
        if not first.startswith(("SELECT", "PRAGMA", "SHOW", "VALUES")):
            return False
        if self.dialect == "postgres":
            try:
                import psycopg
            except ModuleNotFoundError:  # pragma: no cover - postgres 경로에는 항상 있다.
                return False
            return isinstance(exc, (psycopg.OperationalError, psycopg.InterfaceError))
        return isinstance(exc, sqlite3.OperationalError)

    def _reconnect(self) -> bool:
        """끊긴 연결을 풀에 돌려주고(풀이 버린다) 새 연결로 바꾼다."""
        pool = self._pool
        if pool is None:
            return False
        old = self._raw
        try:
            old.close()
        except Exception:  # noqa: BLE001 - 이미 닫힌 연결.
            pass
        try:
            pool.putconn(old)
            fresh = pool.getconn(timeout=_POOL_GET_TIMEOUT_SECONDS)
        except Exception:  # noqa: BLE001 - 다시 빌리지 못하면 원래 오류를 그대로 알린다.
            return False
        self._raw = fresh
        self._done = 0
        self._broken = False
        return True

    def executescript(self, script: str) -> None:
        if self.dialect == "postgres":
            for statement in _pg_statements(script):
                self._raw.execute(statement)
        else:
            self._raw.executescript(script)

    def commit(self) -> None:
        self._raw.commit()

    def rollback(self) -> None:
        self._raw.rollback()

    def close(self) -> None:
        if self._shared:
            # 요청 스코프 연결은 요청이 끝날 때 한 번만 반납한다(중간 close 는 무시).
            return
        self._release()

    def _release(self, *, discard: bool = False) -> None:
        """연결을 닫거나(SQLite) 풀에 돌려준다."""
        pool, self._pool = self._pool, None
        raw = self._raw
        if pool is None:
            raw.close()
            return
        # 빌려줄 때 '얼마나 놀았는지'로 검사 여부를 정한다(_check_connection_if_stale).
        try:
            raw._pinmap_released_at = time.monotonic()  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001 - 속성을 못 붙여도 동작에는 지장이 없다.
            pass
        if discard or bool(getattr(raw, "closed", False)) or bool(getattr(raw, "broken", False)):
            # 손상된 연결은 닫기만 한다. 풀이 반환 때 UNKNOWN 상태를 보고 새 연결로 교체한다.
            try:
                raw.close()
            except Exception:  # noqa: BLE001 - 이미 닫힌 연결.
                pass
        try:
            pool.putconn(raw)
        except Exception:  # noqa: BLE001 - 풀 반납 실패가 요청 결과를 뒤집지 않게 한다.
            try:
                raw.close()
            except Exception:  # noqa: BLE001 - 이미 닫힌 연결.
                pass

    # -- 트랜잭션 --------------------------------------------------------- #
    def __enter__(self) -> Connection:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if exc_type is None and not self._needs_commit():
            # 읽기만 한 블록(요청 스코프): 요청이 끝날 때 한 번만 커밋한다.
            return
        try:
            if exc_type is None:
                self._raw.commit()
                self._dirty = False
            else:
                self._raw.rollback()
                self._dirty = False
        except Exception:
            # 커밋·롤백이 실패한 연결은 풀에 남기지 않는다(다음 요청이 같은 오류를 맞지 않게).
            self._broken = True
            if not self._shared:
                self._release(discard=True)
            raise
        if not self._shared:
            self._release()

    def _finish_scope(self, *, failed: bool) -> None:
        """요청 스코프 연결의 마무리: 남은 트랜잭션을 정리하고 **한 번만** 풀에 반납한다."""
        try:
            if failed:
                self._raw.rollback()
            else:
                self._raw.commit()
            self._dirty = False
        except Exception:  # noqa: BLE001 - 요청이 이미 실패했다면 반납만 제대로 하면 된다.
            self._broken = True
        finally:
            self._shared = False
            self._release(discard=self._broken)


# --------------------------------------------------------------------------- #
# PostgreSQL 커넥션 풀
# --------------------------------------------------------------------------- #
# 요청마다 `psycopg.connect`로 원격 Supabase(서울)에 새로 붙던 것을 풀로 바꾼다.
# `psycopg_pool`이 설치되지 않은 환경(테스트·SQLite)은 예전처럼 그때그때 연결한다.
_POOL_LOCK = threading.Lock()
_POOL: Any = None
_POOL_URL: str | None = None
_POOL_ERROR_AT = 0.0
# 풀에서 빌리는 데 기다릴 최대 시간(초). 넘으면 새 연결을 더 열지 않고 실패로 알린다.
_POOL_GET_TIMEOUT_SECONDS = float(os.getenv("PINMAP_DB_POOL_GET_TIMEOUT_SECONDS", "5") or 5)
# 빌려줄 연결을 검사(SELECT 1)할 유휴 시간(초). 이보다 최근에 쓴 연결은 그대로 넘긴다.
_POOL_STALE_CHECK_SECONDS = float(os.getenv("PINMAP_DB_POOL_STALE_CHECK_SECONDS", "30") or 30)
# 풀을 못 만들었을 때 다시 시도하기까지 쉬는 시간(초).
_POOL_ERROR_RETRY_SECONDS = 30.0
# 직접 연결(풀이 없거나 고장 났을 때)의 연결 타임아웃(libpq connect_timeout).
_CONNECT_TIMEOUT_SECONDS = 10
# psycopg_pool 이 없는 환경(최소 설치)에서만 쓰는 동시 직접 연결 상한.
_DIRECT_MAX_CONCURRENT = 4
_DIRECT_SLOTS = threading.BoundedSemaphore(_DIRECT_MAX_CONCURRENT)


class DatabaseBusy(RuntimeError):
    """DB 연결이 잠시 모자란 상태. 새 연결을 더 만들지 않고 요청을 실패시킨다(503)."""


class _DirectSlot:
    """풀이 없을 때 쓴 직접 연결의 자리를 돌려준다(닫기 + 동시 연결 상한 해제)."""

    def putconn(self, raw: Any) -> None:
        try:
            raw.close()
        except Exception:  # noqa: BLE001 - 이미 닫힌 연결.
            pass
        finally:
            _DIRECT_SLOTS.release()

LOGGER = logging.getLogger(__name__)


def _env_int(name: str, default: int) -> int:
    try:
        value = int((os.environ.get(name) or "").strip())
    except ValueError:
        return default
    return value if value > 0 else default


def _analysis_worker_count() -> int:
    """`PLACE_ANALYSIS_WORKERS`(기본 3, 최소 1). 풀 크기 기본값을 정할 때만 쓴다."""
    try:
        value = int((os.environ.get("PLACE_ANALYSIS_WORKERS") or "3").strip())
    except ValueError:
        value = 3
    return max(1, min(16, value))


def _default_pool_max_size() -> int:
    """기본 풀 상한. 분석 워커가 동시에 써도 HTTP 요청 자리가 남게 둔다.

    외부 호출 동안 요청 스코프 연결을 돌려주므로 워커가 오래 붙잡지는 않지만, 점유·결과 저장이
    겹칠 수 있어 `워커 수 + 4`(최소 8, 최대 16)를 쓴다. `PINMAP_DB_POOL_MAX_SIZE`로 덮어쓴다.
    """
    return max(8, min(16, _analysis_worker_count() + 4))


def _check_connection_if_stale(raw: Any) -> None:
    """빌려줄 연결이 **오래 놀았을 때만** 살아 있는지 확인한다.

    `psycopg_pool` 기본 `check_connection` 은 체크아웃마다 `SELECT 1` 을 보낸다. Render(싱가포르)와
    Supabase(서울) 사이에서는 그 빈 쿼리 한 번이 **왕복 1회(실서버 190ms)** 라, 요청마다 붙던
    비용이 컸다. 최근에 쓴 연결은 검사 없이 그대로 넘겨 웜 요청의 추가 왕복을 0회로 두고,
    `_POOL_STALE_CHECK_SECONDS`(기본 30초)보다 오래 놀았거나 한 번도 쓴 적 없는 연결만 검사해
    서버·네트워크가 끊은 연결을 걸러 낸다(검사에 실패하면 풀이 버리고 새로 연다).
    """
    released = getattr(raw, "_pinmap_released_at", None)
    if released is not None and time.monotonic() - released < _POOL_STALE_CHECK_SECONDS:
        return
    from psycopg_pool import ConnectionPool

    ConnectionPool.check_connection(raw)


def _prepare_threshold() -> int | None:
    """자동 prepared statement 임계값(psycopg 기본 5). `PINMAP_DB_PREPARE_THRESHOLD=off` 면 끈다.

    PgBouncer 트랜잭션 모드처럼 세션 상태가 유지되지 않는 풀러를 쓰면 prepared statement
    이름이 엇갈릴 수 있어 끄고 쓰는 편이 안전하다. 테스트(PGlite)도 이 값을 `off`로 둔다.
    """
    raw = (os.environ.get("PINMAP_DB_PREPARE_THRESHOLD") or "").strip().lower()
    if not raw:
        return 5
    if raw in {"off", "none", "disable", "disabled"}:
        return None
    try:
        value = int(raw)
    except ValueError:
        return 5
    return value if value >= 0 else None


def _get_pool(url: str) -> Any:
    """이 URL용 커넥션 풀(없으면 만들고, 못 만들면 None → 제한된 직접 연결)."""
    global _POOL, _POOL_URL, _POOL_ERROR_AT
    with _POOL_LOCK:
        if _POOL is not None and _POOL_URL == url:
            return _POOL
        if _POOL is not None:
            _close_pool_locked()
        if time.monotonic() - _POOL_ERROR_AT < _POOL_ERROR_RETRY_SECONDS:
            # 방금 풀을 못 만들었다. 요청마다 다시 시도해 느려지지 않게 잠시 쉰다.
            return None
        try:
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool
        except ImportError:  # psycopg_pool 미설치(최소 설치) 또는 설치 손상
            return None
        try:
            pool = ConnectionPool(
                conninfo=url,
                min_size=_env_int("PINMAP_DB_POOL_MIN_SIZE", 1),
                max_size=_env_int("PINMAP_DB_POOL_MAX_SIZE", _default_pool_max_size()),
                # 놀고 있는 연결은 몇 분 뒤 닫아 DB 쪽 유휴 정리와 부딪히지 않게 한다.
                max_idle=float(_env_int("PINMAP_DB_POOL_MAX_IDLE_SECONDS", 180)),
                # 풀에서 빌리는 데 기다릴 최대 시간(요청 하나가 오래 붙잡히지 않게).
                timeout=_POOL_GET_TIMEOUT_SECONDS,
                # 빌려줄 때 살아 있는지 확인한다. 단, **오래 놀았을 때만** 검사해
                # 웜 요청의 추가 왕복(SELECT 1, 실서버 190ms)을 없앤다.
                check=_check_connection_if_stale,
                kwargs={"row_factory": dict_row, "prepare_threshold": _prepare_threshold()},
                name="pinmap-db-pool",
                open=True,
            )
        except Exception:  # noqa: BLE001 - 풀을 못 만들면 직접 연결로 계속 동작한다.
            _POOL_ERROR_AT = time.monotonic()
            LOGGER.warning("db pool creation failed; using direct connections", exc_info=True)
            return None
        _POOL, _POOL_URL = pool, url
        return pool


def _close_pool_locked() -> None:
    global _POOL, _POOL_URL
    pool, _POOL, _POOL_URL = _POOL, None, None
    if pool is not None:
        try:
            pool.close()
        except Exception:  # noqa: BLE001 - 종료 중 풀 정리 실패는 무시한다.
            pass


def close_pool() -> None:
    """앱 종료 시 풀의 연결을 모두 닫는다(lifespan 종료)."""
    with _POOL_LOCK:
        _close_pool_locked()


def pool_status() -> dict[str, Any]:
    """지금 연결이 풀에서 나오는지(진단용·비밀 없음). `GET /api/health?db=1` 이 쓴다."""
    pool = _POOL
    if pool is None:
        return {"mode": "direct", "min_size": None, "max_size": None, "size": 0, "available": 0}
    try:
        stats = pool.get_stats()
    except Exception:  # noqa: BLE001 - 통계를 못 읽어도 상태는 알려 준다.
        stats = {}
    return {
        "mode": "pool",
        "min_size": pool.min_size,
        "max_size": pool.max_size,
        "size": int(stats.get("pool_size") or 0),
        "available": int(stats.get("pool_available") or 0),
    }


_LAST_POOL_WARNING = 0.0


def _warn_pool_failure(exc: Exception) -> None:
    """풀 사용 실패를 60초에 한 번만 남긴다(로그가 요쳥마다 부풀지 않게)."""
    global _LAST_POOL_WARNING
    now = time.monotonic()
    if now - _LAST_POOL_WARNING < 60:
        return
    _LAST_POOL_WARNING = now
    LOGGER.warning("db pool checkout failed; falling back to a direct connection: %r", exc)


# HTTP 요청 하나가 빌린 커넥션 1개를 끝까지 재사용하는 자리. 요청 밖에서는 None(기존 동작).
_REQUEST_SCOPE: contextvars.ContextVar[Any] = contextvars.ContextVar("pinmap_request_scope", default=None)


class RequestScope:
    """한 HTTP 요청 안의 DB 사용을 커넥션 하나로 묶는다.

    - 첫 `get_conn()` 에서 **한 번만** 풀에서 빌리고, 그 뒤 요청 안의 모든 블록이 같은 연결을 쓴다.
      (`/api/auth/me` 3회, `GET /api/places` 4회, `POST /api/places` 4회 → 모두 1회)
    - 각 `with get_conn()` 블록의 커밋·예외 롤백은 그대로 유지된다(공유 연결이라
      아직 커밋 안 한 변경이 롤백될 수 있다는 점만 다르다).
    - 요청이 끝나면 `finish()` 가 남은 트랜잭션을 정리하고 풀에 **한 번만** 반납한다.
    """

    def __init__(self) -> None:
        self._conn: Connection | None = None
        self._lock = threading.Lock()
        # 요청이 끝났는지. **응답 뒤에 도는 백그라운드 작업(FastAPI BackgroundTasks)** 은 요청
        # 문맥을 물려받아 이 객체를 계속 보는데, 이미 반납한 연결을 다시 빌리면(shared) 아무도
        # 반납하지 않아 풀 연결이 하나씩 새어 나간다(2026-12-13 실서버 5개 소진 → 전면 503).
        self.closed = False

    def connection(self) -> Connection:
        conn = self._conn
        if conn is not None:
            return conn
        with self._lock:
            if self._conn is None:
                self._conn = _open_conn(shared=True)
            return self._conn

    def release(self) -> bool:
        """요청을 끝내지 않고 빌린 연결을 풀에 돌려준다(긴 외부 호출 동안 점유하지 않게).

        돌려준 뒤에는 `_conn` 이 비므로 다음 `get_conn()` 이 새 연결을 빌려 이 요청에 다시 담는다.
        돌려줄 연결이 없으면 `False`.
        """
        with self._lock:
            conn, self._conn = self._conn, None
        if conn is None:
            return False
        conn._finish_scope(failed=False)
        return True

    def finish(self, *, failed: bool = False) -> None:
        with self._lock:
            self.closed = True
            conn, self._conn = self._conn, None
        if conn is not None:
            conn._finish_scope(failed=failed)


def release_request_connection() -> bool:
    """요청 스코프가 쥔 DB 연결을 지금 풀에 돌려준다. 연결을 돌려줬으면 `True`.

    OpenAI·카카오·네이버처럼 오래 걸리는 외부 호출 앞에서 부른다. 요청 밖(워커·백그라운드)이나
    이미 반납한 요청에서는 아무 일도 하지 않는다.
    """
    scope = _REQUEST_SCOPE.get()
    if scope is None or scope.closed:
        return False
    return scope.release()


@contextlib.contextmanager
def without_request_connection() -> Any:
    """블록 앞뒤로 요청 스코프 연결을 반납한다(외부 호출은 커넥션을 점유하지 않는다).

    블록 안에서 DB를 다시 쓰면(예: AI 한도 차감, 캐시 저장) `get_conn()` 이 새 연결을 빌려 요청
    스코프에 다시 담는다. 그래서 블록을 나갈 때도 한 번 더 돌려줘, 블록이 끝난 뒤 이어지는
    외부 호출 대기 동안 연결이 남지 않게 한다.
    """
    release_request_connection()
    try:
        yield
    finally:
        release_request_connection()


def open_request_scope() -> Any:
    """미들웨어가 요청 시작에 부른다. 돌려받은 토큰을 `close_request_scope` 에 넘긴다."""
    return _REQUEST_SCOPE.set(RequestScope())


def close_request_scope(token: Any, *, failed: bool = False) -> None:
    """요청이 끝났다: 커밋(실패한 요청은 롤백)하고 연결을 한 번만 돌려준다."""
    scope = _REQUEST_SCOPE.get()
    try:
        if scope is not None:
            scope.finish(failed=failed)
    finally:
        _REQUEST_SCOPE.reset(token)


@contextlib.contextmanager
def request_scope() -> Any:
    """HTTP 요청과 같은 스코프를 감싸는 컨텍스트(테스트·스크립트용)."""
    token = open_request_scope()
    failed = False
    try:
        yield _REQUEST_SCOPE.get()
    except BaseException:
        failed = True
        raise
    finally:
        close_request_scope(token, failed=failed)


def get_conn() -> Connection:
    """이 요청이 쓸 연결. **HTTP 요청 안에서는 같은 연결 1개를 끝까지 재사용한다.**

    예전에는 `/api/auth/me`·`GET /api/places`·`POST /api/places` 같은 한 요청이 `get_conn()` 을
    3~5번 부를 때마다 풀 체크아웃·커밋·반납이 반복됐다(원격 DB라 체크아웃마다 왕복 비용).
    요청 밖(백그라운드 워커·`init_db`·테스트)에서는 예전처럼 부를 때마다 독립 연결을 준다.
    """
    scope = _REQUEST_SCOPE.get()
    # 이미 끝난 요청의 문맥(응답 뒤 백그라운드 작업)에서는 요청 스코프를 쓰지 않는다 —
    # 쓰면 반납되지 않는 연결이 새어 나간다. 그때는 예전처럼 블록마다 독립 연결을 쓴다.
    if scope is not None and not scope.closed:
        return scope.connection()
    return _open_conn()


def _open_conn(*, shared: bool = False) -> Connection:
    url = database_url()
    if url:
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ModuleNotFoundError as exc:  # pragma: no cover - 배포 환경 안내용
            raise RuntimeError(
                "DATABASE_URL이 설정되었지만 psycopg가 없습니다. "
                "`pip install -r requirements-postgres.txt`로 설치해 주세요."
            ) from exc
        pool = _get_pool(url)
        if pool is not None:
            try:
                from psycopg_pool import PoolTimeout
            except ImportError:  # pragma: no cover - 풀이 있으면 항상 있다.
                PoolTimeout = ()  # type: ignore[assignment]
            try:
                # 풀에 자리가 없으면 기다린다(기본 5초). 넘으면 **새 연결을 열지 않고** 실패한다.
                return Connection(
                    pool.getconn(timeout=_POOL_GET_TIMEOUT_SECONDS), "postgres", pool, shared=shared
                )
            except PoolTimeout as exc:
                LOGGER.warning("db pool exhausted; rejecting the request instead of opening more connections")
                raise DatabaseBusy("지금 접속이 몰려 잠시 기다려야 해요. 잠시 뒤 다시 시도해 주세요.") from exc
            except Exception as exc:  # noqa: BLE001 - 풀 자체 고장이면 제한된 직접 연결로만 물러선다.
                _warn_pool_failure(exc)
        # psycopg_pool 이 없는 환경: 동시에 여는 직접 연결 수를 상한 안에서만 허용한다.
        if not _DIRECT_SLOTS.acquire(blocking=False):
            raise DatabaseBusy("지금 접속이 몰려 잠시 기다려야 해요.잠시 뒤 다시 시도해 주세요.")
        try:
            raw = psycopg.connect(
                url,
                row_factory=dict_row,
                connect_timeout=_CONNECT_TIMEOUT_SECONDS,
                prepare_threshold=_prepare_threshold(),
            )
        except Exception:
            _DIRECT_SLOTS.release()
            raise
        return Connection(raw, "postgres", _DirectSlot(), shared=shared)

    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    # 요청 스코프 연결은 스레드풀 작업 스레드에서 만들어져 요청이 끝날 때 이벤트 루프
    # 스레드(미들웨어)에서 반납된다. 한 요청 안에서는 항상 순서대로 쓰이므로
    # `check_same_thread=False` 로 두어도 안전하다(SQLite 기본 fmutex 로 문장 단위 직렬화).
    raw = sqlite3.connect(str(path), timeout=10, check_same_thread=not shared)
    raw.row_factory = sqlite3.Row
    return Connection(raw, "sqlite", shared=shared)


def _existing_columns(conn: Connection, table: str) -> set[str] | None:
    """테이블의 현재 컬럼. 정보 스키마를 읽을 수 없는 환경(테스트 shim)은 `None`."""
    if conn.dialect == "postgres":
        try:
            rows = conn.execute(
                "SELECT column_name FROM information_schema.columns WHERE table_name = ?", (table,)
            ).fetchall()
        except Exception:  # 정보 스키마가 없는 드라이버 대역 — 새 스키마로 이미 만들어진 상태다.
            return None
        return {row["column_name"] for row in rows}
    return {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def _migrate(conn: Connection) -> None:
    """기존 테이블에 나중에 추가된 컬럼을 채운다(SQLite·PostgreSQL 공통)."""
    existing_places = _existing_columns(conn, "places")
    if existing_places is not None:
        for column, ddl in COLUMN_MIGRATIONS.items():
            if column not in existing_places:
                conn.execute(f"ALTER TABLE places ADD COLUMN {column} {ddl}")

        visit_columns = {
            "visited": "BOOLEAN NOT NULL DEFAULT FALSE" if conn.dialect == "postgres"
            else "INTEGER NOT NULL DEFAULT 0",
            "visited_at": "TEXT",
            "visit_verdict": "TEXT",
            "visit_note": "TEXT",
        }
        for column, ddl in visit_columns.items():
            if column not in existing_places:
                guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
                conn.execute(f"ALTER TABLE places ADD COLUMN{guard} {column} {ddl}")
        conn.execute(
            "UPDATE places SET visited = TRUE, visited_at = COALESCE(visited_at, updated_at, created_at) "
            "WHERE status = 'visited' AND NOT visited"
        )

    existing_users = _existing_columns(conn, "users")
    if existing_users is not None:
        for column, ddl in USER_COLUMN_MIGRATIONS.items():
            if column not in existing_users:
                guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
                conn.execute(f"ALTER TABLE users ADD COLUMN{guard} {column} {ddl[conn.dialect]}")

    existing_collections = _existing_columns(conn, "collections")
    if existing_collections is not None:
        for column, ddl in COLLECTION_COLUMN_MIGRATIONS.items():
            if column not in existing_collections:
                conn.execute(f"ALTER TABLE collections ADD COLUMN {column} {ddl[conn.dialect]}")

    existing_shared = _existing_columns(conn, "shared_collections")
    if existing_shared is not None:
        for column, ddl in SHARED_COLLECTION_COLUMN_MIGRATIONS.items():
            if column not in existing_shared:
                conn.execute(f"ALTER TABLE shared_collections ADD COLUMN {column} {ddl[conn.dialect]}")

    existing_comments = _existing_columns(conn, "pin_comments")
    if existing_comments is not None:
        for column, ddl in PIN_COMMENT_COLUMN_MIGRATIONS.items():
            if column not in existing_comments:
                conn.execute(f"ALTER TABLE pin_comments ADD COLUMN {column} {ddl[conn.dialect]}")

    existing_photos = _existing_columns(conn, "place_photos")
    if existing_photos is not None:
        for column, ddl in PHOTO_COLUMN_MIGRATIONS.items():
            if column not in existing_photos:
                conn.execute(f"ALTER TABLE place_photos ADD COLUMN {column} {ddl[conn.dialect]}")
        # kind 컬럼을 쓰는 인덱스는 컬럼 마이그레이션 **뒤에** 만든다(기존 DB에서 실패하지 않게).
        conn.execute("CREATE INDEX IF NOT EXISTS idx_photos_kind ON place_photos(place_id, kind, created_at)")

    existing_ai = _existing_columns(conn, "ai_daily_usage")
    if existing_ai is not None:
        for column, ddl in AI_DAILY_COLUMN_MIGRATIONS.items():
            if column not in existing_ai:
                conn.execute(f"ALTER TABLE ai_daily_usage ADD COLUMN {column} {ddl}")

    existing_parties = _existing_columns(conn, "parties")
    if existing_parties is not None:
        for column, ddl in PARTY_COLUMN_MIGRATIONS.items():
            if column not in existing_parties:
                conn.execute(f"ALTER TABLE parties ADD COLUMN {column} {ddl[conn.dialect]}")


def _migrate_categories(conn: Connection) -> None:
    """예전 5종 카테고리(식당·디저트·바)를 새 6종(맛집·카페·술집)으로 옮긴다.

    저장된 값은 그대로 두고 화면에서만 바꾸면 필터가 빗나간다. 그래서 DB 값을 직접 고친다.
    """
    for old, new in CATEGORY_ALIASES.items():
        conn.execute("UPDATE places SET category = ? WHERE category = ?", (new, old))


def _reclassify_venue_places(conn: Connection) -> None:
    """`기타`로 저장된 장소를 지금의 업종 접기 규칙으로 다시 분류한다.

    지도 핀으로 담은 가게는 `sub_category`(공공 상가데이터 `상권업종소분류명`, 예:
    `백반/한정식`)로 카테고리를 정한다. 예전에는 `백반/한정식`이 `기타`로 접혔고, 앱은
    `맛집·카페·술집`일 때만 네이버 메뉴를 물어보므로 그 가게의 메뉴가 늘 비어 보였다
    (2026-12-13 `운탄 중리점`). 업종을 다시 접어 `기타`가 아니면 카테고리를 고친다.

    이미 `기타`이고 다시 접어도 `기타`인 행(진짜 기타·병원 등)은 그대로 둔다. 고친 행은
    카테고리가 `기타`가 아니게 되므로 다음 시작에는 대상이 아니다(멱등).
    """
    rows = conn.execute(
        "SELECT id, sub_category FROM places "
        "WHERE category = '기타' AND sub_category IS NOT NULL AND sub_category <> ''"
    ).fetchall()
    for row in rows:
        group = group_from_category(row["sub_category"])
        if group != "기타":
            conn.execute("UPDATE places SET category = ? WHERE id = ?", (group, row["id"]))


def _backfill_canonical_keys(conn: Connection) -> None:
    """기존 행(마이그레이션 전에 저장된 장소)에 정규화 키를 채운다."""
    rows = conn.execute(
        "SELECT id, name, region, address, source_url FROM places WHERE canonical_place_key IS NULL"
    ).fetchall()
    for row in rows:
        key = canonical_place_key(row["name"], row["region"], row["address"], row["source_url"])
        if key:
            conn.execute("UPDATE places SET canonical_place_key = ? WHERE id = ?", (key, row["id"]))


def init_db(seed: bool = True) -> None:
    global _CACHE_TABLE_READY
    with get_conn() as conn:
        conn.executescript(POSTGRES_SCHEMA if conn.dialect == "postgres" else SCHEMA_TABLES)
        if conn.dialect == "postgres":
            # 기존 users 에 없던 추천코드 컬럼을 먼저 채운 뒤에야 그 컬럼의 인덱스를 만들 수 있다.
            _migrate(conn)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code)")
        else:
            conn.executescript(CACHE_SCHEMA)
            _migrate(conn)
            conn.executescript(SCHEMA_INDEXES)
        _migrate_categories(conn)
        _reclassify_venue_places(conn)
        _backfill_canonical_keys(conn)
        _init_analysis_jobs(conn)
        if seed:
            count = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]
            if count == 0:
                for sample in SAMPLE_PLACES:
                    _insert(conn, {**sample, "is_sample": 1}, commit=False)
    # 지오코딩 캐시 테이블은 시작할 때 이미 만들었다. 아래 ensure_cache_table()이 매 호출마다
    # `CREATE TABLE IF NOT EXISTS`를 새 연결로 돌리지 않게 여기서 표시해 둔다.
    _CACHE_TABLE_READY = _cache_scope()


_CACHE_TABLE_READY: str | None = None


def _cache_scope() -> str:
    """캐시 테이블을 보장한 DB의 식별자(테스트가 DB를 바꾸면 다시 만든다)."""
    return database_url() or str(db_path())


def ensure_cache_table() -> None:
    """지오코딩·가게 자료 캐시 테이블을 보장한다(프로세스당 DB별 한 번만 실행).

    `init_db` 없이 지오코딩 캐시만 쓰는 경로(단위 테스트)를 위한 보장이다. 예전에는
    캐시 조회·저장 때마다 `CREATE TABLE IF NOT EXISTS`를 새 연결로 돌려 추출 1건에
    원격 접속이 수회 더 붙었다.
    """
    global _CACHE_TABLE_READY
    scope = _cache_scope()
    if _CACHE_TABLE_READY == scope:
        return
    with get_conn() as conn:
        if conn.dialect == "postgres":
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS geocode_cache (
                    key TEXT PRIMARY KEY, provider TEXT NOT NULL, query TEXT NOT NULL,
                    payload TEXT NOT NULL, fetched_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS venue_cache (
                    key TEXT PRIMARY KEY, source TEXT NOT NULL, place_id TEXT, payload TEXT NOT NULL,
                    fetched_at TEXT NOT NULL, failed_at TEXT, fail_reason TEXT
                )
                """
            )
        else:
            conn.executescript(CACHE_SCHEMA)
            conn.executescript(VENUE_CACHE_SCHEMA)
    _CACHE_TABLE_READY = scope


def geocode_cache_get(key: str) -> dict[str, Any] | None:
    ensure_cache_table()
    with get_conn() as conn:
        row = conn.execute("SELECT key, provider, query, payload, fetched_at FROM geocode_cache WHERE key = ?", (key,)).fetchone()
    return dict(row) if row else None


def geocode_cache_put(key: str, provider: str, query: str, payload: str) -> None:
    ensure_cache_table()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO geocode_cache (key, provider, query, payload, fetched_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                provider = excluded.provider,
                query = excluded.query,
                payload = excluded.payload,
                fetched_at = excluded.fetched_at
            """,
            (key, provider, query, payload, _now()),
        )
        conn.commit()


def geocode_cache_clear() -> int:
    ensure_cache_table()
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM geocode_cache")
        conn.commit()
        return cur.rowcount


# --------------------------------------------------------------------------- #
# 가게 자료 캐시(네이버 플레이스): 사진·메뉴 14일, 영업시간 1일, 매칭 실패 10분·차단 6시간
# --------------------------------------------------------------------------- #
# `key`는 `{정규화 장소 키}:{구역}`이다(예: `naver:16054749:photos`). 구역마다 TTL이 달라
# 한 줄에 한 구역만 담는다. 실패는 `failed_at`에 남겨 다시 부르지 않을 기간을 정한다
# (매칭 실패 10분, 429·차단 6시간 — `venue_cache_cooling_down`).
VENUE_CACHE_TTL_SECONDS = {"photos": 14 * 24 * 60 * 60, "menus": 14 * 24 * 60 * 60, "hours": 24 * 60 * 60}
# 429·차단은 같은 IP를 더 두드리지 않도록 길게(6시간) 잠근다.
VENUE_CACHE_FAIL_COOLDOWN_SECONDS = 6 * 60 * 60
# 매칭 실패(`no_match`·`ambiguous_match`·`no_road_address` 등)는 10분만 막는다. 표기 차이·
# 일시 장애로 한 번 빚나간 가게가 길게 묶이면 앱에서는 그동안 계속 빈 카드다(예전 30분).
VENUE_CACHE_MATCH_FAIL_COOLDOWN_SECONDS = 10 * 60
VENUE_CACHE_LONG_FAIL_REASONS = frozenset({"throttled", "blocked"})
VENUE_CACHE_SECTIONS = ("photos", "menus", "hours")


def venue_cache_key(place: dict[str, Any], section: str) -> str:
    """장소와 구역 → 캐시 키. 정규화 키가 없으면 장소 id로 대신한다."""
    canonical = place.get("canonical_place_key") or canonical_place_key(
        place.get("name"), place.get("region"), place.get("address"), place.get("source_url"),
    )
    base = canonical or f"place:{place.get('id') or ''}"
    return f"{base}:{section}"


def _cache_age_seconds(value: object) -> float | None:
    if not isinstance(value, str):
        return None
    try:
        seen = datetime.fromisoformat(value)
    except ValueError:
        return None
    if seen.tzinfo is None:
        seen = seen.replace(tzinfo=KST)
    return (datetime.now(KST) - seen).total_seconds()


# 같은 가게의 사진·메뉴·영업시간은 상세 화면이 동시에(그리고 앱이 프리페치로 연달아) 부른다.
# 서버(싱가포르)와 DB(서울)가 멀어 한 번 질의에 ~190ms 가 걸리는데, 구역 3개를 매번 DB에서
# 읽으면 **히트인데도 0.9초**(2026-12-13 실서버 실측)가 걸렸다. 그래서 방금 읽은 줄을 프로세스
# 메모리에 잠깐(기본 60초) 담아 두고, 그 사이 같은 가게는 DB를 다시 읽지 않는다.
# 담아 둔 자료를 바꾸는 경로(put·fail·clear)는 메모리도 같이 지운다.
VENUE_CACHE_MEMO_SECONDS = 60.0
_VENUE_CACHE_MEMO_MAX = 512
_venue_cache_memo: dict[str, tuple[float, dict[str, Any]]] = {}
_venue_cache_memo_lock = threading.Lock()


def _venue_memo_seconds() -> float:
    """메모리 캐시 유지 시간(초). `0`이면 끈다(테스트는 끄고 돈다)."""
    raw = os.environ.get("PINMAP_VENUE_MEMO_SECONDS")
    if raw is None or not raw.strip():
        return VENUE_CACHE_MEMO_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return VENUE_CACHE_MEMO_SECONDS


def _venue_memo_get(key: str) -> dict[str, Any] | None:
    ttl = _venue_memo_seconds()
    if ttl <= 0:
        return None
    with _venue_cache_memo_lock:
        item = _venue_cache_memo.get(key)
        if item is None:
            return None
        stored_at, row = item
        if time.monotonic() - stored_at > ttl:
            _venue_cache_memo.pop(key, None)
            return None
        return row


def _venue_memo_put(key: str, row: dict[str, Any]) -> None:
    if _venue_memo_seconds() <= 0 or not row.get("payload"):
        return
    with _venue_cache_memo_lock:
        if len(_venue_cache_memo) >= _VENUE_CACHE_MEMO_MAX and key not in _venue_cache_memo:
            # 가장 오래 담아 둔 것부터 버린다(메모리 상한).
            for name in list(_venue_cache_memo)[: _VENUE_CACHE_MEMO_MAX // 4]:
                _venue_cache_memo.pop(name, None)
        _venue_cache_memo[key] = (time.monotonic(), row)


def _venue_memo_drop(*keys: str) -> None:
    if not keys:
        return
    with _venue_cache_memo_lock:
        for key in keys:
            _venue_cache_memo.pop(key, None)


def reset_venue_cache_memo() -> None:
    """메모리에 담아 둔 가게 자료를 비운다(테스트·점검용)."""
    with _venue_cache_memo_lock:
        _venue_cache_memo.clear()


def _venue_row_fresh(row: dict[str, Any], ttl_seconds: int | None) -> bool:
    if ttl_seconds is None:
        return True
    age = _cache_age_seconds(row.get("fetched_at"))
    return age is not None and age <= ttl_seconds


def venue_cache_get(key: str, ttl_seconds: int | None = None) -> dict[str, Any] | None:
    """캐시 한 줄. `ttl_seconds`를 주면 그보다 오래된 행은 없는 것으로 본다(행은 남긴다)."""
    result = _venue_memo_get(key)
    if result is None:
        ensure_cache_table()
        with get_conn() as conn:
            row = conn.execute(
                "SELECT key, source, place_id, payload, fetched_at, failed_at, fail_reason FROM venue_cache WHERE key = ?",
                (key,),
            ).fetchone()
        if not row:
            return None
        result = dict(row)
        _venue_memo_put(key, result)
    return result if _venue_row_fresh(result, ttl_seconds) else None


def venue_cache_get_many(keys: dict[str, int]) -> dict[str, dict[str, Any]]:
    """구역 여러 개를 **한 번의 질의**로 읽는다(`keys`는 `{키: TTL 초}`).

    상세 화면은 사진·메뉴·영업시간을 동시에 부르고, 앱은 저장한 가게를 프리페치한다.
    구역마다 `venue_cache_get`을 부르면 왕복이 3번이라 히트인데도 0.9초가 걸렸다.
    없는 구역·TTL이 지난 구역·`failed_at`만 남은 구역은 결과에서 뺀다(메모리 캐시 우선).
    """
    if not keys:
        return {}
    found: dict[str, dict[str, Any]] = {}
    missing: list[str] = []
    for key in keys:
        row = _venue_memo_get(key)
        if row is None:
            missing.append(key)
        elif _venue_row_fresh(row, keys[key]):
            found[key] = row
    if missing:
        ensure_cache_table()
        placeholders = ", ".join("?" for _ in missing)
        with get_conn() as conn:
            rows = conn.execute(
                f"SELECT key, source, place_id, payload, fetched_at, failed_at, fail_reason FROM venue_cache WHERE key IN ({placeholders})",
                tuple(missing),
            ).fetchall()
        for row in rows:
            item = dict(row)
            if not _venue_row_fresh(item, keys.get(item["key"])):
                continue
            _venue_memo_put(item["key"], item)
            if item.get("payload"):
                found[item["key"]] = item
    return found


_VENUE_CACHE_UPSERT = """
    INSERT INTO venue_cache (key, source, place_id, payload, fetched_at, failed_at, fail_reason)
    VALUES (?, ?, ?, ?, ?, NULL, NULL)
    ON CONFLICT(key) DO UPDATE SET
        source = excluded.source,
        place_id = excluded.place_id,
        payload = excluded.payload,
        fetched_at = excluded.fetched_at,
        failed_at = NULL,
        fail_reason = NULL
    """


def venue_cache_put(key: str, source: str, place_id: str | None, payload: str) -> None:
    """자료를 담는다. 이전 실패 기록은 지운다(같은 가게를 쿨다운 동안 막아 두지 않게)."""
    venue_cache_put_many([(key, source, place_id, payload)])


def venue_cache_put_many(entries: Iterable[tuple[str, str, str | None, str]]) -> None:
    """여러 구역을 **한 번의 왕복**으로 담는다.

    가게 한 곳을 선반입하면 사진·메뉴·영업시간(+사진 별칭) 4줄을 쓰는데, 줄마다 따로 커밋하면
    원격 DB(서울) 왕복이 4번이었다. 상세 화면이 이 저장을 기다리는 동안 잠금도 오래 잡혔다.
    """
    rows = list(entries)
    if not rows:
        return
    ensure_cache_table()
    fetched_at = _now()
    with get_conn() as conn:
        conn.executemany(
            _VENUE_CACHE_UPSERT,
            [(key, source, place_id, payload, fetched_at) for key, source, place_id, payload in rows],
        )
        conn.commit()
    # DB에 담긴 뒤에 메모리에도 담는다(쓰기가 실패한 줄을 메모리에서 먼저 보여 주지 않게).
    for key, source, place_id, payload in rows:
        _venue_memo_put(key, {
            "key": key, "source": source, "place_id": place_id, "payload": payload,
            "fetched_at": fetched_at, "failed_at": None, "fail_reason": None,
        })


def venue_cache_fail(key: str, source: str, reason: str) -> None:
    """제공처가 답하지 못했다. 담아 둔 자료는 지우지 않고 실패 시각만 남긴다."""
    ensure_cache_table()
    _venue_memo_drop(key)
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO venue_cache (key, source, place_id, payload, fetched_at, failed_at, fail_reason)
            VALUES (?, ?, NULL, '', ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                failed_at = excluded.failed_at,
                fail_reason = excluded.fail_reason
            """,
            (key, source, _now(), _now(), reason[:80]),
        )
        conn.commit()


def venue_cache_cooling_down(key: str, cooldown_seconds: int | None = None) -> bool:
    """최근 실패한 가게인지(그동안 제공처를 다시 부르지 않는다).

    `cooldown_seconds`를 주지 않으면 실패 이유로 정한다 — 429·차단은 6시간, 그 밖의
    실패(같은 가게를 못 찾음 등)는 10분이다. 예전에는 모두 6시간이라 매칭 코드를 고쳐
    배포해도 이미 실패한 가게는 반나절 동안 그대로 사진이 0이었다. 표기 차이처럼 금방
    다시 해 볼 수 있는 실패까지 30분을 묶어 두지 않도록 10분으로 줄였다.
    """
    ensure_cache_table()
    with get_conn() as conn:
        row = conn.execute("SELECT failed_at, fail_reason FROM venue_cache WHERE key = ?", (key,)).fetchone()
    if not row or not row["failed_at"]:
        return False
    if cooldown_seconds is None:
        reason = str(row["fail_reason"] or "")
        cooldown_seconds = (
            VENUE_CACHE_FAIL_COOLDOWN_SECONDS
            if reason in VENUE_CACHE_LONG_FAIL_REASONS
            else VENUE_CACHE_MATCH_FAIL_COOLDOWN_SECONDS
        )
    age = _cache_age_seconds(row["failed_at"])
    return age is not None and age <= cooldown_seconds


def venue_cache_clear_failures() -> int:
    """실패 기록을 지운다(배포 직후 한 번). 담아 둔 자료(payload)는 그대로 둔다.

    실패는 가게별·계정 공용(`canonical_place_key`)으로 남아, 한 번 실패한 가게는 매칭
    코드를 고쳐 배포해도 쿨다운(최대 6시간) 동안 다시 시도하지 않는다. 새 코드가 바로
    적용되도록 시작할 때 비운다. 지운/풀어 준 행 수를 돌려준다.
    """
    ensure_cache_table()
    reset_venue_cache_memo()
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE venue_cache SET failed_at = NULL, fail_reason = NULL WHERE failed_at IS NOT NULL AND payload <> ''"
        )
        kept = cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
        cur = conn.execute(
            "DELETE FROM venue_cache WHERE failed_at IS NOT NULL AND (payload IS NULL OR payload = '')"
        )
        removed = cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
        conn.commit()
    return kept + removed


def venue_cache_clear_empty_menus() -> int:
    """메뉴가 0건으로 담긴 캐시를 지운다(배포 직후 한 번).

    네이버가 잠깐 막히거나(429) 메뉴를 못 읽던 시점에 상세를 받으면 빈 메뉴가 그대로 담기고,
    TTL(14일) 동안 그 가게는 늘 메뉴가 비어 보인다. 사진·영업시간 캐시는 그대로 두고 메뉴
    줄만 지워, 다음에 열 때 한 번 다시 받게 한다(앱·서버 수정이 바로 적용된다).
    """
    ensure_cache_table()
    reset_venue_cache_memo()
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM venue_cache WHERE key LIKE '%:menus' AND payload LIKE '%\"items\": []%'"
        )
        conn.commit()
        return cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0


def venue_cache_clear() -> int:
    ensure_cache_table()
    reset_venue_cache_memo()
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM venue_cache")
        conn.commit()
        return cur.rowcount


def reset_db() -> None:
    """테스트용: 파일(또는 테이블)을 지우고 다시 만든다."""
    global _CACHE_TABLE_READY
    _CACHE_TABLE_READY = None
    if database_url():
        with get_conn() as conn:
            for table in (
                "analysis_push_deliveries",
                "place_analysis_jobs",
                "places",
                "shared_collections",
                "collection_places",
                "collections",
                "users",
                "geocode_cache",
                "outbound_clicks",
                "ai_daily_usage",
                "route_directions_daily_quota",
                "place_photos",
                "pin_likes",
                "pin_comments",
                "party_votes",
                "party_places",
                "party_members",
                "parties",
                "venue_cache",
            ):
                conn.execute(f"DROP TABLE IF EXISTS {table}")
        init_db()
        return
    path = db_path()
    if path.exists():
        path.unlink()
    init_db()


# --------------------------------------------------------------------------- #
# 직렬화
# --------------------------------------------------------------------------- #
def _now() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def timestamp() -> str:
    """API 응답에 쓰는 현재 시각(한국 시간 ISO 8601)."""
    return _now()


def _row_to_place(row: Any) -> dict[str, Any]:
    item = dict(row)
    for key in ("menus", "tags"):
        try:
            item[key] = json.loads(item[key] or "[]")
        except json.JSONDecodeError:
            item[key] = []
    # AI 핵심 요약은 없으면 None(빈 목록이 아니라 "아직 없음").
    raw_summary = item.get("ai_summary")
    if raw_summary:
        try:
            item["ai_summary"] = json.loads(raw_summary)
        except json.JSONDecodeError:
            item["ai_summary"] = None
    else:
        item["ai_summary"] = None
    item["visited"] = bool(item["visited"])
    item["is_sample"] = bool(item["is_sample"])
    return item


def _dump(value: Iterable | None) -> str:
    return json.dumps(list(value or []), ensure_ascii=False)


def _dump_json(value: Any) -> str | None:
    """딕트(JSON) 컬럼용 직렬화. 값이 없으면 NULL로 둔다."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    try:
        return json.dumps(value, ensure_ascii=False)
    except (TypeError, ValueError):
        return None


def _owner_where(owner_id: str | None, column: str = "owner_id") -> tuple[str, list[Any]]:
    """소유자 범위 조건. `None`은 "로그인 전/로컬 체험" 범위(owner_id IS NULL)다."""
    if owner_id is None:
        return f"{column} IS NULL", []
    return f"{column} = ?", [owner_id]


def _user_view(row: Any) -> dict[str, Any]:
    item = dict(row)
    return {
        "id": item["id"],
        "provider": item["provider"],
        "email": item.get("email"),
        "display_name": item.get("display_name"),
        **({"nickname": item["nickname"]} if item.get("nickname") is not None else {}),
        # 광고 제거 1회 결제 여부(issue #13). SQLite는 0/1, PostgreSQL은 boolean.
        "ad_free": bool(item.get("ad_free") or False),
        # 추천코드는 비밀이 아니다(내 코드를 친구에게 보여 주는 값).
        "referral_code": item.get("referral_code"),
        "created_at": item["created_at"],
    }


# --------------------------------------------------------------------------- #
# 사용자
# --------------------------------------------------------------------------- #
def get_user(user_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return _user_view(row) if row else None


def get_user_with_referral(user_id: str) -> tuple[dict[str, Any] | None, str | None]:
    """사용자 뷰와 **내부 전용** 추천 패스 만료값을 한 번의 조회로 돌려준다.

    응답 뷰(`_user_view`)에는 이 컬럼을 넣지 않는다. 서버 안에서 7일 패스 혜택과
    AI 한도를 계산할 때만 쓰고, 요청마다 `SELECT referral_reward_until …`을 다시
    돌리던 왕복(실서버 ~0.85초)을 없앤다.
    """
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        return None, None
    return _user_view(row), dict(row).get("referral_reward_until")


def get_user_by_provider(provider: str, provider_sub: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE provider = ? AND provider_sub = ?", (provider, provider_sub)
        ).fetchone()
    return _user_view(row) if row else None


def set_apple_refresh_token(user_id: str, token: str | None) -> None:
    """Apple refresh_token 을 계정에 보관한다(값은 절대 밖으로 내보내지 않는다)."""
    if not token:
        clear_apple_refresh_token(user_id)
        return
    with get_conn() as conn:
        conn.execute(
            "UPDATE users SET apple_refresh_token = ?, apple_refresh_token_at = ? WHERE id = ?",
            (token, _now(), user_id),
        )


def apple_refresh_token(user_id: str) -> str | None:
    """보관된 Apple refresh_token(없으면 None). 서버 내부에서만 쓴다."""
    with get_conn() as conn:
        row = conn.execute("SELECT apple_refresh_token FROM users WHERE id = ?", (user_id,)).fetchone()
    value = row["apple_refresh_token"] if row else None
    return value or None


def clear_apple_refresh_token(user_id: str) -> None:
    """보관한 Apple refresh_token 을 지운다(회수 성공·실패와 무관하게 남기지 않는다)."""
    with get_conn() as conn:
        conn.execute("UPDATE users SET apple_refresh_token = NULL, apple_refresh_token_at = NULL WHERE id = ?", (user_id,))


def app_account_token(user_id: str) -> str | None:
    """계정에 묶인 StoreKit appAccountToken(없으면 None)."""
    with get_conn() as conn:
        row = conn.execute("SELECT app_account_token FROM users WHERE id = ?", (user_id,)).fetchone()
    value = row["app_account_token"] if row else None
    return str(value).strip().lower() if value else None


def ensure_app_account_token(user_id: str) -> str | None:
    """계정의 appAccountToken(UUID)을 돌려준다. 없으면 만들어 저장한다(계정마다 하나, 고정).

    Apple 영수증의 appAccountToken과 이 값을 대조해 다른 계정이 결제 혜택을 받지 못하게 한다.
    동시에 두 요청이 와도 먼저 저장된 값 하나만 남는다.
    """
    existing = app_account_token(user_id)
    if existing:
        return existing
    token = str(uuid.uuid4())
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE users SET app_account_token = ? "
            "WHERE id = ? AND (app_account_token IS NULL OR app_account_token = '')",
            (token, user_id),
        )
        conn.commit()
        if cur.rowcount == 0:
            # 다른 요청이 먼저 만들었거나 없는 계정이다.
            return app_account_token(user_id)
    return token


def user_id_by_apple_sub(sub: str) -> str | None:
    """Apple `sub`(identity token 의 subject)로 계정 id를 찾는다(S2S 알림용)."""
    user = get_user_by_provider("apple", sub)
    return user["id"] if user else None


def upsert_user(
    provider: str,
    provider_sub: str,
    email: str | None = None,
    display_name: str | None = None,
) -> dict[str, Any]:
    """(provider, provider_sub)로 사용자를 찾고, 없으면 만든다.

    Apple은 이름·이메일을 최초 로그인에서만 주므로, 이후 로그인에서 값이 비어 있으면
    기존 값을 덮어쓰지 않는다.
    """
    existing = get_user_by_provider(provider, provider_sub)
    if existing:
        updates: dict[str, Any] = {}
        if email and email != existing.get("email"):
            updates["email"] = email
        if display_name and display_name != existing.get("display_name"):
            updates["display_name"] = display_name
        if updates:
            sets = ", ".join(f"{key} = ?" for key in updates)
            with get_conn() as conn:
                conn.execute(f"UPDATE users SET {sets} WHERE id = ?", [*updates.values(), existing["id"]])
            refreshed = get_user(existing["id"])
            return refreshed or existing
        return existing

    user_id = f"us_{uuid.uuid4().hex[:10]}"
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO users (id, provider, provider_sub, email, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (user_id, provider, provider_sub, email, display_name, _now()),
        )
    created = get_user(user_id)
    assert created is not None
    return created


def set_user_nickname(user_id: str, nickname: str) -> bool:
    """로그인 제공처의 이름과는 별개로 내 정보에 보이는 닉네임만 바꾼다."""
    with get_conn() as conn:
        updated = conn.execute("UPDATE users SET nickname = ? WHERE id = ?", (nickname, user_id))
        return updated.rowcount == 1


def set_ad_free(user_id: str, value: bool = True) -> dict[str, Any] | None:
    """광고 제거 구매를 계정에 적용한다(issue #13). 저장 뒤 갱신된 사용자를 돌려준다.

    SQLite는 정수(0/1), PostgreSQL은 BOOLEAN 컬럼이라 파이썬 `bool`로 넘긴다(둘 다 그대로 저장된다).
    """
    with get_conn() as conn:
        cur = conn.execute("UPDATE users SET ad_free = ? WHERE id = ?", (bool(value), user_id))
        conn.commit()
        if cur.rowcount == 0:
            return None
    return get_user(user_id)


def claim_ad_free_transaction(
    user_id: str, transaction_id: str, *, provider: str = "apple", product_id: str | None = None
) -> dict[str, Any]:
    """스토어 거래 하나가 한 계정에만 적용되게 묶는다(같은 영수증 재사용 방지).

    같은 JWS·transaction_id 를 여러 계정에 붙이면 4,900원 한 번으로 여러 계정이 광고 제거를
    얻는다. 처음 본 거래는 이 계정에 묶고, 다른 계정이 먼저 쓴 거래는 적용하지 않는다.

    반환: `{"newly": bool, "owned_by_other": bool, "owner_id": str | None}`
    """
    if not transaction_id:
        return {"newly": False, "owned_by_other": False, "owner_id": None}
    with get_conn() as conn:
        row = conn.execute(
            "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
        ).fetchone()
        if row is not None:
            owner = row["user_id"]
            return {"newly": False, "owned_by_other": owner != user_id, "owner_id": owner}
        try:
            conn.execute(
                "INSERT INTO ad_free_purchases (transaction_id, user_id, provider, product_id, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (transaction_id, user_id, provider, product_id, _now()),
            )
        except Exception:  # 같은 순간에 다른 요청이 먼저 넣었다(SQLite·PostgreSQL) → 다시 읽는다.
            conn.rollback()
            row = conn.execute(
                "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
            ).fetchone()
            if row is None:
                raise
            owner = row["user_id"]
            return {"newly": False, "owned_by_other": owner != user_id, "owner_id": owner}
    return {"newly": True, "owned_by_other": False, "owner_id": user_id}


def revoke_ad_free(user_id: str, transaction_id: str) -> dict[str, Any] | None:
    """환불·회수된 거래가 이 계정의 것이면 광고 제거를 끈다(5차 점검 F7).

    거래 기록도 지워 같은 영수증으로 다시 켜지지 않게 한다. 이 계정 거래가 아니면
    아무것도 바꾸지 않고 `None`(다른 사람의 거래로 내 혜택을 끌 수 없다).
    """
    if not transaction_id:
        return None
    with get_conn() as conn:
        row = conn.execute(
            "SELECT user_id FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,)
        ).fetchone()
        if row is None or row["user_id"] != user_id:
            return None
        conn.execute("DELETE FROM ad_free_purchases WHERE transaction_id = ?", (transaction_id,))
        conn.execute("UPDATE users SET ad_free = ? WHERE id = ?", (False, user_id))
        conn.commit()
    return get_user(user_id)


def delete_user(user_id: str) -> dict[str, int]:
    """계정과 그 계정이 저장한 장소·공유 링크를 한 트랜잭션으로 지운다(App Store 계정 삭제 요구).

    계정을 지우면 그 사람이 만든 공유 링크(`/m/{slug}`)도 폐기된다(링크가 살아 있으면
    남은 장소 정보가 계속 노출되기 때문).
    """
    with get_conn() as conn:
        _begin_folder_write(conn)
        if conn.dialect == "postgres":
            conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (user_id,))
        # 클릭 카운터는 익명 집계지만, 주인이 사라진 행이 남지 않게 함께 지운다.
        conn.execute(
            "DELETE FROM outbound_clicks WHERE place_id IN (SELECT id FROM places WHERE owner_id = ?)",
            (user_id,),
        )
        # AI 분석 사용량도 계정과 함께 지운다(남은 횟수 기록이 남지 않게).
        conn.execute("DELETE FROM ai_daily_usage WHERE user_id = ?", (user_id,))
        # 공유 시트 분석 작업(붙여넣은 글·URL·결과)과 푸시 전송 기록도 함께 지운다(2차 점검 H1).
        conn.execute(
            "DELETE FROM analysis_push_deliveries WHERE job_id IN "
            "(SELECT id FROM place_analysis_jobs WHERE owner_id = ?)",
            (user_id,),
        )
        conn.execute("DELETE FROM place_analysis_jobs WHERE owner_id = ?", (user_id,))
        # 광고 제거 결제 거래 기록도 계정과 함께 지운다(남은 거래 id 로 다시 적용되지 않게).
        conn.execute("DELETE FROM ad_free_purchases WHERE user_id = ?", (user_id,))
        conn.execute(
            "DELETE FROM place_photos WHERE owner_id = ? OR place_id IN (SELECT id FROM places WHERE owner_id = ?)",
            (user_id, user_id),
        )
        # 공유 핀에 남긴 좋아요·코멘트도 계정과 함께 지운다.
        conn.execute("DELETE FROM pin_likes WHERE liker_key = ?", (f"u:{user_id}",))
        conn.execute("DELETE FROM pin_comments WHERE owner_id = ?", (user_id,))
        conn.execute("DELETE FROM pin_comment_reports WHERE reporter_key = ?", (f"u:{user_id}",))
        # 파티: 내가 만든 파티는 후보·투표·멤버까지 함께 지우고, 참여만 한 파티에서는 나간다.
        owned_parties = [
            row["id"] for row in conn.execute("SELECT id FROM parties WHERE owner_id = ?", (user_id,)).fetchall()
        ]
        for party_id in owned_parties:
            conn.execute("DELETE FROM party_votes WHERE party_id = ?", (party_id,))
            conn.execute("DELETE FROM party_places WHERE party_id = ?", (party_id,))
            conn.execute("DELETE FROM party_members WHERE party_id = ?", (party_id,))
        conn.execute("DELETE FROM parties WHERE owner_id = ?", (user_id,))
        conn.execute("DELETE FROM party_members WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM party_votes WHERE voter_key = ?", (f"u:{user_id}",))
        conn.execute("DELETE FROM party_places WHERE added_by = ?", (user_id,))
        conn.execute("DELETE FROM party_votes WHERE item_id NOT IN (SELECT id FROM party_places)")
        folders = conn.execute("DELETE FROM collections WHERE user_id = ? RETURNING id", (user_id,)).fetchall()
        for folder in folders:
            conn.execute("DELETE FROM collection_places WHERE collection_id = ?", (folder["id"],))
        # 폴더 공동 편집: 내가 만든 폴더의 멤버십과 내가 참여한 멤버십을 함께 지운다.
        if _table_exists(conn, "collection_members"):
            conn.execute(
                "DELETE FROM collection_members WHERE user_id = ? OR collection_id IN "
                "(SELECT id FROM collections WHERE user_id = ?)",
                (user_id, user_id),
            )
        # 장소 1곳 공유(#20)는 링크가 살아 있으면 남은 장소 정보가 계속 노출된다. 계정과 함께 폐기한다.
        conn.execute("DELETE FROM place_shares WHERE owner_id = ?", (user_id,))
        # 피드백 글은 제품 개선에 계속 쓰되, 누가 썼는지(계정 id)는 함께 지운다.
        if _table_exists(conn, "feedback"):
            conn.execute("UPDATE feedback SET user_id = NULL WHERE user_id = ?", (user_id,))
        # 친구 따라가기(#25)도 양쪽에서 지운다(남은 계정의 목록에 유령이 남지 않게).
        conn.execute("DELETE FROM follows WHERE follower_id = ? OR followee_id = ?", (user_id, user_id))
        places_deleted = conn.execute("DELETE FROM places WHERE owner_id = ?", (user_id,)).rowcount or 0
        collections_deleted = (
            conn.execute("DELETE FROM shared_collections WHERE owner_id = ?", (user_id,)).rowcount or 0
        )
        users_deleted = conn.execute("DELETE FROM users WHERE id = ?", (user_id,)).rowcount or 0
    if places_deleted:
        _bump_ranking_generation()
    return {
        "places_deleted": places_deleted,
        "folders_deleted": len(folders),
        "collections_deleted": collections_deleted,
        "parties_deleted": len(owned_parties),
        "users_deleted": users_deleted,
    }


# --------------------------------------------------------------------------- #
# 게스트 → 로그인 계정 이관 (POST /api/auth/link)
# --------------------------------------------------------------------------- #
class GuestLinkError(Exception):
    """이관할 수 없는 요청. `code`는 API 오류 코드로 그대로 나간다."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _table_exists(conn: Connection, table: str) -> bool:
    """이 배포의 DB에 표가 있는지(옛 스키마에서도 이관이 실패하지 않게)."""
    try:
        if conn.dialect == "postgres":
            row = conn.execute(
                "SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ?",
                (table,),
            ).fetchone()
            return row is not None
        row = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)
        ).fetchone()
        return row is not None
    except Exception:  # 확인할 수 없으면 있는 것으로 보고 진행한다
        return True


def _merge_place_row(conn: Connection, source: Any, target: Any) -> None:
    """게스트 사본과 대상 계정 사본이 같은 가게면, 비어 있는 기록만 대상 쪽에 채운다."""
    fields: dict[str, Any] = {}
    for column in (
        "note", "summary", "ai_summary", "region", "address", "station",
        "source_url", "source_photo_url",
    ):
        if (source[column] or "") and not (target[column] or ""):
            fields[column] = source[column]
    for column in ("lat", "lng"):
        if source[column] is not None and target[column] is None:
            fields[column] = source[column]
    if source["rating"] and not target["rating"]:
        fields["rating"] = source["rating"]
    if source["visited"] and not target["visited"]:
        fields["visited"] = True
        fields["status"] = "visited"
        fields["visited_at"] = source["visited_at"]
        fields["visit_verdict"] = source["visit_verdict"]
        fields["visit_note"] = source["visit_note"]
    if not fields:
        return
    fields["updated_at"] = _now()
    sets = ", ".join(f"{key} = ?" for key in fields)
    conn.execute(f"UPDATE places SET {sets} WHERE id = ?", [*fields.values(), target["id"]])


def _repoint_place_children(conn: Connection, old_id: str, new_id: str) -> None:
    """합쳐서 지울 장소 사본의 사진·코멘트·폴더 항목을 남는 장소로 옮긴다."""
    conn.execute(
        "DELETE FROM collection_places WHERE place_id = ? AND collection_id IN "
        "(SELECT collection_id FROM collection_places WHERE place_id = ?)",
        (old_id, new_id),
    )
    for table, column in (
        ("collection_places", "place_id"),
        ("party_places", "place_id"),
        ("pin_comments", "place_id"),
        ("outbound_clicks", "place_id"),
        ("place_photos", "place_id"),
        ("place_analysis_jobs", "saved_place_id"),
    ):
        conn.execute(f"UPDATE {table} SET {column} = ? WHERE {column} = ?", (new_id, old_id))


def link_guest_account(guest_id: str, target_id: str) -> dict[str, int]:
    """게스트 계정의 장소·폴더·사진·메모·코멘트·파티를 로그인 계정으로 옮기고 게스트를 지운다.

    - 장소는 소유자만 바꾼다(같은 가게를 대상 계정이 이미 갖고 있으면 기록을 합치고 사본은 지운다).
    - 폴더(공유 폴더 포함)·사진·코멘트·좋아요·파티·분석 작업도 함께 넘긴다.
    - 추천코드·추천 혜택·광고 제거는 대상 계정에 없을 때만 가져간다.
    - 게스트 사용자 행은 지운다(남은 게스트 토큰은 401이 된다). 모든 작업은 한 트랜잭션이다.
    """
    if not guest_id or not target_id or guest_id == target_id:
        raise GuestLinkError("invalid_link", "이어갈 계정을 확인하지 못했어요.")
    counts = {
        "places_moved": 0, "places_merged": 0, "folders_moved": 0, "photos_moved": 0,
        "comments_moved": 0, "parties_moved": 0, "shared_maps_moved": 0, "likes_moved": 0,
    }
    with get_conn() as conn:
        _begin_folder_write(conn)
        guest = conn.execute("SELECT * FROM users WHERE id = ?", (guest_id,)).fetchone()
        target = conn.execute("SELECT * FROM users WHERE id = ?", (target_id,)).fetchone()
        if guest is None or target is None:
            raise GuestLinkError("not_found", "이어갈 계정을 찾지 못했어요.")
        if guest["provider"] != "guest":
            raise GuestLinkError("not_guest", "게스트 계정에서만 장소를 이어갈 수 있어요.")

        target_places = conn.execute("SELECT * FROM places WHERE owner_id = ?", (target_id,)).fetchall()
        by_key = {
            row["canonical_place_key"]: row
            for row in target_places
            if row["canonical_place_key"]
        }
        guest_places = conn.execute("SELECT * FROM places WHERE owner_id = ?", (guest_id,)).fetchall()
        id_map: dict[str, str] = {}
        for row in guest_places:
            duplicate = by_key.get(row["canonical_place_key"]) if row["canonical_place_key"] else None
            if duplicate is not None and duplicate["id"] != row["id"]:
                _merge_place_row(conn, row, duplicate)
                _repoint_place_children(conn, row["id"], duplicate["id"])
                conn.execute("DELETE FROM places WHERE id = ?", (row["id"],))
                id_map[row["id"]] = duplicate["id"]
                counts["places_merged"] += 1
            else:
                conn.execute("UPDATE places SET owner_id = ? WHERE id = ?", (target_id, row["id"]))
                counts["places_moved"] += 1

        # 공유 지도·코스: 주인을 옮기고, 합쳐진 장소 id는 남는 id로 바꾼다.
        for collection in conn.execute(
            "SELECT id, place_ids_json FROM shared_collections WHERE owner_id = ?", (guest_id,)
        ).fetchall():
            try:
                ids = json.loads(collection["place_ids_json"] or "[]")
            except (TypeError, ValueError):
                ids = []
            remapped = list(dict.fromkeys(id_map.get(str(item), str(item)) for item in ids))
            conn.execute(
                "UPDATE shared_collections SET owner_id = ?, place_ids_json = ? WHERE id = ?",
                (target_id, _dump(remapped), collection["id"]),
            )
            counts["shared_maps_moved"] += 1

        # 폴더(공유 폴더 참여 포함). 이 배포에 그 표가 없으면(옛 스키마) 건너뛴다.
        if _table_exists(conn, "collection_members"):
            conn.execute(
                "DELETE FROM collection_members WHERE user_id = ? AND collection_id IN "
                "(SELECT collection_id FROM collection_members WHERE user_id = ?)",
                (guest_id, target_id),
            )
            conn.execute("UPDATE collection_members SET user_id = ? WHERE user_id = ?", (target_id, guest_id))
        counts["folders_moved"] += conn.execute(
            "UPDATE collections SET user_id = ? WHERE user_id = ?", (target_id, guest_id)
        ).rowcount or 0

        counts["photos_moved"] += conn.execute(
            "UPDATE place_photos SET owner_id = ? WHERE owner_id = ?", (target_id, guest_id)
        ).rowcount or 0
        counts["comments_moved"] += conn.execute(
            "UPDATE pin_comments SET owner_id = ? WHERE owner_id = ?", (target_id, guest_id)
        ).rowcount or 0

        # 핀 좋아요: 같은 핀에 이미 눌렀으면 게스트 쪽은 버린다(한 사람 한 표).
        conn.execute(
            "DELETE FROM pin_likes WHERE liker_key = ? AND EXISTS ("
            "SELECT 1 FROM pin_likes AS mine WHERE mine.collection_slug = pin_likes.collection_slug "
            "AND mine.place_id = pin_likes.place_id AND mine.liker_key = ?)",
            (f"u:{guest_id}", f"u:{target_id}"),
        )
        counts["likes_moved"] += conn.execute(
            "UPDATE pin_likes SET liker_key = ? WHERE liker_key = ?", (f"u:{target_id}", f"u:{guest_id}")
        ).rowcount or 0

        # 장소 1곳 공유(#20)·친구 따라가기(#25)도 새 계정으로 넘긴다(이미 있는 관계는 버린다).
        conn.execute("UPDATE place_shares SET owner_id = ? WHERE owner_id = ?", (target_id, guest_id))
        conn.execute(
            "DELETE FROM follows WHERE follower_id = ? AND followee_id IN "
            "(SELECT followee_id FROM follows WHERE follower_id = ?)",
            (guest_id, target_id),
        )
        conn.execute("UPDATE follows SET follower_id = ? WHERE follower_id = ?", (target_id, guest_id))
        conn.execute(
            "DELETE FROM follows WHERE followee_id = ? AND follower_id IN "
            "(SELECT follower_id FROM follows WHERE followee_id = ?)",
            (guest_id, target_id),
        )
        conn.execute("UPDATE follows SET followee_id = ? WHERE followee_id = ?", (target_id, guest_id))

        # 파티: 내가 만든 파티·참여·후보·투표
        counts["parties_moved"] += conn.execute(
            "UPDATE parties SET owner_id = ? WHERE owner_id = ?", (target_id, guest_id)
        ).rowcount or 0
        conn.execute(
            "DELETE FROM party_members WHERE user_id = ? AND party_id IN "
            "(SELECT party_id FROM party_members WHERE user_id = ?)",
            (guest_id, target_id),
        )
        conn.execute("UPDATE party_members SET user_id = ? WHERE user_id = ?", (target_id, guest_id))
        conn.execute("UPDATE party_places SET added_by = ? WHERE added_by = ?", (target_id, guest_id))
        # 같은 파티 후보에 게스트와 대상 계정이 이미 각각 투표했으면 게스트 표를 버린다.
        # (그대로 옮기면 PK (party_id, item_id, voter_key) 충돌로 이관이 영영 500 이 된다, H6)
        conn.execute(
            "DELETE FROM party_votes WHERE voter_key = ? AND EXISTS ("
            "SELECT 1 FROM party_votes AS mine WHERE mine.party_id = party_votes.party_id "
            "AND mine.item_id = party_votes.item_id AND mine.voter_key = ?)",
            (f"u:{guest_id}", f"u:{target_id}"),
        )
        conn.execute("UPDATE party_votes SET voter_key = ? WHERE voter_key = ?", (f"u:{target_id}", f"u:{guest_id}"))

        # 공유 시트 분석 작업(진행 중·완료)도 내 계정 기록으로 넘긴다.
        conn.execute(
            "DELETE FROM place_analysis_jobs WHERE owner_scope = ? AND input_key IN "
            "(SELECT input_key FROM place_analysis_jobs WHERE owner_scope = ?)",
            (guest_id, target_id),
        )
        conn.execute(
            "UPDATE place_analysis_jobs SET owner_id = ?, owner_scope = ? WHERE owner_scope = ?",
            (target_id, target_id, guest_id),
        )

        # 오늘 AI 분석 사용량: 같은 날짜 행이 있으면 더 많이 쓴 쪽(불리한 쪽)을 남긴다.
        for usage in conn.execute(
            "SELECT day, used, rewarded_count, last_reward_at FROM ai_daily_usage WHERE user_id = ?", (guest_id,)
        ).fetchall():
            mine = conn.execute(
                "SELECT used, rewarded_count, last_reward_at FROM ai_daily_usage WHERE user_id = ? AND day = ?",
                (target_id, usage["day"]),
            ).fetchone()
            if mine:
                conn.execute(
                    "UPDATE ai_daily_usage SET used = ?, rewarded_count = ?, last_reward_at = ?, updated_at = ? "
                    "WHERE user_id = ? AND day = ?",
                    (
                        max(int(mine["used"]), int(usage["used"])),
                        max(int(mine["rewarded_count"]), int(usage["rewarded_count"])),
                        max(int(mine["last_reward_at"] or 0), int(usage["last_reward_at"] or 0)) or None,
                        _now(),
                        target_id, usage["day"],
                    ),
                )
            else:
                conn.execute("UPDATE ai_daily_usage SET user_id = ? WHERE user_id = ? AND day = ?", (target_id, guest_id, usage["day"]))
        conn.execute("DELETE FROM ai_daily_usage WHERE user_id = ?", (guest_id,))
        # 계정 혜택: 대상에 없을 때만 게스트 것을 가져간다.
        target_fields: dict[str, Any] = {}
        if guest["referral_code"] and not target["referral_code"]:
            conn.execute("UPDATE users SET referral_code = NULL WHERE id = ?", (guest_id,))
            target_fields["referral_code"] = guest["referral_code"]
        if guest["referred_by"] and not target["referred_by"]:
            target_fields["referred_by"] = guest["referred_by"]
        if guest["referral_reward_until"] and not target["referral_reward_until"]:
            target_fields["referral_reward_until"] = guest["referral_reward_until"]
        if guest["ad_free"] and not target["ad_free"]:
            target_fields["ad_free"] = True
        if not target["display_name"] and guest["display_name"]:
            target_fields["display_name"] = guest["display_name"]
        if target_fields:
            sets = ", ".join(f"{key} = ?" for key in target_fields)
            conn.execute(f"UPDATE users SET {sets} WHERE id = ?", [*target_fields.values(), target_id])

        conn.execute("DELETE FROM users WHERE id = ?", (guest_id,))
    if counts["places_moved"] or counts["places_merged"]:
        _bump_ranking_generation()
    return counts


# --------------------------------------------------------------------------- #
# CRUD
# --------------------------------------------------------------------------- #
def _insert(conn: Connection, data: dict[str, Any], commit: bool = True) -> dict[str, Any]:
    _bump_ranking_generation()
    now = _now()
    payload = {
        "id": data.get("id") or f"pl_{uuid.uuid4().hex[:8]}",
        "owner_id": data.get("owner_id"),
        "canonical_place_key": data.get("canonical_place_key")
        or canonical_place_key(data["name"], data.get("region"), data.get("address"), data.get("source_url")),
        "name": data["name"].strip(),
        "region": data.get("region"),
        "address": data.get("address"),
        "category": normalize_category(data.get("category")),
        "sub_category": (str(data.get("sub_category")).strip()[:40] or None) if data.get("sub_category") else None,
        "menus": _dump(data.get("menus")),
        "summary": data.get("summary"),
        "ai_summary": _dump_json(data.get("ai_summary")),
        "tags": _dump(data.get("tags")),
        "note": data.get("note"),
        "rating": int(data.get("rating") or 0),
        "status": data.get("status") or "before",
        "visited": data.get("status") == "visited",
        "visited_at": now if data.get("status") == "visited" else None,
        "lat": data.get("lat"),
        "lng": data.get("lng"),
        "coord_accuracy": data.get("coord_accuracy"),
        "source_url": data.get("source_url"),
        "source_photo_url": data.get("source_photo_url"),
        "source_text": data.get("source_text"),
        "station": data.get("station"),
        "source_platform": data.get("source_platform") or None,
        "is_sample": int(bool(data.get("is_sample"))),
        "created_at": data.get("created_at") or now,
        "updated_at": now,
    }
    row = conn.execute(
        """
        INSERT INTO places (id, owner_id, canonical_place_key, name, region, address, category, sub_category, menus,
                            summary, ai_summary, tags, note, rating, status, visited, visited_at, lat, lng, coord_accuracy,
                            source_url, source_photo_url, source_text, station, source_platform, is_sample, created_at, updated_at)
        VALUES (:id, :owner_id, :canonical_place_key, :name, :region, :address, :category, :sub_category, :menus,
                :summary, :ai_summary, :tags, :note, :rating, :status, :visited, :visited_at, :lat, :lng, :coord_accuracy,
                :source_url, :source_photo_url, :source_text, :station, :source_platform, :is_sample, :created_at, :updated_at)
        RETURNING *
        """,
        payload,
    ).fetchone()
    if commit:
        conn.commit()
    return _row_to_place(row)

def _places_where(
    *,
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    sub_category: str | None = None,
    region: str | None = None,
    q: str | None = None,
    owner_id: str | None = None,
    include_samples: bool = True,
    bbox: tuple[float, float, float, float] | None = None,
) -> tuple[list[str], list[Any]]:
    """목록·개수 조회가 함께 쓰는 WHERE 절(`list_places`·`count_places`)."""
    where: list[str] = []
    params: list[Any] = []
    owner_clause, owner_params = _owner_where(owner_id)
    where.append(owner_clause)
    params.extend(owner_params)
    if not include_samples:
        where.append("is_sample = 0")
    if tag and tag not in ("전체", "all"):
        where.append("tags LIKE ?")
        params.append(f'%"{tag}"%')
    if status in ("before", "visited"):
        where.append("status = ?")
        params.append(status)
    if region:
        where.append("region = ?")
        params.append(region)
    if category:
        where.append("category = ?")
        params.append(category)
    if sub_category:
        where.append("sub_category = ?")
        params.append(sub_category)
    if bbox:
        # 지도에 지금 보이는 영역(이 지역 재검색, #6). 남서·북동 모서리 순서로 받는다.
        south, west, north, east = bbox
        where.append("lat IS NOT NULL AND lng IS NOT NULL AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?")
        params.extend((south, north, west, east))
    if q:
        # 동네와 메뉴처럼 서로 다른 항목에 있는 단어도 같은 장소에서 함께 찾는다.
        fields = ("name", "region", "address", "note", "summary", "ai_summary", "tags", "source_url", "menus", "category", "sub_category", "station")
        clause = "(" + " OR ".join(f"LOWER({field}) LIKE ? ESCAPE '!'" for field in fields) + ")"
        for word in dict.fromkeys(q.lower().split(maxsplit=15)):
            where.append(clause)
            escaped = word.replace("!", "!!").replace("%", "!%").replace("_", "!_")
            params.extend([f"%{escaped}%"] * len(fields))
    return where, params


def _places_select(
    *,
    count_total: bool = False,
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    sub_category: str | None = None,
    region: str | None = None,
    q: str | None = None,
    sort: str = "recent",
    limit: int | None = 200,
    owner_id: str | None = None,
    include_samples: bool = True,
    offset: int = 0,
    bbox: tuple[float, float, float, float] | None = None,
) -> tuple[str, list[Any]]:
    """목록 SQL 한 벌. `count_total`이면 `COUNT(*) OVER()`를 함께 골라 개수를 왕복 없이 얻는다."""
    where, params = _places_where(
        tag=tag, status=status, category=category, sub_category=sub_category,
        region=region, q=q, owner_id=owner_id, include_samples=include_samples, bbox=bbox,
    )

    order = {
        "rating": "rating DESC, created_at DESC",
        "name": "name COLLATE NOCASE ASC",
        "recent": "created_at DESC",
    }.get(sort, "created_at DESC")
    if dialect() == "postgres":
        order = order.replace(" COLLATE NOCASE", "")

    # `COUNT(*) OVER()`는 LIMIT 전 결과 전체를 세므로, 목록과 전체 개수를 한 번에 준다.
    columns = "*, COUNT(*) OVER() AS _matched" if count_total else "*"
    sql = f"SELECT {columns} FROM places"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += f" ORDER BY {order}"
    if limit is not None:
        sql += " LIMIT ? OFFSET ?"
        params.extend([int(limit), max(0, int(offset))])
    elif offset:
        # 목록 전체가 필요할 때(가까운 순 정렬)도 offset 은 지킨다.
        sql += " LIMIT -1 OFFSET ?" if dialect() != "postgres" else " OFFSET ?"
        params.append(max(0, int(offset)))
    return sql, params


def list_places(
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    sub_category: str | None = None,
    region: str | None = None,
    q: str | None = None,
    sort: str = "recent",
    limit: int | None = 200,
    owner_id: str | None = None,
    include_samples: bool = True,
    offset: int = 0,
    bbox: tuple[float, float, float, float] | None = None,
) -> list[dict[str, Any]]:
    sql, params = _places_select(
        tag=tag, status=status, category=category, sub_category=sub_category,
        region=region, q=q, sort=sort, limit=limit, owner_id=owner_id,
        include_samples=include_samples, offset=offset, bbox=bbox,
    )
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_row_to_place(row) for row in rows]


def list_places_with_count(
    tag: str | None = None,
    status: str | None = None,
    category: str | None = None,
    sub_category: str | None = None,
    region: str | None = None,
    q: str | None = None,
    sort: str = "recent",
    limit: int | None = 200,
    owner_id: str | None = None,
    include_samples: bool = True,
    offset: int = 0,
    bbox: tuple[float, float, float, float] | None = None,
) -> tuple[list[dict[str, Any]], int | None]:
    """페이지 목록과 `matched`(전체 개수)를 **한 번의 왕복**으로 읽는다.

    지도 배지·필터·페이지 목록은 지금까지 `list_places` + `count_places`로 왕복이 두 번이었다
    (실서버 190ms × 2). 빈 페이지(offset 이 끝을 넘음)면 개수를 알 수 없어 `None`을 주고,
    호출부가 필요할 때만 `count_places`로 한 번 더 센다.
    """
    sql, params = _places_select(
        count_total=True, tag=tag, status=status, category=category, sub_category=sub_category,
        region=region, q=q, sort=sort, limit=limit, owner_id=owner_id,
        include_samples=include_samples, offset=offset, bbox=bbox,
    )
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    items: list[dict[str, Any]] = []
    matched: int | None = None
    for row in rows:
        item = _row_to_place(row)
        matched = int(item.pop("_matched", 0) or 0)
        items.append(item)
    return items, matched


_COUNT_FILTERS = ("tag", "status", "category", "sub_category", "region", "q", "owner_id", "include_samples", "bbox")


def count_places(**filters: Any) -> int:
    """같은 필터의 전체 개수(페이지와 별개). `sort`·`limit`·`offset`은 무시한다."""
    picked = {key: filters[key] for key in _COUNT_FILTERS if key in filters}
    where, params = _places_where(**picked)
    sql = "SELECT COUNT(*) AS n FROM places"
    if where:
        sql += " WHERE " + " AND ".join(where)
    with get_conn() as conn:
        row = conn.execute(sql, params).fetchone()
    return int(row["n"] if row is not None else 0)


def get_place(place_id: str, owner_id: str | None = None) -> dict[str, Any] | None:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"SELECT * FROM places WHERE id = ? AND {owner_clause}", [place_id, *owner_params]
        ).fetchone()
    return _row_to_place(row) if row else None


def get_place_any_owner(place_id: str) -> dict[str, Any] | None:
    """소유자와 무관하게 장소 하나를 읽는다.

    공개 공유 링크(카톡 미리보기 카드 `/og/place/{slug}/card.png` 등)는 소유자를 모르는 채로
    열리므로 `owner_id` 범위를 걸 수 없다. `get_place(place_id)` 는 기본값이 `owner_id IS NULL`
    (로그인 전 범위)이라 로그인한 사용자의 장소에는 늘 `None` 이었다(2026-12-17).
    이 함수는 **이미 공개된 장소**(공유 링크가 있는 곳)에만 쓴다.
    """
    if not place_id:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
    return _row_to_place(row) if row else None


def get_places(place_ids: Iterable[str], owner_id: str | None = None) -> dict[str, dict[str, Any]]:
    """여러 장소를 **한 번의 질의**로 읽는다({장소 id: 장소}). 없는 id·다른 사람 장소는 빠진다.

    지도 선반입은 핀 여러 곳을 한 요청으로 처리한다. 장소마다 `get_place`를 부르면 원격
    DB(서울) 왕복이 핀 수만큼 붙어, 20곳이면 4초가 넘었다.
    """
    ids = list(dict.fromkeys(pid for pid in place_ids if pid))
    if not ids:
        return {}
    owner_clause, owner_params = _owner_where(owner_id)
    found: dict[str, dict[str, Any]] = {}
    # SQLite·Postgres 모두 파라미터 상한이 있어 200개씩 나눠 읽는다.
    for start in range(0, len(ids), 200):
        chunk = ids[start:start + 200]
        placeholders = ", ".join("?" for _ in chunk)
        with get_conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM places WHERE id IN ({placeholders}) AND {owner_clause}",
                [*chunk, *owner_params],
            ).fetchall()
        for row in rows:
            place = _row_to_place(row)
            found[place["id"]] = place
    return found


def create_place(data: dict[str, Any], owner_id: str | None = None) -> dict[str, Any]:
    payload = {**data, "owner_id": owner_id}
    with get_conn() as conn:
        return _insert(conn, payload)


def _confirmed_place_row(conn: Connection, data: dict[str, Any]) -> Any:
    owner, params = _owner_where(data["owner_id"])
    return conn.execute(
        f"""SELECT * FROM places WHERE {owner} AND is_sample = 0 AND
            (canonical_place_key = ? OR (name = ? AND address = ?)) ORDER BY created_at LIMIT 1""",
        [*params, data["canonical_place_key"], data["name"], data["address"]],
    ).fetchone()


def find_confirmed_place(data: dict[str, Any]) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = _confirmed_place_row(conn, data)
    return _row_to_place(row) if row else None


def save_automatic_place(conn: Connection, data: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """같은 사용자의 저장을 직렬화해 확인된 동일 장소의 중복 핀을 막는다."""
    if conn.dialect == "postgres":
        conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (data["owner_id"],)).fetchone()
    row = _confirmed_place_row(conn, data)
    return (_row_to_place(row), "existing") if row else (_insert(conn, data, commit=False), "created")


def save_map_symbol_place(data: dict[str, Any]) -> tuple[dict[str, Any], str]:
    with get_conn() as conn:
        if conn.dialect == "sqlite":
            conn.execute("BEGIN IMMEDIATE")
        return save_automatic_place(conn, data)


def save_confirmed_analysis_place(job_id: str, owner_id: str | None, data: dict[str, Any]) -> tuple[dict[str, Any], bool, dict[str, Any]] | None:
    """작업 행과 장소를 한 트랜잭션에서 쓰므로 자동 저장과 확인 저장이 겹쳐도 한 곳만 남는다.

    세 번째 값은 저장 뒤의 작업 행(`RETURNING *`)이다 — 호출부가 폴더를 확인하려고 작업을
    다시 조회하던 원격 DB 왕복(실서버 0.19초)을 없앤다.
    """
    with get_conn() as conn:
        scope = owner_id or ""
        job = conn.execute(
            "UPDATE place_analysis_jobs SET updated_at=updated_at WHERE id=? AND owner_scope=? RETURNING *",
            (job_id, scope),
        ).fetchone()
        if job is None:
            return None
        job_view = dict(job)
        if job["saved_place_id"]:
            owner, params = _owner_where(owner_id)
            row = conn.execute(f"SELECT * FROM places WHERE id=? AND {owner}", [job["saved_place_id"], *params]).fetchone()
            if row:
                return _row_to_place(row), False, job_view
        duplicate = _duplicate_place_row(conn, {**data, "owner_id": owner_id}, owner_id)
        if duplicate is not None:
            place = _row_to_place(duplicate)
            conn.execute("UPDATE place_analysis_jobs SET saved_place_id=?, updated_at=? WHERE id=?", (place["id"], _now(), job_id))
            return place, False, {**job_view, "saved_place_id": place["id"]}
        place = _insert(conn, {**data, "owner_id": owner_id}, commit=False)
        conn.execute("UPDATE place_analysis_jobs SET saved_place_id=?, updated_at=? WHERE id=?", (place["id"], _now(), job_id))
        return place, True, {**job_view, "saved_place_id": place["id"]}


def find_place_by_key(key: str | None, owner_id: str | None = None) -> dict[str, Any] | None:
    """정규화 키로 내 지도의 같은 가게를 찾는다(일괄 저장의 중복 건너뛰기)."""
    if not key:
        return None
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"SELECT * FROM places WHERE canonical_place_key = ? AND {owner_clause}"
            " ORDER BY created_at LIMIT 1",
            [key, *owner_params],
        ).fetchone()
    return _row_to_place(row) if row else None


# 같은 가게로 보는 좌표 반경. 골목 안 다른 지점은 따로 남기고, 표기만 다른 같은 자리는 묶는다.
DUPLICATE_RADIUS_M = 120

# 중복 판정에 필요한 열만(원문·AI 요약·메뉴 JSON은 빼서 전송량을 줄인다).
_DUPLICATE_SCAN_COLUMNS = "id, name, address, region, lat, lng, coord_accuracy, canonical_place_key"


def _address_slug(text: str | None) -> str:
    """주소 비교용: 공백·괄호·쉼표는 지우고, 숫자 사이 `-`는 남긴다.

    `10-1`과 `101`은 다른 번지다. `_slug`처럼 하이픈까지 지우면 두 주소가 같아진다.
    """
    if not text:
        return ""
    normalized = unicodedata.normalize("NFKC", text).lower()
    kept = [ch for ch in normalized if ch.isalnum() or ch == "-"]
    return "".join(kept).strip("-")


def _provider_place_key(data: dict[str, Any]) -> str | None:
    """저장하려는 장소의 **장소 id** 근거(`kakao:…`/`naver:…`)만 골라 돌려준다.

    - 분석 작업이 넘긴 `canonical_place_key`(= `provider_place_id`)를 먼저 본다.
    - 없으면 받은 `source_url`이 카카오·네이버 **지도 장소 링크**일 때 그 id를 읽는다.
      같은 영상·게시물 링크는 장소 id가 아니므로 여기서 걸리지 않는다.
    """
    explicit = (data.get("canonical_place_key") or "").strip()
    if explicit.startswith(("kakao:", "naver:")):
        return explicit
    derived = canonical_place_key(
        data.get("name"), data.get("region"), data.get("address"), data.get("source_url")
    ) or ""
    return derived if derived.startswith(("kakao:", "naver:")) else None


def _duplicate_place_row(conn: Connection, data: dict[str, Any], owner_id: str | None) -> Any:
    """`find_duplicate_place`의 판단을 이미 열린 연결 안에서 한다(저장 트랜잭션과 함께).

    2026-12-14: 비교에 쓰는 열만 읽는다. 예전에는 `SELECT *`로 내 장소 전부(원문·AI 요약·메뉴
    JSON 포함)를 받아 와, 저장할 때마다 수백 KB를 원격 DB에서 실어 날랐다(장소가 늘수록 저장이
    느려졌다). 같은 가게를 찾았을 때만 그 한 줄을 통째로 다시 읽어 돌려준다.
    """
    name = _slug(data.get("name"))
    address = _address_slug(data.get("address"))
    provider_key = _provider_place_key(data)
    lat, lng = data.get("lat"), data.get("lng")
    coords_exact = data.get("coord_accuracy") in ("exact", "manual")
    owner_clause, owner_params = _owner_where(owner_id)
    rows = conn.execute(
        f"SELECT {_DUPLICATE_SCAN_COLUMNS} FROM places WHERE {owner_clause} AND is_sample = 0"
        " ORDER BY created_at, id",
        owner_params,
    ).fetchall()
    nearest: tuple[float, str] | None = None
    for row in rows:
        item = dict(row)
        # 1) 같은 장소 id면 같은 가게다(링크 표기가 달라도 id가 같으면 붙는다).
        if provider_key and (item.get("canonical_place_key") or "").strip() == provider_key:
            return _full_place_row(conn, item["id"])
        # `source_url`은 원본 링크로 그대로 남기지만, 같은 영상·게시물 링크라는 것만으로
        # 같은 가게라고 보지 않는다. 한 영상에 서로 다른 가게가 여럿 나올 수 있기 때문이다.
        if name and _slug(item.get("name")) != name:
            continue
        if address and _address_slug(item.get("address")) == address:
            return _full_place_row(conn, item["id"])
        # 주소도 좌표도 없는 캡처·메모 저장은 이름과 동네로만 같은 곳을 가른다.
        if name and not address and not _address_slug(item.get("address")) \
                and _slug(item.get("region")) == _slug(data.get("region")):
            return _full_place_row(conn, item["id"])
        place_lat, place_lng = item.get("lat"), item.get("lng")
        if not coords_exact or lat is None or lng is None or place_lat is None or place_lng is None:
            continue
        if item.get("coord_accuracy") not in ("exact", "manual"):
            continue
        distance = distance_meters(lat, lng, place_lat, place_lng)
        if distance <= DUPLICATE_RADIUS_M and (nearest is None or distance < nearest[0]):
            nearest = (distance, item["id"])
    return _full_place_row(conn, nearest[1]) if nearest else None


def _full_place_row(conn: Connection, place_id: str) -> Any:
    """중복으로 판정된 장소의 전체 행(응답에 쓰는 필드까지)."""
    return conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()


class PlaceOwnerMissing(Exception):
    """인증 후 저장 전에 소유자 행이 사라졌다."""


def create_place_once(data: dict[str, Any], owner_id: str | None) -> tuple[dict[str, Any], bool]:
    """동일 사용자 저장을 직렬화하고 (장소, 기존 항목 여부)를 반환한다."""
    payload = {**data, "owner_id": owner_id}
    with get_conn() as conn:
        if conn.dialect == "sqlite":
            conn.execute("BEGIN IMMEDIATE")
        elif owner_id is None:
            # 로그인 전 로컬 체험은 잠글 사용자 행이 없다.
            conn.execute("SELECT pg_advisory_xact_lock(hashtext('places:anonymous'))").fetchone()
        else:
            owner = conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (owner_id,)).fetchone()
            if owner is None:
                raise PlaceOwnerMissing
        row = _duplicate_place_row(conn, payload, owner_id)
        if row is not None:
            return _row_to_place(row), True
        return _insert(conn, payload, commit=False), False


def find_duplicate_place(data: dict[str, Any], owner_id: str | None = None) -> dict[str, Any] | None:
    """이 사용자가 이미 저장한 같은 가게를 찾는다(링크·검색·일괄 저장 공통).

    근거가 강한 순서로 본다.
    1. 장소 id(`kakao:`/`naver:`, `provider_place_id`)가 같다.
    2. 이름과 주소가 같다(공백·기호 차이는 무시).
    3. 이름이 같고 좌표가 `DUPLICATE_RADIUS_M` 안이다(주소 표기가 달라도 같은 자리).

    이름만 같은 다른 지점(예: 성수점·연남점)은 주소도 좌표도 다르므로 걸리지 않는다.
    `source_url`(원본 영상·게시물 링크)은 장소를 가리키는 근거로 쓰지 않는다. 한 영상에서
    서로 다른 가게 두 곳을 담을 수 있어서, 링크가 같다는 것만으로는 같은 가게가 아니다.
    """
    with get_conn() as conn:
        row = _duplicate_place_row(conn, data, owner_id)
    return _row_to_place(row) if row else None


def save_source_photo(place_id: str, owner_id: str | None, source_url: str, photo_url: str) -> bool:
    owner, params = _owner_where(owner_id)
    with get_conn() as conn:
        updated = conn.execute(
            f"UPDATE places SET source_photo_url=? WHERE id=? AND source_url=? AND {owner}",
            [photo_url, place_id, source_url, *params],
        )
        return bool(updated.rowcount)


def save_venue_photo(place_id: str, provider_place_id: str | None) -> bool:
    """구글 사진 조회 결과를 장소에 남긴다(사진 바이트가 아니라 place id만).

    사진이 없거나 지점이 모호하면 id는 비우고 확인 시각만 채운다 — 한 달 동안 다시 부르지
    않기 위해서다. 일시 오류에는 이 함수를 부르지 않아 다음에 곧 다시 시도한다.
    """
    with get_conn() as conn:
        updated = conn.execute(
            "UPDATE places SET venue_photo_place_id=?, venue_photo_checked_at=? WHERE id=?",
            [provider_place_id, _now(), place_id],
        )
        return bool(updated.rowcount)


def update_place(place_id: str, changes: dict[str, Any], owner_id: str | None = None) -> dict[str, Any] | None:
    allowed = {
        "name", "region", "address", "category", "sub_category", "menus", "summary", "ai_summary", "tags",
        "note", "rating", "status", "lat", "lng", "coord_accuracy", "source_url", "station",
        "source_platform", "visited", "visited_at", "visit_verdict", "visit_note",
    }
    fields = {k: v for k, v in changes.items() if k in allowed}
    if "source_url" in fields:
        fields["source_photo_url"] = None
    # 상호·주소가 바뀌면 예전에 확인한 구글 지점이 같은 가게인지 보장할 수 없다. 다시 찾게 한다.
    if any(key in fields for key in ("name", "address")):
        fields["venue_photo_place_id"] = None
        fields["venue_photo_checked_at"] = None
    if not fields:
        return get_place(place_id, owner_id=owner_id)
    for key in ("menus", "tags"):
        if key in fields:
            fields[key] = _dump(fields[key])
    if "ai_summary" in fields:
        fields["ai_summary"] = _dump_json(fields["ai_summary"])
    if "category" in fields:
        fields["category"] = normalize_category(fields["category"])
    if "lat" in fields or "lng" in fields:
        fields.setdefault("coord_accuracy", "manual")
    if "name" in fields or "region" in fields or "address" in fields:
        current = get_place(place_id, owner_id=owner_id)
        if current:
            fields["canonical_place_key"] = canonical_place_key(
                fields.get("name", current["name"]),
                fields.get("region", current["region"]),
                fields.get("address", current["address"]),
                current["source_url"],
            )
    fields["updated_at"] = _now()

    visited = fields.pop("visited", None)
    if visited is not None:
        fields["status"] = "visited" if visited else "before"
    elif fields.get("status") is None:
        fields.pop("status", None)
    if "status" in fields:
        fields["visited"] = fields["status"] == "visited"

    assignments = {key: ("?", [value]) for key, value in fields.items()}
    active = "visited"
    if "visited" in fields:
        active = "TRUE" if fields["visited"] else "FALSE"
    for key in ("visit_verdict", "visit_note"):
        if fields.get("visited") is False:
            assignments[key] = ("NULL", [])
        elif key in fields:
            assignments[key] = (f"CASE WHEN {active} THEN ? END", [fields[key]])
    if fields.get("visited") is False:
        assignments["visited_at"] = ("NULL", [])
    elif "visited_at" in fields or fields.get("visited"):
        supplied = "NULLIF(?, '')" if "visited_at" in fields else "visited_at"
        params = [fields["visited_at"]] if "visited_at" in fields else []
        assignments["visited_at"] = (
            f"CASE WHEN {active} THEN COALESCE({supplied}, ?) END", [*params, fields["updated_at"]],
        )

    sets = ", ".join(f"{key} = {sql}" for key, (sql, _) in assignments.items())
    owner_clause, owner_params = _owner_where(owner_id)
    values = [value for _, params in assignments.values() for value in params]
    values.extend([place_id, *owner_params])
    with get_conn() as conn:
        cur = conn.execute(f"UPDATE places SET {sets} WHERE id = ? AND {owner_clause}", values)
        conn.commit()
        if cur.rowcount == 0:
            return None
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
    _bump_ranking_generation()
    return _row_to_place(row)


def delete_place(place_id: str, owner_id: str | None = None) -> bool:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        cur = conn.execute(f"DELETE FROM places WHERE id = ? AND {owner_clause}", [place_id, *owner_params])
        deleted = cur.rowcount > 0
        if deleted:
            conn.execute("UPDATE place_analysis_jobs SET saved_place_id=NULL WHERE saved_place_id=?", (place_id,))
            # 장소를 지우면 1곳 공유 링크도 함께 폐기한다(남은 스냅숏·메모 노출 방지, 2차 점검 H2).
            if owner_id:
                conn.execute(
                    "DELETE FROM place_shares WHERE place_id = ? AND owner_id = ?", (place_id, owner_id)
                )
            else:
                conn.execute("DELETE FROM place_shares WHERE place_id = ?", (place_id,))
            conn.execute("DELETE FROM collection_places WHERE place_id = ?", (place_id,))
            conn.execute("DELETE FROM outbound_clicks WHERE place_id = ?", (place_id,))
            conn.execute("DELETE FROM place_photos WHERE place_id = ?", (place_id,))
            conn.execute("DELETE FROM pin_likes WHERE place_id = ?", (place_id,))
            conn.execute("DELETE FROM pin_comments WHERE place_id = ?", (place_id,))
        conn.commit()
    if deleted:
        _bump_ranking_generation()
    return deleted


ANALYSIS_JOB_TTL_DAYS = 7


def purge_stale_analysis_jobs(days: int = ANALYSIS_JOB_TTL_DAYS) -> int:
    """오래된 공유 시트 분석 작업(붙여넣은 글·URL·결과)과 푸시 기록을 지운다(2차 점검 H1).

    서버 시작 때와 주기 작업에서 부른다. 진행 중(`queued`·`running`)인 작업은 기한이
    지났어도 건드리지 않고, 사용자가 저장한 장소(핀)는 이 작업과 무관하게 그대로 남는다.
    """
    try:
        span = max(1, int(days))
    except (TypeError, ValueError):
        span = ANALYSIS_JOB_TTL_DAYS
    cutoff = (datetime.now(KST) - timedelta(days=span)).isoformat(timespec="seconds")
    stale_filter = "created_at < ? AND status NOT IN ('queued', 'running')"
    with get_conn() as conn:
        conn.execute(
            "DELETE FROM analysis_push_deliveries WHERE job_id IN "
            f"(SELECT id FROM place_analysis_jobs WHERE {stale_filter})",
            (cutoff,),
        )
        cur = conn.execute(f"DELETE FROM place_analysis_jobs WHERE {stale_filter}", (cutoff,))
        conn.commit()
        return cur.rowcount or 0


# 장소 집계(내 통계) 한 벌. `stats()` 와 `me_overview()` 가 같은 SQL 을 쓴다.
_STATS_SELECT = """COUNT(*) AS total,
                   SUM(CASE WHEN status = 'before' THEN 1 ELSE 0 END) AS before,
                   SUM(CASE WHEN status = 'visited' THEN 1 ELSE 0 END) AS visited,
                   SUM(CASE WHEN visited AND visit_verdict = 'love' THEN 1 ELSE 0 END) AS love,
                   SUM(CASE WHEN visited AND visit_verdict = 'ok' THEN 1 ELSE 0 END) AS ok,
                   SUM(CASE WHEN visited AND visit_verdict = 'skip' THEN 1 ELSE 0 END) AS skip,
                   SUM(CASE WHEN is_sample = 1 THEN 1 ELSE 0 END) AS samples"""
_STATS_KEYS = ("total", "before", "visited", "samples", "love", "ok", "skip")


def _row_value(row: Any, key: str, default: Any = None) -> Any:
    """dict_row(dict)·sqlite3.Row 어느 쪽에서도 없는 키를 안전하게 읽는다."""
    if row is None:
        return default
    try:
        return row[key]
    except (KeyError, IndexError):
        return default


def _stats_dict(row: Any) -> dict[str, int]:
    return {key: int(_row_value(row, key) or 0) for key in _STATS_KEYS}


def stats(owner_id: str | None = None) -> dict[str, int]:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"SELECT {_STATS_SELECT} FROM places WHERE {owner_clause}",
            owner_params,
        ).fetchone()
    return _stats_dict(row)


def me_overview(owner_id: str | None, day: str) -> tuple[dict[str, int], dict[str, Any]]:
    """`/api/auth/me` 가 쓰는 통계·오늘 AI 사용량을 **한 번의 왕복**으로 읽는다.

    예전에는 `stats()` 와 `get_ai_usage()` 가 각각 연결·질의를 한 번씩 썼다(원격 DB 왕복 2회,
    실서버 190ms × 2). 한 문장에서 집계와 사용량을 함께 골라 왕복을 1회로 줄인다.
    """
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"""
            SELECT s.*,
                   a.used AS ai_used,
                   a.rewarded_count AS ai_rewarded_count,
                   a.last_reward_at AS ai_last_reward_at
            FROM (SELECT {_STATS_SELECT} FROM places WHERE {owner_clause}) AS s
            LEFT JOIN (SELECT used, rewarded_count, last_reward_at
                       FROM ai_daily_usage WHERE user_id = ? AND day = ?) AS a ON 1 = 1
            """,
            [*owner_params, owner_id, day],
        ).fetchone()
    last_reward = _row_value(row, "ai_last_reward_at")
    usage = {
        "day": day,
        "used": int(_row_value(row, "ai_used") or 0),
        "rewarded_count": int(_row_value(row, "ai_rewarded_count") or 0),
        "last_reward_at": int(last_reward) if last_reward is not None else None,
    }
    return _stats_dict(row), usage


def total_places() -> int:
    """전체 사용자 장소 수(헬스체크용 집계)."""
    with get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()
    return int(row["n"] or 0)


# --------------------------------------------------------------------------- #
# 익명 아웃바운드 클릭 카운터 (issue #13)
# 길찾기·제휴 링크 클릭 수만 센다. 누가 눌렀는지는 저장하지 않는다(개인 식별자 없음).
# --------------------------------------------------------------------------- #
OUTBOUND_EVENT_TYPES = ("kakao_route", "naver_route", "tmap_route", "affiliate_booking")


# 클릭 누적 UPSERT.
#
# `count = count + 1` 로 쓰면 **PostgreSQL 에서 500** 이 난다: `ON CONFLICT ... DO UPDATE`
# 안에서는 기존 행과 `excluded` 가 동시에 보여 `count` 가 어느 쪽인지 모호하다
# (`AmbiguousColumn: column reference "count" is ambiguous`). 운영은 PostgreSQL 이라
# 길찾기 버튼을 누를 때마다 이 요청이 500 이었다(2026-12-13 실서버 E2E 로 발견).
# 같은 파일의 다른 UPSERT(`used = ai_daily_usage.used + 1`)처럼 테이블 이름으로 한정한다.
# SQLite 는 모호하지 않아 단위 테스트로는 안 잡히므로, `tests/test_outbound_postgres_sql.py` 가
# 이 문장 모양을 지킨다.
_OUTBOUND_UPSERT = """
    INSERT INTO outbound_clicks (place_id, event_type, count, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT (place_id, event_type) DO UPDATE SET
        count = outbound_clicks.count + 1,
        updated_at = excluded.updated_at
    """


def record_outbound(place_id: str, event_type: str) -> int:
    """장소·유형별 클릭을 1 늘리고 누적 수를 돌려준다. 장소가 없으면 `0`(호출부가 404)."""
    if event_type not in OUTBOUND_EVENT_TYPES:
        raise ValueError(f"지원하지 않는 이벤트: {event_type}")
    with get_conn() as conn:
        if conn.execute("SELECT 1 FROM places WHERE id = ?", (place_id,)).fetchone() is None:
            return 0
        conn.execute(_OUTBOUND_UPSERT, (place_id, event_type, _now()))
        row = conn.execute(
            "SELECT count FROM outbound_clicks WHERE place_id = ? AND event_type = ?",
            (place_id, event_type),
        ).fetchone()
        conn.commit()
    return int(row["count"] or 0)


def outbound_count(place_id: str, event_type: str) -> int:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT count FROM outbound_clicks WHERE place_id = ? AND event_type = ?",
            (place_id, event_type),
        ).fetchone()
    return int(row["count"] or 0) if row else 0


def outbound_totals() -> dict[str, int]:
    """유형별 누적 합(운영 지표). 개인 단위 값은 만들지 않는다."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT event_type, SUM(count) AS total FROM outbound_clicks GROUP BY event_type"
        ).fetchall()
    return {row["event_type"]: int(row["total"] or 0) for row in rows}


def clear_outbound_clicks() -> None:
    """테스트용: 카운터를 비운다."""
    with get_conn() as conn:
        conn.execute("DELETE FROM outbound_clicks")


# --------------------------------------------------------------------------- #
# 공유·초대 웹 관심 클릭 (D-1, 개인정보 없음)
# --------------------------------------------------------------------------- #
_SHARE_INTEREST_UPSERT = """
    INSERT INTO share_interest_events (kind, target, ref, channel, day, count, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT (kind, target, ref, channel, day) DO UPDATE SET
        count = share_interest_events.count + 1,
        updated_at = excluded.updated_at
    """


def record_share_interest(
    kind: str,
    target: str,
    ref: str = "",
    channel: str = "web",
    day: str | None = None,
) -> int:
    """관심 클릭을 1 늘리고 **그 날·그 공유물의 누적 수**를 돌려준다.

    누가 눌렀는지는 저장하지 않는다. (종류, 공유물, ref, 채널, 날짜) 한 줄의 count만 쓴다.
    """
    from .services.share_interest import EVENT_KINDS

    if kind not in EVENT_KINDS:
        raise ValueError(f"지원하지 않는 이벤트: {kind}")
    today = day or _now()[:10]
    with get_conn() as conn:
        conn.execute(
            _SHARE_INTEREST_UPSERT,
            (kind, target or "", ref or "", channel or "web", today, _now()),
        )
        row = conn.execute(
            "SELECT count FROM share_interest_events "
            "WHERE kind = ? AND target = ? AND ref = ? AND channel = ? AND day = ?",
            (kind, target or "", ref or "", channel or "web", today),
        ).fetchone()
        conn.commit()
    return int(row["count"] or 0) if row else 0


def share_interest_totals(days: int = 7, *, kind: str | None = None) -> dict[str, Any]:
    """최근 `days`일 관심 클릭 합계(운영 지표). 공유물·ref 단위 목록은 돌려주지 않는다."""
    since = (datetime.now(KST) - timedelta(days=max(1, days) - 1)).strftime("%Y-%m-%d")
    query = (
        "SELECT kind, channel, SUM(count) AS total FROM share_interest_events "
        "WHERE day >= ?"
    )
    params: list[Any] = [since]
    if kind:
        query += " AND kind = ?"
        params.append(kind)
    query += " GROUP BY kind, channel"
    with get_conn() as conn:
        rows = conn.execute(query, tuple(params)).fetchall()
    totals: dict[str, int] = {}
    by_channel: dict[str, int] = {}
    for row in rows:
        total = int(row["total"] or 0)
        totals[str(row["kind"])] = totals.get(str(row["kind"]), 0) + total
        channel = str(row["channel"] or "web")
        by_channel[channel] = by_channel.get(channel, 0) + total
    return {"since": since, "days": max(1, days), "totals": totals, "by_channel": by_channel}


def clear_share_interest() -> None:
    """테스트용: 관심 클릭 카운터를 비운다."""
    with get_conn() as conn:
        conn.execute("DELETE FROM share_interest_events")


# --------------------------------------------------------------------------- #
# 랭킹 (canonical_place_key 기준 집계)
# --------------------------------------------------------------------------- #
RANKING_PERIOD_DAYS = {"week": 7, "month": 30}

# 집계 결과 60초 캐시. 쓰기가 생기면 `_ranking_generation`이 올라가 즉시 무효가 된다.
_ranking_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_ranking_generation = 0


def _bump_ranking_generation() -> None:
    """장소 쓰기(저장·수정·삭제) 뒤 랭킹 캐시를 통째로 무효화한다."""
    global _ranking_generation
    _ranking_generation += 1


def clear_ranking_cache() -> None:
    """테스트·재기동 시 캐시를 비운다."""
    _bump_ranking_generation()
    _ranking_cache.clear()


def _ranking_cache_ttl() -> float:
    """`PINMAP_RANKING_CACHE_TTL`(초). 0이면 캐시를 쓰지 않는다."""
    try:
        return float(os.environ.get("PINMAP_RANKING_CACHE_TTL", "60"))
    except ValueError:
        return 60.0


def _ranking_place_view(place: dict[str, Any]) -> dict[str, Any]:
    """랭킹 카드에 쓰는 **가게 사실**만(저장자 식별자·개인 문장·원문 링크는 넣지 않는다).

    대표 저장자의 `summary`(붙여넣은 캡션 문장)·자유 `tags`·`source_url`(인스타 원문)·
    `place_id` 는 다른 사람에게 나가면 안 되는 개인 기록이라 뺀다(2차 보안 점검 C3).
    """
    return {
        "name": place["name"],
        "region": place["region"],
        "address": place["address"],
        "category": place["category"],
        "menus": place["menus"],
        "lat": place["lat"],
        "lng": place["lng"],
        "coord_accuracy": place["coord_accuracy"],
        "station": place["station"],
        "source_platform": place["source_platform"],
    }


def rankings(
    limit: int = 20,
    period: str = "all",
    region: str | None = None,
    category: str | None = None,
    min_users: int = 0,
) -> list[dict[str, Any]]:
    """사람들이 많이 저장한 장소를 `canonical_place_key`로 묶어 센다.

    - 샘플 시드는 제외한다(가짜 데이터로 순위가 오염되지 않게).
    - 로그인 사용자 수(`user_count`)를 2차 정렬 기준으로 두어, 한 사람이 여러 번 저장한
      장소가 1위로 올라오지 않게 한다.
    - 익명(토큰 없이) 저장은 `save_count`에만 들어가고 `user_count`에는 들어가지 않는다.
    - `min_users`(기본 0)는 표본 가드다. 서로 다른 저장자가 그 수보다 적으면 순위에서 뺀다.
      (한 명뿐인 장소를 "인기"로 노출하면 개인 취향이 드러나기 때문.)
    - 응답에는 장소 정보와 집계 수치만 담고, 저장자 식별자는 넣지 않는다.
    """
    ttl = _ranking_cache_ttl()
    # 백엔드(파일) 단위로도 키를 나눈다(테스트·멀티 프로세스에서 다른 DB를 섞지 않게).
    cache_key = (
        f"{backend_label()}:{_ranking_generation}:{int(limit)}:{period}:"
        f"{region or ''}:{category or ''}:{int(min_users)}"
    )
    if ttl > 0:
        cached = _ranking_cache.get(cache_key)
        if cached and time.monotonic() - cached[0] < ttl:
            return [dict(item) for item in cached[1]]

    window_days = RANKING_PERIOD_DAYS.get(period)
    where = ["canonical_place_key IS NOT NULL", "is_sample = 0"]
    # 기간 필터가 있으면 지난 구간까지 함께 읽어 증감(trend)을 계산한다.
    # sqlite3는 이름·위치 플레이스홀더를 섞을 수 없어 전부 이름으로 넘긴다.
    params: dict[str, Any] = {"fetch_limit": int(max(limit, min(limit * 5, 250)))}
    having = ""
    if window_days:
        now = datetime.now(KST)
        params["current_start"] = (now - timedelta(days=window_days)).isoformat(timespec="seconds")
        params["previous_start"] = (now - timedelta(days=window_days * 2)).isoformat(timespec="seconds")
        where.append("created_at >= :previous_start")
        having = "HAVING SUM(CASE WHEN created_at >= :current_start THEN 1 ELSE 0 END) > 0"
        aggregates = """
               SUM(CASE WHEN created_at >= :current_start THEN 1 ELSE 0 END) AS save_count,
               COUNT(DISTINCT CASE WHEN created_at >= :current_start THEN owner_id END) AS user_count,
               SUM(CASE WHEN created_at < :current_start THEN 1 ELSE 0 END) AS previous_save_count,
               MAX(CASE WHEN created_at >= :current_start THEN created_at END) AS last_saved_at"""
    else:
        aggregates = """
               COUNT(*) AS save_count,
               COUNT(DISTINCT owner_id) AS user_count,
               NULL AS previous_save_count,
               MAX(created_at) AS last_saved_at"""
    if region:
        where.append("region = :region")
        params["region"] = region
    if category:
        where.append("category = :category")
        params["category"] = category

    sql = f"""
        SELECT canonical_place_key AS key,
               {aggregates}
        FROM places
        WHERE {" AND ".join(where)}
        GROUP BY canonical_place_key
        {having}
        ORDER BY save_count DESC, user_count DESC, last_saved_at DESC
        LIMIT :fetch_limit
    """
    with get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()

    keys = [row["key"] for row in rows]
    representatives: dict[str, dict[str, Any]] = {}
    if keys:
        placeholders = ", ".join("?" for _ in keys)
        with get_conn() as conn:
            place_rows = conn.execute(
                f"SELECT * FROM places WHERE canonical_place_key IN ({placeholders}) ORDER BY created_at DESC",
                keys,
            ).fetchall()
        for row in place_rows:
            place = _row_to_place(row)
            representatives.setdefault(place["canonical_place_key"], place)

    items: list[dict[str, Any]] = []
    for row in rows:
        place = representatives.get(row["key"])
        if not place:
            continue
        save_count = int(row["save_count"] or 0)
        user_count = int(row["user_count"] or 0)
        if min_users > 0 and user_count < min_users:
            continue
        previous = row["previous_save_count"]
        trend = None if previous is None else {"previous_save_count": int(previous), "change": save_count - int(previous)}
        items.append(
            {
                "rank": len(items) + 1,
                "key": row["key"],
                "save_count": save_count,
                "user_count": user_count,
                "trend": trend,
                "last_saved_at": row["last_saved_at"],
                **_ranking_place_view(place),
            }
        )
        if len(items) >= limit:
            break

    if ttl > 0:
        if len(_ranking_cache) > 512:  # 필터 조합이 많은 서버에서도 무한히 자라지 않게
            _ranking_cache.clear()
        _ranking_cache[cache_key] = (time.monotonic(), [dict(item) for item in items])
    return items


def representative_place(canonical_key: str) -> dict[str, Any] | None:
    """랭킹 항목의 대표 장소(가장 최근에 저장된 실제 장소). 1탭 담기의 복사 원본."""
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT * FROM places
            WHERE canonical_place_key = ? AND is_sample = 0
            ORDER BY created_at DESC LIMIT 1
            """,
            (canonical_key,),
        ).fetchone()
    return _row_to_place(row) if row else None


def saved_place_ids(keys: list[str], owner_id: str | None = None) -> dict[str, str]:
    """내 지도에 이미 있는 랭킹 항목: `{canonical_place_key: place_id}`."""
    if not keys:
        return {}
    owner_clause, owner_params = _owner_where(owner_id)
    placeholders = ", ".join("?" for _ in keys)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT id, canonical_place_key FROM places "
            f"WHERE canonical_place_key IN ({placeholders}) AND {owner_clause} AND is_sample = 0",
            [*keys, *owner_params],
        ).fetchall()
    return {row["canonical_place_key"]: row["id"] for row in rows}


def _copy_place_for_owner(canonical_key: str, source: dict[str, Any], owner_id: str | None) -> dict[str, Any]:
    """랭킹·시드 항목을 내 지도에 1탭으로 복사한다(멱등: 같은 키가 있으면 그 장소)."""
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        row = conn.execute(
            f"""
            SELECT * FROM places
            WHERE canonical_place_key = ? AND {owner_clause}
            ORDER BY created_at ASC LIMIT 1
            """,
            [canonical_key, *owner_params],
        ).fetchone()
        if row is not None:
            return {"place": _row_to_place(row), "created": False}
        place = _insert(
            conn,
            {
                "owner_id": owner_id,
                "canonical_place_key": canonical_key,
                "name": source["name"],
                "region": source["region"],
                "address": source["address"],
                "category": source["category"],
                "menus": source.get("menus") or [],
                # 남의 캡션 문장·자유 태그·원문 링크는 복사하지 않는다(C3).
                "summary": None,
                "tags": [],
                "note": None,
                "rating": 0,
                "status": "before",
                "lat": source.get("lat"),
                "lng": source.get("lng"),
                "coord_accuracy": source.get("coord_accuracy"),
                "source_url": None,
                "source_platform": source.get("source_platform"),
                "station": source.get("station"),
            },
            commit=False,
        )
        conn.commit()
    return {"place": place, "created": True}


def save_seed_place(canonical_key: str, source: dict[str, Any], owner_id: str | None = None) -> dict[str, Any]:
    """핫플 시드(출시 초기 에디터 추천)를 내 지도에 담는다.

    실제 사용자 저장이 모자라 순위가 비어 있을 때 서버가 내려주는 항목이라도,
    담는 순간부터는 **내 장소**다. 공공데이터에서 확인한 주소·좌표만 시드로 쓴다.
    """
    return _copy_place_for_owner(canonical_key, source, owner_id)


def ranking_key_allowed(canonical_key: str, min_users: int = 3) -> bool:
    """지금 랭킹에 실제로 보이는 키인지(임의 키로 남의 장소를 복사하는 IDOR 방지, C3)."""
    if not canonical_key:
        return False
    return any(item["key"] == canonical_key for item in rankings(limit=200, period="all", min_users=min_users))


def save_from_ranking(
    canonical_key: str, owner_id: str | None = None, *, min_users: int = 3
) -> dict[str, Any] | None:
    """랭킹 항목을 내 지도에 1탭으로 복사 저장한다(멱등).

    **지금 랭킹에 있는 키만** 담을 수 있다(키 형식이 추측 가능해도 아무 키나 복사하지 못하게).
    복사할 때 개인 기록(캡션 요약·자유 태그·원문 링크)은 가져오지 않는다.
    이미 같은 `canonical_place_key`가 내 지도에 있으면 새로 만들지 않고 그 장소를 돌려준다.
    반환: `{"place": ..., "created": True|False}`, 랭킹에도 내 지도에도 없으면 `None`.
    """
    if not ranking_key_allowed(canonical_key, min_users):
        return None
    source = representative_place(canonical_key)
    if source is None:
        return None
    return _copy_place_for_owner(canonical_key, source, owner_id)


# --------------------------------------------------------------------------- #
# 장소 사진 (핀맵 보완: 음식·분위기 사진 + 한줄 메모)
# --------------------------------------------------------------------------- #
# 사진은 장소에 최대 5장. 본문은 base64 문자열로 두고(소형 이미지 1~2MB),
# 응답에는 추측하기 어려운 사진 id로 만든 주소만 내보낸다(`/api/photos/{id}`).
PHOTO_MAX_PER_PLACE = 5
PHOTO_MAX_BYTES = 2_000_000
PHOTO_MIME_TYPES = ("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif")
PHOTO_CAPTION_MAX = 40

PHOTO_COLUMNS = "id, place_id, kind, mime, caption, width, height, byte_size, created_at"
PHOTO_KINDS = ("place", "visit")


def make_photo_id() -> str:
    """링크를 아는 사람만 볼 수 있게 추측하기 어려운 사진 id(24자 hex)."""
    return f"ph_{secrets.token_hex(12)}"


def public_photo_view(photo: dict[str, Any]) -> dict[str, Any]:
    """남에게 보여 주는 사진(공유 지도·공유 폴더·파티). 사진 설명(caption)은 주인만 본다."""
    view = photo_view(photo, ttl=_public_photo_url_ttl())
    view.pop("caption", None)
    return view


def place_in_public_share(place_id: str) -> bool:
    """이 장소가 지금 **공개 링크**로 나가 있는지(장소 1곳 공유·공유 지도·공유 폴더).

    같은 장소를 담은 사람이 여럿이어도, 공유를 켠 사람이 없으면 False 다.
    """
    if not place_id:
        return False
    with get_conn() as conn:
        if conn.execute("SELECT 1 FROM place_shares WHERE place_id = ? LIMIT 1", (place_id,)).fetchone():
            return True
        # 공유 지도는 place_ids_json 에 장소 id 를 그대로 담는다(따옴표로 감싸 정확히 찾는다).
        if conn.execute(
            "SELECT 1 FROM shared_collections WHERE place_ids_json LIKE ? LIMIT 1", (f'%"{place_id}"%',)
        ).fetchone():
            return True
        if conn.execute(
            "SELECT 1 FROM collections c JOIN collection_places cp ON cp.collection_id = c.id "
            "WHERE cp.place_id = ? AND c.share_code IS NOT NULL LIMIT 1",
            (place_id,),
        ).fetchone():
            return True
    return False


def can_view_place_photo(photo: dict[str, Any], viewer_id: str | None) -> bool:
    """사진 한 장을 이 사람이 볼 수 있는지(App Store 심사 전 프라이버시 보강).

    - 올린 사람·그 장소의 주인은 언제나 볼 수 있다.
    - 방문 사진(kind="visit")처럼 개인 기록 사진은 주인만 본다.
    - 그 밖에는 **지금 공개 링크로 나가 있는 장소**의 사진만, 또는 그 장소가 후보로 올라간
      파티의 멤버만 볼 수 있다. 사진 id 를 아는 것만으로는 열리지 않는다.
    """
    place_id = photo.get("place_id")
    if not place_id:
        return False
    # 로그인 전(로컬 체험) 범위는 owner_id IS NULL 이다(_owner_where). 같은 범위면 주인이다.
    same = (photo.get("owner_id") or None) == (viewer_id or None)
    if same:
        return True
    if (photo.get("kind") or "place") != "place":
        return False
    with get_conn() as conn:
        row = conn.execute("SELECT owner_id, is_sample FROM places WHERE id = ?", (place_id,)).fetchone()
        if row is not None:
            if (row["owner_id"] or None) == (viewer_id or None):
                return True
            if row["is_sample"]:
                return True
        if viewer_id and conn.execute(
            "SELECT 1 FROM party_places pp JOIN party_members pm ON pm.party_id = pp.party_id "
            "WHERE pp.place_id = ? AND pm.user_id = ? LIMIT 1",
            (place_id, viewer_id),
        ).fetchone():
            return True
    return place_in_public_share(place_id)


PHOTO_URL_TTL_DEFAULT = 3600
PUBLIC_PHOTO_URL_TTL_DEFAULT = 600


def _photo_url_ttl() -> int:
    """내 장소 사진 주소의 유효 시간(초). 기본 1시간, `PINMAP_PHOTO_URL_TTL`로 조정."""
    try:
        return max(60, int(os.environ.get("PINMAP_PHOTO_URL_TTL", str(PHOTO_URL_TTL_DEFAULT))))
    except ValueError:
        return PHOTO_URL_TTL_DEFAULT


def _public_photo_url_ttl() -> int:
    """공유·폴더·파티처럼 남에게 보여 주는 사진 주소의 유효 시간(초). 기본 10분."""
    try:
        return max(60, int(os.environ.get("PINMAP_PUBLIC_PHOTO_URL_TTL", str(PUBLIC_PHOTO_URL_TTL_DEFAULT))))
    except ValueError:
        return PUBLIC_PHOTO_URL_TTL_DEFAULT


def photo_url_expires(now: int, ttl: int) -> int:
    """사진 주소의 만료 시각. 같은 창(버킷) 안에서는 **언제 물어도 같은 값**을 준다.

    사진 주소는 id마다 다른 서명(`s=`)이 붙고 서명에 만료(`e=`)가 들어간다. 만료를 요청마다
    `now + ttl` 로 새로 계산하면, 30초마다 폴링하는 파티·공유 지도에서 주소가 매번 바뀌어
    `expo-image`·HTTP 캐시가 계속 빗나간다(사진을 전부 다시 내려받는다).

    TTL의 절반을 한 칸으로 잡고 그 칸 안에서는 같은 만료 시각을 쓰면 주소가 그대로라
    캐시가 살아 있고, 남은 유효 시간은 항상 TTL의 절반 이상이다(3차 점검 #4).
    """
    ttl = max(1, int(ttl))
    bucket = max(1, ttl // 2)
    # 두 칸 앞 경계로 올림한다: 남은 시간이 (bucket, 2*bucket] = (TTL/2, TTL] 이 된다.
    return (int(now) // bucket + 2) * bucket


def photo_view(photo: dict[str, Any], *, ttl: int | None = None) -> dict[str, Any]:
    """사진 한 장의 응답 형태. 픽셀 데이터는 넣지 않는다.

    주소에는 이 사진만을 위한 서명(`s=`)과 만료 시각(`e=`)을 붙인다. 앱은 이미지를
    헤더 없이 받아 오므로, 사진 id만으로 열리지 않게 하려면 주소 자체가 **짧은 티켓**이
    되어야 한다(2차 보안 점검 H4). 만료가 지나면 다시 받아야 하므로, 공유를 끄거나
    폴더·파티에서 나간 뒤에도 오래된 사진 주소가 계속 열리는 일이 줄어든다.
    만료 시각은 TTL 버킷에 맞춰 올림해서, 같은 창 안의 재요청(30초 폴링)은 같은 주소를
    받아 이미지 캐시를 그대로 쓴다(3차 점검 #4).
    """
    from .auth import photo_signature  # auth 가 db 를 쓰므로 함수 안에서 불러 온다.

    expires = photo_url_expires(int(time.time()), int(ttl if ttl is not None else _photo_url_ttl()))
    signature = photo_signature(photo["id"], expires)
    ticket = f"e={expires}&s={signature}"
    return {
        "id": photo["id"],
        "url": f"/api/photos/{photo['id']}?{ticket}",
        # 목록 카드·핀용 작은 사진. 상세·사진 보기는 원본(url)을 쓴다.
        "thumb_url": f"/api/photos/{photo['id']}?w=200&{ticket}",
        "kind": photo.get("kind") or "place",
        "caption": photo.get("caption"),
        "width": photo.get("width"),
        "height": photo.get("height"),
        "byte_size": int(photo.get("byte_size") or 0),
        "created_at": photo["created_at"],
    }


def photos_for_places(
    place_ids: Iterable[str], kind: str = "place"
) -> dict[str, list[dict[str, Any]]]:
    """여러 장소의 사진을 한 번에 읽어 `{place_id: [photo, …]}`로 묶는다(목록 N+1 방지).

    기본은 일반 사진(kind='place')만이다. 방문 사진은 `kind='visit'`으로 따로 읽는다.
    """
    ids = [str(place_id) for place_id in dict.fromkeys(place_ids)]
    if not ids:
        return {}
    placeholders = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {PHOTO_COLUMNS} FROM place_photos WHERE place_id IN ({placeholders}) AND kind = ? "
            f"ORDER BY created_at ASC, id ASC",
            [*ids, kind],
        ).fetchall()
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(row["place_id"], []).append(photo_view(dict(row)))
    return grouped


def visit_photos_for_places(place_ids: Iterable[str]) -> dict[str, list[dict[str, Any]]]:
    """여러 장소의 방문 사진(kind='visit')을 한 번에 읽는다."""
    return photos_for_places(place_ids, kind="visit")


def photos_for_places_both(
    place_ids: Iterable[str],
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
    """한 장소(또는 여러 장소)의 **일반 사진과 방문 사진을 한 번의 질의**로 읽는다.

    `place_view` 는 사진과 방문 사진을 따로 불러 원격 DB 왕복이 2번이었다(장소 하나를
    돌려주는 저장·상세 응답에서 요청당 약 0.19초). 종류(`kind`)는 행에 따라 가른다.
    """
    ids = [str(place_id) for place_id in dict.fromkeys(place_ids)]
    if not ids:
        return {}, {}
    placeholders = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT {PHOTO_COLUMNS} FROM place_photos WHERE place_id IN ({placeholders}) "
            f"ORDER BY created_at ASC, id ASC",
            ids,
        ).fetchall()
    places_photos: dict[str, list[dict[str, Any]]] = {}
    visits: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        item = dict(row)
        bucket = visits if item.get("kind") == "visit" else places_photos
        bucket.setdefault(item["place_id"], []).append(photo_view(item))
    return places_photos, visits


def count_place_photos(place_id: str, kind: str = "place") -> int:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM place_photos WHERE place_id = ? AND kind = ?", (place_id, kind),
        ).fetchone()
    return int(row["n"] or 0)


def add_place_photo(
    place_id: str,
    *,
    owner_id: str | None,
    mime: str,
    data_base64: str,
    caption: str | None = None,
    width: int | None = None,
    height: int | None = None,
    byte_size: int | None = None,
    kind: str = "place",
) -> dict[str, Any] | None:
    """장소 사진을 저장한다. 장소가 내 범위에 없으면 `None`(호출부가 404).

    장수 제한은 여기서 다시 확인한다(라우트 검증과 별개로 동시 요청에도 5장을 넘기지 않게).
    일반 사진('place')과 방문 사진('visit')은 장수를 따로 센다.
    """
    if kind not in PHOTO_KINDS:
        raise ValueError("photo_kind")
    if get_place(place_id, owner_id=owner_id) is None:
        return None
    if count_place_photos(place_id, kind) >= PHOTO_MAX_PER_PLACE:
        raise ValueError("photo_limit")
    photo_id = make_photo_id()
    size = int(byte_size or max(0, len(data_base64) * 3 // 4))
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO place_photos (id, place_id, owner_id, kind, mime, caption, width, height, byte_size,
                                      data_base64, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (photo_id, place_id, owner_id, kind, mime, caption, width, height, size, data_base64, _now()),
        )
        conn.commit()
        row = conn.execute(f"SELECT {PHOTO_COLUMNS} FROM place_photos WHERE id = ?", (photo_id,)).fetchone()
    return photo_view(dict(row)) if row else None


def get_place_photo(photo_id: str) -> dict[str, Any] | None:
    """사진 원본(서빙용). id를 모르면 열 수 없다."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id, place_id, owner_id, kind, mime, caption, data_base64 FROM place_photos WHERE id = ?",
            (photo_id,),
        ).fetchone()
    return dict(row) if row else None


def delete_place_photo(photo_id: str, place_id: str, owner_id: str | None = None) -> bool:
    """사진을 지운다. 장소 소유자만 지울 수 있다."""
    if get_place(place_id, owner_id=owner_id) is None:
        return False
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM place_photos WHERE id = ? AND place_id = ?", (photo_id, place_id))
        conn.commit()
        return cur.rowcount > 0


# --------------------------------------------------------------------------- #
# 공유 지도·코스 (issue #11)
# --------------------------------------------------------------------------- #
# 짧은 공유 코드. 헷갈리는 글자(0/o/1/l/i)를 뺀 알파벳 31자 × 8자리 ≈ 40비트.
SHARE_SLUG_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
SHARE_SLUG_LENGTH = 8
SHARE_MAX_PLACES = 500
SHARE_TITLE_MAX = 60


def make_share_slug(length: int = SHARE_SLUG_LENGTH) -> str:
    """추측하기 어려운 짧은 공유 코드. 링크를 아는 사람만 열람할 수 있는 유일한 열쇠다."""
    return "".join(secrets.choice(SHARE_SLUG_ALPHABET) for _ in range(length))


# collections는 사용자 폴더이고 shared_collections는 기존 전체 지도·코스 공유다.
def _folder_row(
    conn: Connection, collection_id: str, user_id: str | None, *, lock: bool = False, member: bool = False
):
    """내 폴더 행. `member=True`면 초대받아 함께 편집하는 폴더도 포함한다."""
    suffix = " FOR UPDATE" if lock and conn.dialect == "postgres" else ""
    if member and user_id is not None:
        return conn.execute(
            "SELECT * FROM collections WHERE id = ? AND (user_id = ? OR id IN "
            "(SELECT collection_id FROM collection_members WHERE user_id = ?))" + suffix,
            (collection_id, user_id, user_id),
        ).fetchone()
    owner, params = _owner_where(user_id, "user_id")
    return conn.execute(
        f"SELECT * FROM collections WHERE id = ? AND {owner}{suffix}", [collection_id, *params],
    ).fetchone()


def folder_role(collection_id: str, user_id: str | None) -> str | None:
    """폴더에서의 내 역할: 'owner' | 'editor' | None(권한 없음)."""
    if user_id is None:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT user_id FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if row is None:
            return None
        if row["user_id"] == user_id:
            return "owner"
        member = conn.execute(
            "SELECT role FROM collection_members WHERE collection_id = ? AND user_id = ?",
            (collection_id, user_id),
        ).fetchone()
    return (member["role"] or "editor") if member else None


def collection_member_count(collection_id: str) -> int:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM collection_members WHERE collection_id = ?", (collection_id,),
        ).fetchone()
    return int(row["n"] or 0)


def collections_overview(
    collection_ids: list[str], viewer_id: str | None, *, preview_size: int = 3,
) -> dict[str, Any]:
    """폴더 여러 개의 역할·장소·대표 사진·멤버 수를 **한 번씩의 질의**로 모은다.

    예전에는 `GET /api/folders` 가 폴더마다 역할(1)·장소(1)·사진(1)·멤버 수(1)를 따로
    조회해, 폴더 4개에 원격 DB 왕복이 13번(실서버 1.7~2.3초)이었다. 이제 폴더 수와 상관없이
    5번이다(목록 1 + 역할 1 + 멤버 수 1 + 장소 1 + 사진 1).

    돌려주는 모양:
    `{"roles": {id: "owner"|"editor"|None}, "places": {id: [place, …]},`
    `"photos": {place_id: [photo, …]}, "member_counts": {id: n}}`
    """
    empty = {"roles": {}, "places": {}, "photos": {}, "member_counts": {}}
    ids = [str(cid) for cid in dict.fromkeys(collection_ids) if cid]
    if not ids:
        return empty
    placeholders = ", ".join("?" for _ in ids)
    roles: dict[str, str | None] = {}
    member_counts: dict[str, int] = {cid: 0 for cid in ids}
    with get_conn() as conn:
        if viewer_id is not None:
            for row in conn.execute(
                f"SELECT collection_id, role FROM collection_members WHERE user_id = ? "
                f"AND collection_id IN ({placeholders})",
                [viewer_id, *ids],
            ).fetchall():
                roles[row["collection_id"]] = row["role"] or "editor"
        for row in conn.execute(
            f"SELECT collection_id, COUNT(*) AS n FROM collection_members "
            f"WHERE collection_id IN ({placeholders}) GROUP BY collection_id",
            ids,
        ).fetchall():
            member_counts[row["collection_id"]] = int(row["n"] or 0)
        place_rows = conn.execute(
            f"SELECT cp.collection_id AS folder_id, p.* FROM collection_places cp "
            f"JOIN places p ON p.id = cp.place_id WHERE cp.collection_id IN ({placeholders}) "
            f"ORDER BY cp.collection_id, cp.position, cp.place_id",
            ids,
        ).fetchall()
    places: dict[str, list[dict[str, Any]]] = {cid: [] for cid in ids}
    for row in place_rows:
        item = dict(row)
        folder_id = item.pop("folder_id")
        places.setdefault(folder_id, []).append(_row_to_place(item))
    # 대표 사진은 앞 `preview_size`곳만 필요하다(목록 카드는 3장 콜라주).
    wanted = [
        place["id"]
        for folder_id in ids
        for place in places.get(folder_id, [])[:preview_size]
    ]
    photos = photos_for_places(wanted) if wanted else {}
    return {"roles": roles, "places": places, "photos": photos, "member_counts": member_counts}


def _begin_folder_write(conn: Connection) -> None:
    if conn.dialect == "sqlite":
        conn.execute("BEGIN IMMEDIATE")


def create_collection(
    user_id: str | None, title: str, emoji: str | None = None, *, place_ids: list[str] | None = None,
    color: str | None = None, reuse_owned_title: bool = False,
) -> dict[str, Any]:
    now = _now()
    folder = {"id": f"fd_{uuid.uuid4().hex[:8]}", "user_id": user_id, "title": title,
              "emoji": emoji, "color": color, "share_code": None, "created_at": now, "updated_at": now}
    with get_conn() as conn:
        _begin_folder_write(conn)
        if user_id is not None and conn.dialect == "postgres":
            conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (user_id,))
        if reuse_owned_title and user_id is not None:
            # 공유 확장과 앱 재전송이 겹쳐도 같은 계정의 쓰기 잠금 안에서 확인한다.
            existing = conn.execute(
                "SELECT * FROM collections WHERE user_id = ? AND TRIM(title) = ? "
                "ORDER BY updated_at DESC, id LIMIT 1", (user_id, title.strip()),
            ).fetchone()
            if existing is not None:
                return dict(existing)
        conn.execute(
            "INSERT INTO collections (id, user_id, title, emoji, color, created_at, updated_at) "
            "VALUES (:id, :user_id, :title, :emoji, :color, :created_at, :updated_at)", folder,
        )
        if place_ids:
            _add_folder_places(conn, folder["id"], place_ids, user_id)
        row = _folder_row(conn, folder["id"], user_id)
    return dict(row)


def get_collection(collection_id: str, user_id: str | None = None) -> dict[str, Any] | None:
    """폴더 하나. 함께 편집하는 사람도 볼 수 있다."""
    with get_conn() as conn:
        row = _folder_row(conn, collection_id, user_id, member=True)
    return dict(row) if row else None


def list_collections(user_id: str | None, limit: int = 100) -> list[dict[str, Any]]:
    """내가 만든 폴더 + 초대받아 함께 편집하는 폴더(최신 순)."""
    if user_id is None:
        owner, params = _owner_where(user_id, "user_id")
        sql, values = f"SELECT * FROM collections WHERE {owner}", params
    else:
        sql = (
            "SELECT * FROM collections WHERE user_id = ? OR id IN "
            "(SELECT collection_id FROM collection_members WHERE user_id = ?)"
        )
        values = [user_id, user_id]
    with get_conn() as conn:
        rows = conn.execute(
            f"{sql} ORDER BY created_at DESC, id DESC LIMIT ?", [*values, limit],
        ).fetchall()
    return [dict(row) for row in rows]


def update_collection(collection_id: str, changes: dict[str, Any], user_id: str | None) -> dict[str, Any] | None:
    """폴더 수정. 함께 편집하는 사람은 이름·이모지·색을 바꿀 수 있고,
    공유 코드는 주인만 바꿀 수 있다.
    """
    role = folder_role(collection_id, user_id)
    if role is None:
        return None
    allowed = {"title", "emoji", "color"}
    if role == "owner":
        allowed.add("share_code")
    fields = {key: value for key, value in changes.items() if key in allowed}
    if not fields:
        return get_collection(collection_id, user_id)
    fields["updated_at"] = _now()
    assignments = ", ".join(f"{key} = ?" for key in fields)
    with get_conn() as conn:
        conn.execute(
            f"UPDATE collections SET {assignments} WHERE id = ?", [*fields.values(), collection_id],
        )
        row = _folder_row(conn, collection_id, user_id, member=True)
    return dict(row) if row else None


def delete_collection(collection_id: str, user_id: str | None) -> bool:
    owner, params = _owner_where(user_id, "user_id")
    with get_conn() as conn:
        cur = conn.execute(f"DELETE FROM collections WHERE id = ? AND {owner}", [collection_id, *params])
        if not cur.rowcount:
            return False
        conn.execute("DELETE FROM collection_places WHERE collection_id = ?", (collection_id,))
        if _table_exists(conn, "collection_members"):
            conn.execute("DELETE FROM collection_members WHERE collection_id = ?", (collection_id,))
    return True


def _collection_place_rows(conn: Connection, collection_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT p.* FROM collection_places cp JOIN places p ON p.id = cp.place_id "
        "WHERE cp.collection_id = ? ORDER BY cp.position, cp.place_id", (collection_id,),
    ).fetchall()
    return [_row_to_place(row) for row in rows]


def collection_place_rows(collection_id: str) -> list[dict[str, Any]]:
    with get_conn() as conn:
        return _collection_place_rows(conn, collection_id)


def collection_place_ids(collection_id: str) -> list[str]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT place_id FROM collection_places WHERE collection_id = ? ORDER BY position, place_id",
            (collection_id,),
        ).fetchall()
    return [row["place_id"] for row in rows]


def collection_add_places(collection_id: str, place_ids: list[str], user_id: str | None) -> int | None:
    with get_conn() as conn:
        _begin_folder_write(conn)
        if not _folder_row(conn, collection_id, user_id, lock=True, member=True):
            return None
        return _add_folder_places(conn, collection_id, place_ids, user_id)


def _add_folder_places(conn: Connection, collection_id: str, place_ids: list[str], user_id: str | None) -> int:
    owner, params = _owner_where(user_id)
    place_ids = list(dict.fromkeys(place_ids))
    if not place_ids:
        return 0
    marks = ", ".join("?" for _ in place_ids)
    lock = " FOR KEY SHARE" if conn.dialect == "postgres" else ""
    valid = {row["id"] for row in conn.execute(
        f"SELECT id FROM places WHERE {owner} AND id IN ({marks}){lock}", [*params, *place_ids],
    ).fetchall()}
    position = conn.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 AS next FROM collection_places WHERE collection_id = ?",
        (collection_id,),
    ).fetchone()["next"]
    now = _now()
    changed = False
    for place_id in place_ids:
        if place_id not in valid:
            continue
        cur = conn.execute(
            "INSERT INTO collection_places (collection_id, place_id, position, added_at) "
            "VALUES (?, ?, ?, ?) ON CONFLICT (collection_id, place_id) DO NOTHING",
            (collection_id, place_id, position, now),
        )
        if cur.rowcount:
            position += 1
            changed = True
    if changed:
        conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (now, collection_id))
    return len(valid)


def collection_remove_place(collection_id: str, place_id: str, user_id: str | None) -> bool:
    with get_conn() as conn:
        _begin_folder_write(conn)
        if not _folder_row(conn, collection_id, user_id, lock=True, member=True):
            return False
        cur = conn.execute(
            "DELETE FROM collection_places WHERE collection_id = ? AND place_id = ?", (collection_id, place_id),
        )
        if cur.rowcount:
            conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (_now(), collection_id))
    return True


def ensure_collection_share_code(collection_id: str, user_id: str | None) -> dict[str, Any] | None:
    with get_conn() as conn:
        _begin_folder_write(conn)
        row = _folder_row(conn, collection_id, user_id, lock=True)
        if not row:
            return None
        folder = dict(row)
        if folder["share_code"]:
            return folder
        for _ in range(8):
            code = make_share_slug()
            now = _now()
            conn.execute("SAVEPOINT folder_share")
            try:
                conn.execute(
                    "UPDATE collections SET share_code = ?, updated_at = ? WHERE id = ?", (code, now, collection_id),
                )
            except Exception as exc:
                conn.execute("ROLLBACK TO SAVEPOINT folder_share")
                conn.execute("RELEASE SAVEPOINT folder_share")
                if not (isinstance(exc, sqlite3.IntegrityError) or getattr(exc, "sqlstate", None) == "23505"):
                    raise
                continue
            conn.execute("RELEASE SAVEPOINT folder_share")
            return {**folder, "share_code": code, "updated_at": now}
    raise RuntimeError("폴더 공유 코드를 발급하지 못했습니다.")


def clear_collection_members(collection_id: str) -> int:
    """공유를 끌 때 기존 공동 편집자 권한을 회수한다(2차 보안 점검 H3)."""
    with get_conn() as conn:
        _begin_folder_write(conn)
        if not _table_exists(conn, "collection_members"):
            return 0
        cur = conn.execute("DELETE FROM collection_members WHERE collection_id = ?", (collection_id,))
        conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (_now(), collection_id))
        conn.commit()
        return cur.rowcount or 0


def leave_collection(collection_id: str, user_id: str) -> str | None:
    """폴더 id 로 공동 편집에서 나간다(공유를 꺼 share_code 가 없어도 나갈 수 있게, F8)."""
    with get_conn() as conn:
        _begin_folder_write(conn)
        folder = conn.execute(
            "SELECT id, user_id FROM collections WHERE id = ?", (collection_id,)
        ).fetchone()
        if folder is None:
            return None
        if folder["user_id"] == user_id:
            return "owner"
        if not _table_exists(conn, "collection_members"):
            return "absent"
        cur = conn.execute(
            "DELETE FROM collection_members WHERE collection_id = ? AND user_id = ?",
            (collection_id, user_id),
        )
        if cur.rowcount:
            conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (_now(), collection_id))
        conn.commit()
        return "left" if cur.rowcount else "absent"


def folders_for_places(
    place_ids: Iterable[str], user_id: str | None,
) -> dict[str, dict[str, Any]]:
    """장소마다 내가 볼 수 있는 폴더 중 첫 폴더의 id·색·이름. 지도 핀 색에 쓴다."""
    ids = [str(place_id) for place_id in dict.fromkeys(place_ids)]
    if not ids:
        return {}
    marks = ", ".join("?" for _ in ids)
    if user_id is None:
        scope, params = "c.user_id IS NULL", []
    else:
        scope = (
            "(c.user_id = ? OR c.id IN (SELECT collection_id FROM collection_members WHERE user_id = ?))"
        )
        params = [user_id, user_id]
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT cp.place_id, c.id, c.title, c.color FROM collection_places cp "
            f"JOIN collections c ON c.id = cp.collection_id "
            f"WHERE cp.place_id IN ({marks}) AND {scope} ORDER BY c.created_at ASC, c.id ASC",
            [*ids, *params],
        ).fetchall()
    found: dict[str, dict[str, Any]] = {}
    for row in rows:
        found.setdefault(row["place_id"], {
            "id": row["id"], "title": row["title"], "color": row["color"],
        })
    return found


def get_collection_by_share_code(code: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM collections WHERE share_code = ?", (code.lower(),)).fetchone()
    return dict(row) if row else None


def join_shared_folder(code: str, user_id: str) -> tuple[dict[str, Any], str] | None:
    """초대 코드로 공동 편집에 참여한다. 주인이면 그대로 'owner'로 돌려준다(멱등)."""
    with get_conn() as conn:
        _begin_folder_write(conn)
        folder = conn.execute(
            "SELECT * FROM collections WHERE share_code = ?", (code.lower(),),
        ).fetchone()
        if folder is None:
            return None
        if folder["user_id"] == user_id:
            return dict(folder), "owner"
        now = _now()
        conn.execute(
            "INSERT INTO collection_members (collection_id, user_id, role, joined_at) "
            "VALUES (?, ?, 'editor', ?) ON CONFLICT (collection_id, user_id) DO NOTHING",
            (folder["id"], user_id, now),
        )
        conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (now, folder["id"]))
        row = _folder_row(conn, folder["id"], user_id, member=True)
    return (dict(row), "editor") if row else None


def leave_shared_folder(code: str, user_id: str) -> str | None:
    """공동 편집에서 나간다. 폴더가 없으면 `None`, 참여 중이 아니면 'absent'."""
    with get_conn() as conn:
        _begin_folder_write(conn)
        folder = conn.execute(
            "SELECT id, user_id FROM collections WHERE share_code = ?", (code.lower(),),
        ).fetchone()
        if folder is None:
            return None
        if folder["user_id"] == user_id:
            return "owner"
        cur = conn.execute(
            "DELETE FROM collection_members WHERE collection_id = ? AND user_id = ?",
            (folder["id"], user_id),
        )
        if cur.rowcount:
            conn.execute("UPDATE collections SET updated_at = ? WHERE id = ?", (_now(), folder["id"]))
    return "left" if cur.rowcount else "absent"


def import_shared_folder(code: str, owner_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        _begin_folder_write(conn)
        if conn.dialect == "postgres":
            conn.execute("SELECT id FROM users WHERE id = ? FOR UPDATE", (owner_id,))
        lock = " FOR SHARE" if conn.dialect == "postgres" else ""
        folder = conn.execute(
            f"SELECT id FROM collections WHERE share_code = ?{lock}", (code.lower(),),
        ).fetchone()
        if folder is None:
            return None
        places = _collection_place_rows(conn, folder["id"])
        existing = {row["canonical_place_key"] for row in conn.execute(
            "SELECT canonical_place_key FROM places WHERE owner_id = ? AND is_sample = 0", (owner_id,),
        ).fetchall() if row["canonical_place_key"]}
        created = []
        for place in places:
            key = place["canonical_place_key"]
            if key and key in existing:
                continue
            # 남의 캡션 요약·AI 요약·자유 태그·원문 링크는 가져오지 않는다(2차 점검 C4/P3).
            public_fields = (
                "canonical_place_key", "name", "region", "address", "category", "menus",
                "lat", "lng", "coord_accuracy", "source_platform", "station",
            )
            created.append(_insert(conn, {
                **{field: place[field] for field in public_fields},
                "summary": None, "ai_summary": None, "tags": [], "source_url": None,
                "owner_id": owner_id,
            }, commit=False))
            existing.add(created[-1]["canonical_place_key"])
    return {"places": created, "created_count": len(created), "skipped_count": len(places) - len(created)}


def _row_to_collection(row: Any) -> dict[str, Any]:
    item = dict(row)
    try:
        item["place_ids"] = json.loads(item.pop("place_ids_json") or "[]")
    except json.JSONDecodeError:
        item["place_ids"] = []
    item["include_notes"] = bool(item.get("include_notes"))
    item["include_visits"] = bool(item.get("include_visits"))
    item["place_count"] = len(item["place_ids"])
    item["view_count"] = int(item.get("view_count") or 0)
    item["clone_count"] = int(item.get("clone_count") or 0)
    return item


def create_shared_collection(
    *,
    owner_id: str | None,
    title: str,
    place_ids: Iterable[str],
    description: str | None = None,
    region: str | None = None,
    include_notes: bool = False,
    include_visits: bool = False,
) -> dict[str, Any]:
    """공유 지도/코스를 만든다. 장소는 id 목록으로 기억해 두고 열람할 때 최신 정보로 채운다.

    `include_visits`는 '다녀옴 · 또 갈래요' 배지를 공유 페이지에 보여 줄지다(기본 비공개).
    """
    ids = [str(place_id) for place_id in place_ids][:SHARE_MAX_PLACES]
    slug = ""
    for _ in range(6):
        candidate = make_share_slug()
        if get_shared_collection(candidate) is None:
            slug = candidate
            break
    if not slug:
        raise RuntimeError("공유 코드를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.")

    payload = {
        "id": f"sc_{uuid.uuid4().hex[:10]}",
        "slug": slug,
        "owner_id": owner_id,
        "title": title.strip()[:SHARE_TITLE_MAX],
        "description": (description or "").strip()[:200] or None,
        "region": (region or "").strip()[:40] or None,
        "place_ids_json": _dump(ids),
        "include_notes": int(bool(include_notes)),
        "include_visits": int(bool(include_visits)),
        "created_at": _now(),
    }
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO shared_collections (id, slug, owner_id, title, description, region,
                                            place_ids_json, include_notes, include_visits, view_count, clone_count, created_at)
            VALUES (:id, :slug, :owner_id, :title, :description, :region,
                    :place_ids_json, :include_notes, :include_visits, 0, 0, :created_at)
            """,
            payload,
        )
    created = get_shared_collection(slug)
    assert created is not None
    return created


def get_shared_collection(slug: str) -> dict[str, Any] | None:
    """공유 코드로 찾는다. 소유자 범위를 보지 않는다(링크를 아는 사람은 누구나 열람)."""
    code = (slug or "").strip()
    if not code:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM shared_collections WHERE slug = ?", (code,)).fetchone()
    return _row_to_collection(row) if row else None


def list_shared_collections(owner_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
    """내가 만든 공유 링크 목록(최신 순)."""
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM shared_collections WHERE {owner_clause} ORDER BY created_at DESC LIMIT ?",
            [*owner_params, int(limit)],
        ).fetchall()
    return [_row_to_collection(row) for row in rows]


def count_shared_view(target: str, viewer_key: str, day: str | None = None) -> int | None:
    """같은 열람자가 하루에 한 번만 '열람'으로 세고, 그때 오른 view_count를 돌려준다.

    앱이 공유 지도를 켜 둔 동안 30초마다 다시 부르는 폴링으로 열람 수가 부풀지 않게 한다.
    이미 오늘 센 열람이면 None(카운트 없음)이다. viewer_key는 기기에서 만든 임의 문자열이며
    계정·IP와는 관계없다. target 에는 종류를 붙인 키('c:<slug>'·'p:<slug>')를 넣는다.
    """
    day = day or datetime.now(KST).strftime("%Y-%m-%d")
    scope, _, slug = target.partition(":")
    with get_conn() as conn:
        inserted = conn.execute(
            """INSERT INTO shared_view_days (target, viewer_key, day, created_at)
               VALUES (?, ?, ?, ?) ON CONFLICT (target, viewer_key, day) DO NOTHING""",
            (target, viewer_key, day, _now()),
        ).rowcount
        if not inserted:
            return None  # 오늘 이미 센 열람이다.
        if scope == "p":
            conn.execute("UPDATE place_shares SET view_count = view_count + 1 WHERE slug = ?", (slug,))
            row = conn.execute("SELECT view_count FROM place_shares WHERE slug = ?", (slug,)).fetchone()
        else:
            conn.execute("UPDATE shared_collections SET view_count = view_count + 1 WHERE slug = ?", (slug,))
            row = conn.execute("SELECT view_count FROM shared_collections WHERE slug = ?", (slug,)).fetchone()
    return None if row is None else int(row["view_count"] or 0)


def delete_shared_collection(slug: str, owner_id: str | None = None) -> bool:
    """소유자만 폐기할 수 있다. 폐기한 링크는 곧바로 404가 된다."""
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        cur = conn.execute(
            f"DELETE FROM shared_collections WHERE slug = ? AND {owner_clause}", [slug, *owner_params]
        )
        deleted = cur.rowcount > 0
        if deleted:
            # 링크가 사라지면 핀별 좋아요·코멘트도 함께 지운다(주인 없는 반응을 남기지 않는다).
            conn.execute("DELETE FROM pin_likes WHERE collection_slug = ?", (slug,))
            conn.execute("DELETE FROM pin_comments WHERE collection_slug = ?", (slug,))
            conn.execute("DELETE FROM shared_view_days WHERE target = ?", (f"c:{slug}",))
        conn.commit()
        return deleted


def increment_shared_collection(slug: str, field: str = "view_count") -> None:
    """열람·담기 횟수. 집계용 숫자일 뿐 개인 식별자와는 무관하다."""
    if field not in {"view_count", "clone_count"}:
        raise ValueError(f"지원하지 않는 카운터: {field}")
    with get_conn() as conn:
        conn.execute(f"UPDATE shared_collections SET {field} = {field} + 1 WHERE slug = ?", (slug,))


def collection_places(collection: dict[str, Any]) -> list[dict[str, Any]]:
    """공유된 장소들의 최신 정보(저장한 순서 유지). 지워진 장소는 조용히 빠진다."""
    ids = collection.get("place_ids") or []
    if not ids:
        return []
    placeholders = ", ".join("?" for _ in ids)
    owner_clause, owner_params = _owner_where(collection.get("owner_id"))
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM places WHERE id IN ({placeholders}) AND {owner_clause}", [*ids, *owner_params]
        ).fetchall()
    by_id = {row["id"]: _row_to_place(row) for row in rows}
    return [by_id[place_id] for place_id in ids if place_id in by_id]


def clone_shared_collection(slug: str, owner_id: str | None = None) -> dict[str, Any] | None:
    """공유된 코스의 장소를 내 지도에 통째로 담는다(중복 방지).

    같은 `canonical_place_key`(또는 같은 장소 id)가 이미 내 지도에 있으면 건너뛴다.
    반환: `{"collection", "created_count", "skipped_count", "places"}`. 없는 코드면 `None`.
    """
    collection = get_shared_collection(slug)
    if collection is None:
        return None

    places = collection_places(collection)
    include_notes = collection["include_notes"]
    owner_clause, owner_params = _owner_where(owner_id)
    created: list[dict[str, Any]] = []
    skipped = 0

    with get_conn() as conn:
        # 샘플 시드는 "이미 내 지도에 있는 곳"으로 치지 않는다(첫 사용자가 빈 지도로 시작해도 담긴다).
        existing_ids = {
            row["id"]
            for row in conn.execute(f"SELECT id FROM places WHERE {owner_clause} AND is_sample = 0", owner_params)
        }
        existing_keys = {
            row["canonical_place_key"]
            for row in conn.execute(
                f"SELECT canonical_place_key FROM places WHERE {owner_clause} AND canonical_place_key IS NOT NULL "
                f"AND is_sample = 0",
                owner_params,
            )
        }
        for place in places:
            key = place.get("canonical_place_key") or canonical_place_key(
                place["name"], place["region"], place["address"], place["source_url"]
            )
            if place["id"] in existing_ids or (key and key in existing_keys):
                skipped += 1
                continue
            copy = _insert(
                conn,
                {
                    "owner_id": owner_id,
                    "canonical_place_key": key,
                    "name": place["name"],
                    "region": place["region"],
                    "address": place["address"],
                    "category": place["category"],
                    "menus": place["menus"],
                    "summary": place["summary"],
                    "tags": place["tags"],
                    "note": place["note"] if include_notes else None,
                    "rating": int(place["rating"] or 0) if include_notes else 0,
                    "status": "before",
                    "lat": place["lat"],
                    "lng": place["lng"],
                    "coord_accuracy": place["coord_accuracy"],
                    "source_url": place["source_url"],
                    "source_platform": place["source_platform"],
                    "station": place["station"],
                },
                commit=False,
            )
            created.append(copy)
            existing_ids.add(copy["id"])
            if copy["canonical_place_key"]:
                existing_keys.add(copy["canonical_place_key"])
        conn.commit()

    if created:  # 실제로 담아 간 경우만 센다(같은 링크를 다시 눌러 아무것도 안 담긴 경우는 제외).
        increment_shared_collection(slug, "clone_count")
    return {
        "collection": collection,
        "created_count": len(created),
        "skipped_count": skipped,
        "places": created,
    }


# --------------------------------------------------------------------------- #
# 공유 핀별 좋아요·한줄 코멘트 (핀맵 보완)
# 좋아요는 "누가"가 아니라 "몇 개"만 다른 사람에게 보인다. 로그인 사용자는 `u:{user_id}`,
# 비로그인 열람자는 기기가 만든 임의 키(`a:{viewer_key}`)로만 구분한다.
# --------------------------------------------------------------------------- #
LIKE_LIKER_MAX = 80
PIN_COMMENT_MAX = 120
PIN_COMMENT_AUTHOR_MAX = 20
PIN_COMMENT_LIST_MAX = 20


def liker_key(owner_id: str | None, viewer_key: str | None = None) -> str | None:
    """좋아요를 누른 사람을 가리키는 키. 로그인 계정이 우선이다."""
    if owner_id:
        return f"u:{owner_id}"
    key = (viewer_key or "").strip()
    if not key:
        return None
    return f"a:{key[:LIKE_LIKER_MAX]}"


def pin_like_summary(
    slug: str, *, liker: str | None = None, place_ids: Iterable[str] | None = None
) -> dict[str, dict[str, Any]]:
    """공유 지도 한 장의 핀별 좋아요 수와 '내가 눌렀는지'."""
    ids = [str(place_id) for place_id in dict.fromkeys(place_ids or [])]
    where = "collection_slug = ?"
    params: list[Any] = [slug]
    if ids:
        where += " AND place_id IN (" + ", ".join("?" for _ in ids) + ")"
        params.extend(ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT place_id, COUNT(*) AS n FROM pin_likes WHERE {where} GROUP BY place_id", params
        ).fetchall()
        mine: set[str] = set()
        if liker:
            mine_rows = conn.execute(
                f"SELECT place_id FROM pin_likes WHERE {where} AND liker_key = ?", [*params, liker]
            ).fetchall()
            mine = {row["place_id"] for row in mine_rows}
    summary: dict[str, dict[str, Any]] = {}
    for row in rows:
        summary[row["place_id"]] = {
            "like_count": int(row["n"] or 0),
            "liked_by_me": row["place_id"] in mine,
        }
    for place_id in ids:
        summary.setdefault(place_id, {"like_count": 0, "liked_by_me": False})
    return summary


def toggle_pin_like(
    slug: str, place_id: str, *, liker: str, liked: bool | None = None
) -> dict[str, Any]:
    """좋아요를 켜고/끄고/토글한다(멱등). 같은 키로 여러 번 눌러도 하나로 센다."""
    with get_conn() as conn:
        exists = (
            conn.execute(
                "SELECT 1 FROM pin_likes WHERE collection_slug = ? AND place_id = ? AND liker_key = ?",
                (slug, place_id, liker),
            ).fetchone()
            is not None
        )
        next_liked = (not exists) if liked is None else bool(liked)
        if next_liked and not exists:
            conn.execute(
                "INSERT INTO pin_likes (collection_slug, place_id, liker_key, created_at) VALUES (?, ?, ?, ?)",
                (slug, place_id, liker, _now()),
            )
        elif not next_liked and exists:
            conn.execute(
                "DELETE FROM pin_likes WHERE collection_slug = ? AND place_id = ? AND liker_key = ?",
                (slug, place_id, liker),
            )
        conn.commit()
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM pin_likes WHERE collection_slug = ? AND place_id = ?", (slug, place_id)
        ).fetchone()
    return {
        "place_id": place_id,
        "like_count": int(row["n"] or 0),
        "liked_by_me": next_liked,
    }


def pin_comment_author_key(comment: dict[str, Any]) -> str:
    """작성자를 가리키는 익명 키. 앱은 이 값으로 "이 작성자 코멘트 숨기기"를 기억한다.

    계정 정보(이름·id)를 그대로 내보내지 않고 해시 앞부분만 쓴다. 로그인하지 않은
    작성자는 닉네임이 유일한 단서라 닉네임 해시를 쓴다(닉네임이 없으면 익명 하나).
    """
    owner = comment.get("owner_id")
    if owner:
        digest = hashlib.sha256(f"u:{owner}".encode()).hexdigest()[:12]
        return f"u_{digest}"
    name = (comment.get("author_name") or "").strip().casefold()
    digest = hashlib.sha256(f"a:{name}".encode()).hexdigest()[:12]
    return f"a_{digest}"


def pin_comment_view(comment: dict[str, Any], *, owner_id: str | None = None) -> dict[str, Any]:
    """핀 코멘트 한 건. 작성자의 계정 정보는 내보내지 않는다(내 것일 때만 표시)."""
    return {
        "id": comment["id"],
        "place_id": comment["place_id"],
        "body": comment["body"],
        "author_name": comment.get("author_name") or "익명",
        "author_key": pin_comment_author_key(comment),
        "hidden": bool(comment.get("hidden")),
        "created_at": comment["created_at"],
        "mine": bool(owner_id) and comment.get("owner_id") == owner_id,
    }


def add_pin_comment(
    slug: str,
    place_id: str,
    body: str,
    *,
    owner_id: str | None = None,
    author_name: str | None = None,
) -> dict[str, Any]:
    comment_id = f"pc_{uuid.uuid4().hex[:10]}"
    name = (author_name or "").strip()[:PIN_COMMENT_AUTHOR_MAX] or None
    created_at = _now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO pin_comments (id, collection_slug, place_id, owner_id, author_name, body, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (comment_id, slug, place_id, owner_id, name, body, created_at),
        )
        conn.commit()
    return {
        "id": comment_id,
        "place_id": place_id,
        "body": body,
        "author_name": name or "익명",
        "author_key": pin_comment_author_key({"owner_id": owner_id, "author_name": name}),
        "hidden": False,
        "created_at": created_at,
        "mine": bool(owner_id),
    }


def pin_comments_for(
    slug: str, place_ids: Iterable[str] | None = None, *, owner_id: str | None = None
) -> dict[str, list[dict[str, Any]]]:
    """공유 지도 핀별 코멘트 묶음(오래된 것부터 최대 20개)."""
    ids = [str(place_id) for place_id in dict.fromkeys(place_ids or [])]
    where = "collection_slug = ?"
    params: list[Any] = [slug]
    if ids:
        where += " AND place_id IN (" + ", ".join("?" for _ in ids) + ")"
        params.extend(ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT id, place_id, owner_id, author_name, body, hidden, created_at FROM pin_comments "
            f"WHERE {where} ORDER BY created_at ASC, id ASC",
            params,
        ).fetchall()
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        item = dict(row)
        # 신고로 숨겨진 코멘트는 목록에서 뺀다. 쓴 사람에게는 자기 글을 보여 준다.
        if item.get("hidden") and not (owner_id and item.get("owner_id") == owner_id):
            continue
        grouped.setdefault(item["place_id"], []).append(pin_comment_view(item, owner_id=owner_id))
    return {place_id: items[-PIN_COMMENT_LIST_MAX:] for place_id, items in grouped.items()}


def delete_pin_comment(
    comment_id: str, *, owner_id: str | None = None, collection_owner_id: str | None = None,
    slug: str | None = None,
) -> bool:
    """코멘트를 지운다. 쓴 사람(로그인 계정) 또는 **그 공유 지도의** 주인만 지울 수 있다.

    `slug` 를 주면 코멘트가 그 지도에 달린 것인지 확인한다(다른 지도 코멘트를 지우는
    IDOR 방지, 2차 보안 점검 H5).
    """
    with get_conn() as conn:
        row = conn.execute(
            "SELECT id, owner_id, collection_slug FROM pin_comments WHERE id = ?", (comment_id,)
        ).fetchone()
        if row is None:
            return False
        if slug is not None and row["collection_slug"] != slug:
            return False
        mine = bool(owner_id) and row["owner_id"] == owner_id
        if not mine and not (collection_owner_id and collection_owner_id == owner_id):
            return False
        conn.execute("DELETE FROM pin_comments WHERE id = ?", (comment_id,))
        conn.commit()
        return True


def get_pin_comment(comment_id: str) -> dict[str, Any] | None:
    """코멘트 한 건을 있는 그대로 읽는다(신고 처리에서 공유 지도와 주인을 확인할 때)."""
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM pin_comments WHERE id = ?", (comment_id,)).fetchone()
    return dict(row) if row else None


def report_pin_comment(
    comment_id: str, *, reporter_key: str, hide_threshold: int = 3
) -> dict[str, Any] | None:
    """코멘트 신고를 한 번 기록한다(같은 사람은 한 번만 센다).

    신고가 `hide_threshold` 이상이면 그 코멘트를 자동으로 숨긴다. 숨김은 지우지 않고
    `hidden=1`만 세우므로, 잘못 신고된 글이 있어도 운영에서 되돌릴 수 있다.
    """
    now = _now()
    with get_conn() as conn:
        row = conn.execute("SELECT id, owner_id, hidden FROM pin_comments WHERE id = ?", (comment_id,)).fetchone()
        if row is None:
            return None
        try:
            conn.execute(
                "INSERT INTO pin_comment_reports (comment_id, reporter_key, created_at) VALUES (?, ?, ?)",
                (comment_id, reporter_key, now),
            )
            duplicate = False
        except Exception:  # PRIMARY KEY 중복 = 이미 신고한 사람
            duplicate = True
        count = conn.execute(
            "SELECT COUNT(*) AS n FROM pin_comment_reports WHERE comment_id = ?", (comment_id,)
        ).fetchone()["n"]
        hidden = bool(row["hidden"])
        if not hidden and hide_threshold > 0 and count >= hide_threshold:
            conn.execute("UPDATE pin_comments SET hidden = 1 WHERE id = ?", (comment_id,))
            hidden = True
    return {
        "comment_id": comment_id,
        "report_count": int(count),
        "hidden": hidden,
        "duplicate": duplicate,
    }


def set_pin_comment_hidden(comment_id: str, hidden: bool = True) -> bool:
    """운영·신고 처리에서 코멘트를 숨기거나 되살린다(글은 남는다)."""
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM pin_comments WHERE id = ?", (comment_id,)).fetchone()
        if row is None:
            return False
        conn.execute("UPDATE pin_comments SET hidden = ? WHERE id = ?", (1 if hidden else 0, comment_id))
        return True


# --------------------------------------------------------------------------- #
# 파티(모임) 공동 지도 · 투표
# --------------------------------------------------------------------------- #
# 초대 코드는 공유 지도 코드와 같은 문자 집합을 쓴다(0·o·1·l·i 제외 31자 × 6자리).
# 손으로 옮겨 적어도 헷갈리지 않고, 대문자로 와도 소문자로 맞춘다.
PARTY_CODE_ALPHABET = SHARE_SLUG_ALPHABET
PARTY_CODE_LENGTH = 6
PARTY_TITLE_MAX = 60
PARTY_MEMO_MAX = 200
PARTY_MEET_MAX = 40
PARTY_ITEM_NOTE_MAX = 200
PARTY_MAX_ITEMS = 60
PARTY_LIST_LIMIT = 30


def make_party_code(length: int = PARTY_CODE_LENGTH) -> str:
    """추측하기 어려운 파티 초대 코드(`k7m2q9`)."""
    return "".join(secrets.choice(PARTY_CODE_ALPHABET) for _ in range(length))


def normalize_party_code(raw: str | None) -> str | None:
    """초대 코드 문자열을 맞춘다. `PN-` 같은 접두사·공백·대문자도 받는다."""
    text = (raw or "").strip().lower()
    if text.startswith("pn-"):
        text = text[3:]
    text = text.strip().lstrip("#")
    if len(text) != PARTY_CODE_LENGTH:
        return None
    return text if all(ch in PARTY_CODE_ALPHABET for ch in text) else None


def _party_counts(conn: Connection, party_id: str) -> tuple[int, int]:
    members = conn.execute(
        "SELECT COUNT(*) AS n FROM party_members WHERE party_id = ?", (party_id,)
    ).fetchone()
    places = conn.execute(
        "SELECT COUNT(*) AS n FROM party_places WHERE party_id = ?", (party_id,)
    ).fetchone()
    return int(members["n"] or 0), int(places["n"] or 0)


def _row_to_party(row: Any) -> dict[str, Any]:
    item = dict(row)
    item["member_count"] = int(item.get("member_count") or 0)
    item["place_count"] = int(item.get("place_count") or 0)
    if "is_member" in item:
        item["is_member"] = bool(item["is_member"])
    return item


def default_party_title(theme: str | None, today: date | None = None) -> str:
    """테마만 고른 파티의 자동 이름.

    테마가 있으면 `데이트 파티`, 없거나 기타면 만든 날 기준 `12월 2일 파티`.
    (화면에 보이는 '만나는 날'과는 무관한, 파티를 만든 날이다.)
    """
    text = (theme or "").strip()
    if text and text != "기타":
        return f"{text} 파티"[:PARTY_TITLE_MAX]
    day = today or datetime.now(KST).date()
    return f"{day.month}월 {day.day}일 파티"


def create_party(
    *,
    owner_id: str,
    title: str,
    theme: str | None = None,
    memo: str | None = None,
    meet_date: str | None = None,
    end_date: str | None = None,
    display_name: str | None = None,
) -> dict[str, Any]:
    """파티를 만들고 만든 사람을 첫 멤버로 넣는다(초대 코드는 겹치지 않게 다시 뽑는다)."""
    party_id = f"pt_{uuid.uuid4().hex[:10]}"
    code = ""
    for _ in range(6):
        candidate = make_party_code()
        if get_party_by_code(candidate) is None:
            code = candidate
            break
    if not code:
        raise RuntimeError("초대 코드를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.")
    now = _now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO parties (id, invite_code, owner_id, title, theme, memo, meet_date, end_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                party_id,
                code,
                owner_id,
                title.strip()[:PARTY_TITLE_MAX],
                (theme or "").strip()[:20] or None,
                (memo or "").strip()[:PARTY_MEMO_MAX] or None,
                (meet_date or "").strip()[:PARTY_MEET_MAX] or None,
                (end_date or "").strip()[:PARTY_MEET_MAX] or None,
                now,
            ),
        )
        conn.execute(
            "INSERT INTO party_members (party_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?)",
            (party_id, owner_id, (display_name or "").strip()[:40] or None, now),
        )
    created = get_party(party_id)
    assert created is not None
    return created


def update_party(party_id: str, fields: dict[str, Any]) -> dict[str, Any] | None:
    """파티 이름·테마·메모·만나는 날을 보낸 값만 바꾼다. 없으면 None."""
    allowed = {"title", "theme", "memo", "meet_date", "end_date"}
    changes = {key: value for key, value in fields.items() if key in allowed}
    if changes:
        assignments = ", ".join(f"{key} = ?" for key in changes)
        with get_conn() as conn:
            conn.execute(
                f"UPDATE parties SET {assignments} WHERE id = ?",
                (*changes.values(), party_id),
            )
    return get_party(party_id)


def get_party(party_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM parties WHERE id = ?", (party_id,)).fetchone()
        if row is None:
            return None
        party = _row_to_party(row)
        party["member_count"], party["place_count"] = _party_counts(conn, party_id)
    return party


def get_party_by_code(code: str | None) -> dict[str, Any] | None:
    """초대 코드로 파티를 찾는다(로그인 없이도 미리보기 가능)."""
    normalized = normalize_party_code(code)
    if not normalized:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM parties WHERE invite_code = ?", (normalized,)).fetchone()
        if row is None:
            return None
        party = _row_to_party(row)
        party["member_count"], party["place_count"] = _party_counts(conn, row["id"])
    return party


def list_parties(
    user_id: str, limit: int = PARTY_LIST_LIMIT, theme: str | None = None
) -> list[dict[str, Any]]:
    """내가 만들었거나 참여한 파티(최신 순). `theme`을 주면 그 테마만 돌려준다."""
    query = """
        SELECT p.* FROM parties p
        WHERE (p.owner_id = ?
           OR EXISTS (SELECT 1 FROM party_members m WHERE m.party_id = p.id AND m.user_id = ?))
    """
    params: list[Any] = [user_id, user_id]
    if theme:
        query += " AND p.theme = ?"
        params.append(theme)
    query += " ORDER BY p.created_at DESC LIMIT ?"
    params.append(int(limit))
    with get_conn() as conn:
        rows = conn.execute(query, params).fetchall()
        parties = []
        for row in rows:
            party = _row_to_party(row)
            party["member_count"], party["place_count"] = _party_counts(conn, row["id"])
            party["is_member"] = True
            parties.append(party)
    return parties


def party_member(party_id: str, user_id: str) -> dict[str, Any] | None:
    """내 멤버십(없으면 None)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT party_id, user_id, display_name, joined_at FROM party_members "
            "WHERE party_id = ? AND user_id = ?",
            (party_id, user_id),
        ).fetchone()
    return dict(row) if row else None


def join_party(party_id: str, user_id: str, display_name: str | None = None) -> dict[str, Any]:
    """초대 코드로 합류한다(이미 멤버면 그대로). 이름은 비어 있을 때만 채운다."""
    existing = party_member(party_id, user_id)
    name = (display_name or "").strip()[:40] or None
    if existing:
        if name and not existing.get("display_name"):
            with get_conn() as conn:
                conn.execute(
                    "UPDATE party_members SET display_name = ? WHERE party_id = ? AND user_id = ?",
                    (name, party_id, user_id),
                )
        return party_member(party_id, user_id) or existing
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO party_members (party_id, user_id, display_name, joined_at) VALUES (?, ?, ?, ?)",
            (party_id, user_id, name, _now()),
        )
    joined = party_member(party_id, user_id)
    assert joined is not None
    return joined


def party_members(party_id: str, owner_id: str | None = None) -> list[dict[str, Any]]:
    """파티 멤버(참여 순). 계정 id 는 내보내지 않고 이름·참여 시각만 준다."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT user_id, display_name, joined_at FROM party_members "
            "WHERE party_id = ? ORDER BY joined_at ASC, user_id ASC",
            (party_id,),
        ).fetchall()
    members = []
    for row in rows:
        members.append(
            {
                "user_id": row["user_id"],
                "name": row["display_name"] or "친구",
                "joined_at": row["joined_at"],
                "is_owner": bool(owner_id) and row["user_id"] == owner_id,
            }
        )
    return members


def leave_party(party_id: str, user_id: str) -> str:
    """파티에서 나간다. 'owner'(만든 사람은 삭제), 'left', 'absent', 'missing' 중 하나."""
    with get_conn() as conn:
        party = conn.execute("SELECT owner_id FROM parties WHERE id = ?", (party_id,)).fetchone()
        if party is None:
            return "missing"
        if party["owner_id"] == user_id:
            return "owner"
        cur = conn.execute(
            "DELETE FROM party_members WHERE party_id = ? AND user_id = ?", (party_id, user_id)
        )
        conn.execute("DELETE FROM party_votes WHERE party_id = ? AND voter_key = ?", (party_id, f"u:{user_id}"))
        conn.commit()
        return "left" if cur.rowcount else "absent"


def delete_party(party_id: str, owner_id: str) -> bool:
    """파티를 지운다(만든 사람만). 후보·투표·멤버도 함께."""
    with get_conn() as conn:
        row = conn.execute("SELECT owner_id FROM parties WHERE id = ?", (party_id,)).fetchone()
        if row is None or row["owner_id"] != owner_id:
            return False
        conn.execute("DELETE FROM party_votes WHERE party_id = ?", (party_id,))
        conn.execute("DELETE FROM party_places WHERE party_id = ?", (party_id,))
        conn.execute("DELETE FROM party_members WHERE party_id = ?", (party_id,))
        conn.execute("DELETE FROM parties WHERE id = ?", (party_id,))
        conn.commit()
    return True


def delete_party_item(party_id: str, item_id: str, *, user_id: str, party_owner_id: str | None) -> bool:
    """파티 후보를 뺀다. 올린 사람 또는 파티 만든 사람만."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT added_by FROM party_places WHERE id = ? AND party_id = ?", (item_id, party_id)
        ).fetchone()
        if row is None:
            return False
        if row["added_by"] != user_id and party_owner_id != user_id:
            return False
        conn.execute("DELETE FROM party_places WHERE id = ?", (item_id,))
        conn.execute("DELETE FROM party_votes WHERE item_id = ?", (item_id,))
        conn.commit()
    return True


def remove_party_member(party_id: str, user_id: str) -> bool:
    """멤버를 내보낸다(파티 만든 사람이 API 에서 확인한 뒤 호출). 그 사람 투표도 지운다."""
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM party_members WHERE party_id = ? AND user_id = ?", (party_id, user_id)
        )
        conn.execute("DELETE FROM party_votes WHERE party_id = ? AND voter_key = ?", (party_id, f"u:{user_id}"))
        conn.commit()
    return cur.rowcount > 0


PARTY_PHOTO_LIMIT = 12


def party_photos(party_ids: Iterable[str], limit_per_party: int = PARTY_PHOTO_LIMIT) -> dict[str, list[dict[str, Any]]]:
    """파티 후보로 올라온 원본 장소들의 사진을 파티별로 묶는다.

    새 업로드 없이 `party_places.place_id` → `place_photos` 조인만 한다. 정렬은
    "최근에 올린 후보의 최신 사진" 먼저라 목록 카드의 대표 사진이 자연스럽다.
    """
    ids = [str(party_id) for party_id in dict.fromkeys(party_ids)]
    if not ids:
        return {}
    placeholders = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT pp.party_id AS party_id,
                   ph.id, ph.place_id, ph.kind, ph.mime, ph.caption,
                   ph.width, ph.height, ph.byte_size, ph.created_at
            FROM party_places pp
            JOIN place_photos ph ON ph.place_id = pp.place_id
            WHERE pp.party_id IN ({placeholders}) AND pp.place_id IS NOT NULL
              AND (ph.kind IS NULL OR ph.kind = 'place')
            ORDER BY pp.party_id, pp.created_at DESC, ph.created_at DESC, ph.id DESC
            """,
            ids,
        ).fetchall()
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        bucket = grouped.setdefault(row["party_id"], [])
        if len(bucket) < limit_per_party:
            # 파티 갤러리에는 사진 설명(caption)을 싣지 않는다(2차 점검 C5).
            bucket.append(public_photo_view(dict(row)))
    return grouped


def party_photo_count(party_id: str) -> int:
    """파티에 모인 사진 수(후보로 올라온 원본 장소 기준)."""
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT COUNT(*) AS n
            FROM party_places pp
            JOIN place_photos ph ON ph.place_id = pp.place_id
            WHERE pp.party_id = ? AND pp.place_id IS NOT NULL
              AND (ph.kind IS NULL OR ph.kind = 'place')
            """,
            (party_id,),
        ).fetchone()
    return int(row["n"] or 0)


def party_top_places(party_ids: Iterable[str]) -> dict[str, dict[str, Any]]:
    """파티별 득표 1등 후보(지난 파티 '추억' 한 줄). 후보가 없으면 키가 없다."""
    ids = [str(party_id) for party_id in dict.fromkeys(party_ids)]
    if not ids:
        return {}
    placeholders = ", ".join("?" for _ in ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT pp.party_id AS party_id, pp.name AS name, pp.category AS category,
                   (SELECT COUNT(*) FROM party_votes v WHERE v.item_id = pp.id) AS vote_count
            FROM party_places pp
            WHERE pp.party_id IN ({placeholders})
            ORDER BY pp.party_id, vote_count DESC, pp.created_at ASC, pp.id ASC
            """,
            ids,
        ).fetchall()
    top: dict[str, dict[str, Any]] = {}
    for row in rows:
        if row["party_id"] in top:
            continue
        top[row["party_id"]] = {
            "name": row["name"],
            "category": row["category"] or "기타",
            "vote_count": int(row["vote_count"] or 0),
        }
    return top


def party_item_view(item: dict[str, Any], *, rank: int = 0, voter_key: str | None = None, mine: bool = False) -> dict[str, Any]:
    """파티 후보 한 곳. 다른 사람의 저장 장소 id·계정 정보는 내보내지 않는다."""
    return {
        "id": item["id"],
        "place_id": item["place_id"] if mine else None,
        "name": item["name"],
        "region": item.get("region"),
        "address": item.get("address"),
        "category": item.get("category") or "기타",
        "lat": item.get("lat"),
        "lng": item.get("lng"),
        "note": item.get("note"),
        "added_by_name": item.get("added_by_name") or "친구",
        "mine": mine,
        "has_coords": item.get("lat") is not None and item.get("lng") is not None,
        "vote_count": int(item.get("vote_count") or 0),
        "voted_by_me": bool(voter_key) and bool(item.get("voted_by_me")),
        "rank": int(rank),
        "created_at": item["created_at"],
    }


def add_party_place(
    party_id: str,
    *,
    user_id: str,
    display_name: str | None,
    data: dict[str, Any],
) -> dict[str, Any]:
    """파티에 후보 장소를 올린다. 같은 가게(정규화 키)가 이미 있으면 새로 만들지 않는다.

    반환: `{"item": ..., "created": bool}`. `data`는 검증된 장소 정보(name 필수).
    """
    key = data.get("canonical_place_key") or canonical_place_key(
        data.get("name"), data.get("region"), data.get("address"), data.get("source_url")
    )
    with get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS n FROM party_places WHERE party_id = ?", (party_id,)
        ).fetchone()
        if int(count["n"] or 0) >= PARTY_MAX_ITEMS:
            raise ValueError("party_full")
        if key:
            existing = conn.execute(
                "SELECT * FROM party_places WHERE party_id = ? AND canonical_place_key = ? LIMIT 1",
                (party_id, key),
            ).fetchone()
            if existing is not None:
                return {"item": dict(existing), "created": False}
        item_id = f"pi_{uuid.uuid4().hex[:10]}"
        conn.execute(
            """
            INSERT INTO party_places (id, party_id, place_id, canonical_place_key, name, region, address,
                                      category, lat, lng, note, added_by, added_by_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                party_id,
                data.get("place_id"),
                key,
                str(data["name"]).strip()[:60],
                (data.get("region") or None),
                (data.get("address") or None),
                normalize_category(data.get("category")),
                data.get("lat"),
                data.get("lng"),
                (data.get("note") or "").strip()[:PARTY_ITEM_NOTE_MAX] or None,
                user_id,
                (display_name or "").strip()[:40] or None,
                _now(),
            ),
        )
        row = conn.execute("SELECT * FROM party_places WHERE id = ?", (item_id,)).fetchone()
    return {"item": dict(row), "created": True}


def party_items(party_id: str, voter_key: str | None = None, *, owner_id: str | None = None) -> list[dict[str, Any]]:
    """득표수 내림차순(동점이면 먼저 올린 순) 후보 목록 + 1·2·3등 순위."""
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT pp.*, (SELECT COUNT(*) FROM party_votes v
                          WHERE v.party_id = pp.party_id AND v.item_id = pp.id) AS vote_count
            FROM party_places pp
            WHERE pp.party_id = ?
            ORDER BY vote_count DESC, pp.created_at ASC, pp.id ASC
            """,
            (party_id,),
        ).fetchall()
        mine: set[str] = set()
        if voter_key:
            mine = {
                row["item_id"]
                for row in conn.execute(
                    "SELECT item_id FROM party_votes WHERE party_id = ? AND voter_key = ?",
                    (party_id, voter_key),
                ).fetchall()
            }
    items = []
    for index, row in enumerate(rows):
        item = dict(row)
        item["voted_by_me"] = item["id"] in mine
        mine_place = bool(owner_id) and item.get("added_by") == owner_id
        items.append(party_item_view(item, rank=index + 1, voter_key=voter_key, mine=mine_place))
    return items


def toggle_party_vote(
    party_id: str, item_id: str, *, voter_key: str, liked: bool | None = None
) -> dict[str, Any] | None:
    """`여기 가고 싶어 ❤️` 토글. 같은 사람이 여러 번 눌러도 하나로 센다. 후보가 없으면 None."""
    with get_conn() as conn:
        exists_item = conn.execute(
            "SELECT 1 FROM party_places WHERE party_id = ? AND id = ?", (party_id, item_id)
        ).fetchone()
        if exists_item is None:
            return None
        exists = (
            conn.execute(
                "SELECT 1 FROM party_votes WHERE party_id = ? AND item_id = ? AND voter_key = ?",
                (party_id, item_id, voter_key),
            ).fetchone()
            is not None
        )
        next_liked = (not exists) if liked is None else bool(liked)
        if next_liked and not exists:
            conn.execute(
                "INSERT INTO party_votes (party_id, item_id, voter_key, created_at) VALUES (?, ?, ?, ?)",
                (party_id, item_id, voter_key, _now()),
            )
        elif not next_liked and exists:
            conn.execute(
                "DELETE FROM party_votes WHERE party_id = ? AND item_id = ? AND voter_key = ?",
                (party_id, item_id, voter_key),
            )
        conn.commit()
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM party_votes WHERE party_id = ? AND item_id = ?",
            (party_id, item_id),
        ).fetchone()
    return {"item_id": item_id, "vote_count": int(row["n"] or 0), "voted_by_me": next_liked}


def party_member_places(party_id: str) -> dict[str, list[dict[str, Any]]]:
    """멤버별 저장 장소(취향 매칭 계산용). 샘플 시드는 뺀다."""
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT p.* FROM places p
            JOIN party_members m ON m.user_id = p.owner_id
            WHERE m.party_id = ? AND p.is_sample = 0 AND p.owner_id IS NOT NULL
            ORDER BY p.created_at DESC
            """,
            (party_id,),
        ).fetchall()
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        place = _row_to_place(row)
        grouped.setdefault(row["owner_id"], []).append(place)
    return grouped


def party_places_for_route(party_id: str, limit: int = 4) -> list[dict[str, Any]]:
    """득표 상위 후보 중 표를 받았고 좌표가 있는 곳(동선 짜기용). `route_planner` 모양으로 준다."""
    items = party_items(party_id)
    picked = []
    for item in items:
        if not item["has_coords"] or int(item["vote_count"]) <= 0:
            continue
        picked.append(
            {
                "id": item["id"],
                "name": item["name"],
                "region": item.get("region"),
                "category": item.get("category"),
                "lat": item["lat"],
                "lng": item["lng"],
            }
        )
        if len(picked) >= limit:
            break
    return picked


# --------------------------------------------------------------------------- #
# 추천코드(레퍼럴)
# --------------------------------------------------------------------------- #
# `PN-XXXX` — O·0·I·1 처럼 헷갈리는 글자를 뺀 31자. 대문자로만 발급하고 입력은 소문자도 받는다.
REFERRAL_PREFIX = "PN-"
REFERRAL_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
REFERRAL_LENGTH = 4
REFERRAL_REWARD_DAYS = 7
REFERRAL_REWARD_LABEL = "초대 보상 땅콩 패스 7일"
REFERRAL_SHARE_TEXT = "내 코드 넣고 땅콩 시작하면 둘 다 혜택!"


class ReferralError(Exception):
    """추천코드 적용 실패. `code`는 API 오류 코드로 그대로 쓴다."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def make_referral_code() -> str:
    return REFERRAL_PREFIX + "".join(secrets.choice(REFERRAL_ALPHABET) for _ in range(REFERRAL_LENGTH))


def normalize_referral_code(raw: str | None) -> str | None:
    """`pn-ab3k`, `AB3K`, `PN-AB3K` 를 모두 `PN-AB3K` 로 맞춘다."""
    text = (raw or "").strip().upper().replace(" ", "")
    if text.startswith(REFERRAL_PREFIX):
        text = text[len(REFERRAL_PREFIX) :]
    if len(text) != REFERRAL_LENGTH:
        return None
    return REFERRAL_PREFIX + text if all(ch in REFERRAL_ALPHABET for ch in text) else None


def _reward_until(existing: str | None, *, now: datetime | None = None) -> str:
    """7일 패스 만료 시각. 이미 더 길게 남아 있으면 그대로 둔다."""
    current = now or datetime.now(KST)
    fresh = current + timedelta(days=REFERRAL_REWARD_DAYS)
    if existing:
        try:
            previous = datetime.fromisoformat(existing)
            if previous.tzinfo is None:
                previous = previous.replace(tzinfo=KST)
            if previous > fresh:
                return previous.isoformat(timespec="seconds")
        except ValueError:
            pass
    return fresh.isoformat(timespec="seconds")


def _reward_view(until: str | None, *, now: datetime | None = None) -> dict[str, Any]:
    current = now or datetime.now(KST)
    active = False
    if until:
        try:
            parsed = datetime.fromisoformat(until)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=KST)
            active = parsed > current
        except ValueError:
            active = False
    return {
        "label": REFERRAL_REWARD_LABEL,
        "days": REFERRAL_REWARD_DAYS,
        "status": "active" if active else "none",
        "active_until": until if active else None,
    }


def referral_reward_until(user: dict[str, Any] | None) -> str | None:
    """이 사용자의 7일 패스 만료 시각(사용자 뷰에는 원래 담지 않는 내부 값)."""
    if not user:
        return None
    if "referral_reward_until" in user:
        return user.get("referral_reward_until")
    user_id = user.get("id")
    if not user_id:
        return None
    with get_conn() as conn:
        row = conn.execute(
            "SELECT referral_reward_until FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    return row["referral_reward_until"] if row else None


def referral_pass_active(user: dict[str, Any] | None, *, now: datetime | None = None) -> bool:
    """추천코드로 받은 7일 패스가 지금 살아 있는지(2차 점검 F5)."""
    return _reward_view(referral_reward_until(user), now=now)["status"] == "active"


def with_pass_benefits(user: dict[str, Any] | None) -> dict[str, Any] | None:
    """7일 패스가 살아 있으면 '광고 없음'으로 내려보낸다(실제 구매 컬럼은 건드리지 않는다)."""
    if not user:
        return user
    active = referral_pass_active(user)
    return {
        **user,
        "ad_free": bool(user.get("ad_free")) or active,
        "referral_pass": active,
        "referral_pass_until": referral_reward_until(user) if active else None,
    }


def ensure_referral_code(user_id: str) -> str | None:
    """내 추천코드(없으면 만들어 저장). 계정이 없으면 None."""
    with get_conn() as conn:
        row = conn.execute("SELECT referral_code FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            return None
        if row["referral_code"]:
            return row["referral_code"]
        for _ in range(8):
            candidate = make_referral_code()
            taken = conn.execute(
                "SELECT 1 FROM users WHERE referral_code = ?", (candidate,)
            ).fetchone()
            if taken is None:
                conn.execute(
                    "UPDATE users SET referral_code = ? WHERE id = ?", (candidate, user_id)
                )
                conn.commit()
                return candidate
    return None


def get_user_by_referral_code(code: str | None) -> dict[str, Any] | None:
    normalized = normalize_referral_code(code)
    if not normalized:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE referral_code = ?", (normalized,)).fetchone()
    return _user_view(row) if row else None


def referral_summary(user_id: str, base_url: str | None = None) -> dict[str, Any] | None:
    """내 추천코드·초대한 친구 수·혜택 상태. 계정이 없으면 None."""
    code = ensure_referral_code(user_id)
    if code is None:
        return None
    with get_conn() as conn:
        row = conn.execute(
            "SELECT referral_reward_until, referred_by FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        invited = conn.execute(
            "SELECT COUNT(*) AS n FROM users WHERE referred_by = ?", (code,)
        ).fetchone()
    base = (base_url or "").rstrip("/")
    reward = _reward_view(row["referral_reward_until"] if row else None)
    return {
        "code": code,
        "invited_count": int(invited["n"] or 0),
        "applied_code": (row["referred_by"] if row else None),
        "reward": reward,
        "share_text": REFERRAL_SHARE_TEXT,
        "deep_link": f"pinmap://join?ref={code}",
        "invite_url": f"{base}/join?ref={code}" if base else f"/join?ref={code}",
    }


# --------------------------------------------------------------------------- #
# 장소 1곳 공유(3단계 #20) — 링크를 받은 사람이 내 계정·다른 장소를 볼 수 없다.
# --------------------------------------------------------------------------- #
PLACE_SHARE_TITLE_MAX = 60


def _row_to_place_share(row: Any) -> dict[str, Any]:
    item = dict(row)
    for key, source in (("tags", "tags_json"), ("menus", "menus_json")):
        try:
            item[key] = json.loads(item.pop(source, "[]") or "[]")
        except json.JSONDecodeError:
            item[key] = []
    item["include_notes"] = bool(item.get("include_notes"))
    item["include_visits"] = bool(item.get("include_visits"))
    item["visited"] = bool(item.get("visited"))
    item["rating"] = int(item.get("rating") or 0)
    item["view_count"] = int(item.get("view_count") or 0)
    item["has_coords"] = item.get("lat") is not None and item.get("lng") is not None
    item["place_count"] = 1
    return item


def create_place_share(
    *,
    owner_id: str,
    place: dict[str, Any],
    include_notes: bool = False,
    include_visits: bool = False,
) -> dict[str, Any]:
    """장소 1곳 공유 링크를 만든다. 같은 장소를 같은 공개 범위로 다시 공유하면 기존 링크를 쓴다."""
    if not place or not place.get("id"):
        raise ValueError("place_required")
    with get_conn() as conn:
        existing = conn.execute(
            """
            SELECT * FROM place_shares
            WHERE owner_id = ? AND place_id = ? AND include_notes = ? AND include_visits = ?
            ORDER BY created_at DESC LIMIT 1
            """,
            (owner_id, place["id"], int(bool(include_notes)), int(bool(include_visits))),
        ).fetchone()
    if existing is not None:
        return _row_to_place_share(existing)

    slug = ""
    for _ in range(8):
        candidate = make_share_slug()
        if get_place_share(candidate) is None:
            slug = candidate
            break
    if not slug:
        raise RuntimeError("공유 코드를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.")

    payload = {
        "slug": slug,
        "owner_id": owner_id,
        "place_id": place["id"],
        "name": str(place["name"])[:PLACE_SHARE_TITLE_MAX],
        "region": place.get("region"),
        "address": place.get("address"),
        "category": place.get("category") or "기타",
        "summary": place.get("summary"),
        "tags_json": _dump(place.get("tags") or []),
        "menus_json": _dump(place.get("menus") or []),
        "lat": place.get("lat"),
        "lng": place.get("lng"),
        "note": place.get("note") if include_notes else None,
        "rating": int(place.get("rating") or 0) if include_notes else 0,
        "visited": 1 if include_visits and place.get("visited") else 0,
        "visit_verdict": place.get("visit_verdict") if include_visits else None,
        "include_notes": int(bool(include_notes)),
        "include_visits": int(bool(include_visits)),
        "created_at": _now(),
    }
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO place_shares (slug, owner_id, place_id, name, region, address, category, summary,
                                      tags_json, menus_json, lat, lng, note, rating, visited, visit_verdict,
                                      include_notes, include_visits, view_count, created_at)
            VALUES (:slug, :owner_id, :place_id, :name, :region, :address, :category, :summary,
                    :tags_json, :menus_json, :lat, :lng, :note, :rating, :visited, :visit_verdict,
                    :include_notes, :include_visits, 0, :created_at)
            """,
            payload,
        )
    created = get_place_share(slug)
    assert created is not None
    return created


def get_place_share(slug: str) -> dict[str, Any] | None:
    code = (slug or "").strip()
    if not code:
        return None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM place_shares WHERE slug = ?", (code,)).fetchone()
    return _row_to_place_share(row) if row else None


def delete_place_share(slug: str, owner_id: str | None) -> bool:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        cursor = conn.execute(
            f"DELETE FROM place_shares WHERE slug = ? AND {owner_clause}", [slug, *owner_params]
        )
    return cursor.rowcount > 0


def increment_place_share(slug: str) -> None:
    with get_conn() as conn:
        conn.execute("UPDATE place_shares SET view_count = view_count + 1 WHERE slug = ?", (slug,))


def list_place_share_ids(owner_id: str | None) -> set[str]:
    """이미 공유한 장소 id(상세에서 '공유함' 표시에 쓴다)."""
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT place_id FROM place_shares WHERE {owner_clause}", owner_params
        ).fetchall()
    return {str(row["place_id"]) for row in rows if row["place_id"]}


# --------------------------------------------------------------------------- #
# 앱 '의견 보내기' — 버그 제보·기능 제안·기타 한 줄 피드백(2026-12-17)
# - 별도 구글폼 없이 앱 안에서 바로 쌓는다. 로그인 전(게스트)에도 보낼 수 있다.
# - 누가 썼는지는 `user_id`로만 남기고, 계정을 지우면 NULL로 끊는다(이름·이메일은 저장하지 않는다).
# --------------------------------------------------------------------------- #
FEEDBACK_CATEGORIES = ("bug", "idea", "etc")
FEEDBACK_MESSAGE_MAX = 1000
FEEDBACK_APP_VERSION_MAX = 20
FEEDBACK_PLATFORM_MAX = 20


def create_feedback(
    *,
    category: str,
    message: str,
    user_id: str | None = None,
    app_version: str | None = None,
    build: str | None = None,
    platform: str | None = None,
) -> dict[str, Any]:
    """피드백 한 건을 저장한다. 값 검증은 호출부(API)가 먼저 한다."""
    item = {
        "id": f"fb_{uuid.uuid4().hex[:10]}",
        "user_id": user_id or None,
        "category": str(category)[:20],
        "message": str(message).strip()[:FEEDBACK_MESSAGE_MAX],
        "app_version": (str(app_version)[:FEEDBACK_APP_VERSION_MAX] if app_version else None),
        "build": (str(build)[:FEEDBACK_APP_VERSION_MAX] if build else None),
        "platform": (str(platform)[:FEEDBACK_PLATFORM_MAX] if platform else None),
        "created_at": _now(),
    }
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO feedback (id, user_id, category, message, app_version, build, platform, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                item["id"], item["user_id"], item["category"], item["message"],
                item["app_version"], item["build"], item["platform"], item["created_at"],
            ),
        )
    return item


def list_feedback(limit: int = 50) -> list[dict[str, Any]]:
    """최근 피드백(운영 확인·테스트용). 앱 응답에는 쓰지 않는다."""
    size = max(1, min(int(limit or 50), 200))
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM feedback ORDER BY created_at DESC LIMIT ?", (size,)
        ).fetchall()
    return [dict(row) for row in rows]


# --------------------------------------------------------------------------- #
# 가벼운 친구(3단계 #25) — 공유 링크를 연 사람이 '따라가기'를 누르면 그 사람의
# 공개 공유만 새 소식으로 보인다. 계정 id·이메일은 응답에 넣지 않는다.
# --------------------------------------------------------------------------- #
FOLLOW_MAX = 50


def follow_user(follower_id: str, followee_id: str) -> bool:
    if not follower_id or not followee_id or follower_id == followee_id:
        return False
    if get_user(followee_id) is None:
        return False
    with get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?", (follower_id,)
        ).fetchone()
        if int(count["n"] or 0) >= FOLLOW_MAX:
            return False
        conn.execute(
            "INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?) "
            "ON CONFLICT (follower_id, followee_id) DO NOTHING",
            (follower_id, followee_id, _now()),
        )
    return True


def unfollow_user(follower_id: str, followee_id: str) -> bool:
    with get_conn() as conn:
        cursor = conn.execute(
            "DELETE FROM follows WHERE follower_id = ? AND followee_id = ?", (follower_id, followee_id)
        )
    return cursor.rowcount > 0


def is_following(follower_id: str | None, followee_id: str | None) -> bool:
    if not follower_id or not followee_id:
        return False
    with get_conn() as conn:
        row = conn.execute(
            "SELECT 1 AS ok FROM follows WHERE follower_id = ? AND followee_id = ?",
            (follower_id, followee_id),
        ).fetchone()
    return row is not None


def owner_display_name(user_id: str | None) -> str | None:
    if not user_id:
        return None
    user = get_user(user_id)
    if not user:
        return None
    name = (user.get("display_name") or "").strip()
    return name[:20] or None


def list_friends(user_id: str, limit: int = 30) -> list[dict[str, Any]]:
    """내가 따라가는 사람들. 이름·따라간 날·공개한 지도 수·최신 공유 링크만 돌려준다."""
    if not user_id:
        return []
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT u.display_name AS name, f.created_at AS followed_at,
                   (SELECT COUNT(*) FROM shared_collections sc WHERE sc.owner_id = f.followee_id) AS shared_count,
                   (SELECT sc.slug FROM shared_collections sc WHERE sc.owner_id = f.followee_id
                    ORDER BY sc.created_at DESC LIMIT 1) AS latest_slug,
                   (SELECT sc.title FROM shared_collections sc WHERE sc.owner_id = f.followee_id
                    ORDER BY sc.created_at DESC LIMIT 1) AS latest_title,
                   (SELECT sc.created_at FROM shared_collections sc WHERE sc.owner_id = f.followee_id
                    ORDER BY sc.created_at DESC LIMIT 1) AS latest_at
            FROM follows f JOIN users u ON u.id = f.followee_id
            WHERE f.follower_id = ?
            ORDER BY f.created_at DESC LIMIT ?
            """,
            (user_id, int(limit)),
        ).fetchall()
    return [dict(row) for row in rows]


def friend_collections(user_id: str, limit: int = 20) -> list[dict[str, Any]]:
    """친구들이 공개한 공유 지도(최신 순). `owner_name`은 공유 페이지에 보이는 이름뿐이다."""
    if not user_id:
        return []
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT sc.*, u.display_name AS owner_name
            FROM follows f
            JOIN shared_collections sc ON sc.owner_id = f.followee_id
            JOIN users u ON u.id = f.followee_id
            WHERE f.follower_id = ?
            ORDER BY sc.created_at DESC LIMIT ?
            """,
            (user_id, int(limit)),
        ).fetchall()
    return [_row_to_collection(row) for row in rows]


def collection_owner_name(owner_id: str | None) -> str | None:
    return owner_display_name(owner_id)


# --------------------------------------------------------------------------- #
# 나의 기록(3단계 #19) — 저장·방문·또 갈래요와 동네/카테고리/월별 분포.
# --------------------------------------------------------------------------- #
def records(owner_id: str | None) -> dict[str, Any]:
    owner_clause, owner_params = _owner_where(owner_id)
    with get_conn() as conn:
        totals = conn.execute(
            f"""
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN is_sample = 0 THEN 1 ELSE 0 END) AS saved,
                   SUM(CASE WHEN visited THEN 1 ELSE 0 END) AS visited,
                   SUM(CASE WHEN visited AND visit_verdict = 'love' THEN 1 ELSE 0 END) AS love,
                   SUM(CASE WHEN visited AND visit_verdict = 'ok' THEN 1 ELSE 0 END) AS ok,
                   SUM(CASE WHEN visited AND visit_verdict = 'skip' THEN 1 ELSE 0 END) AS skip
            FROM places WHERE {owner_clause}
            """,
            owner_params,
        ).fetchone()
        regions = conn.execute(
            f"""
            SELECT region AS name, COUNT(*) AS count,
                   SUM(CASE WHEN visited THEN 1 ELSE 0 END) AS visited
            FROM places WHERE {owner_clause} AND is_sample = 0 AND region IS NOT NULL AND region != ''
            GROUP BY region ORDER BY count DESC, name ASC LIMIT 5
            """,
            owner_params,
        ).fetchall()
        categories = conn.execute(
            f"""
            SELECT category AS name, COUNT(*) AS count,
                   SUM(CASE WHEN visited THEN 1 ELSE 0 END) AS visited
            FROM places WHERE {owner_clause} AND is_sample = 0
            GROUP BY category ORDER BY count DESC LIMIT 6
            """,
            owner_params,
        ).fetchall()
        monthly = conn.execute(
            f"""
            SELECT substr(COALESCE(visited_at, updated_at, created_at), 1, 7) AS month,
                   COUNT(*) AS count
            FROM places WHERE {owner_clause} AND visited
            GROUP BY month ORDER BY month DESC LIMIT 12
            """,
            owner_params,
        ).fetchall()
        saved_monthly = conn.execute(
            f"""
            SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS count
            FROM places WHERE {owner_clause} AND is_sample = 0
            GROUP BY month ORDER BY month DESC LIMIT 12
            """,
            owner_params,
        ).fetchall()
        recent = conn.execute(
            f"""
            SELECT * FROM places WHERE {owner_clause} AND visited
            ORDER BY COALESCE(visited_at, updated_at, created_at) DESC, id DESC LIMIT 5
            """,
            owner_params,
        ).fetchall()
    return {
        "totals": {key: int((totals or {})[key] or 0) for key in ("total", "saved", "visited", "love", "ok", "skip")},
        "top_regions": [
            {"name": row["name"], "count": int(row["count"] or 0), "visited": int(row["visited"] or 0)}
            for row in regions
        ],
        "top_categories": [
            {"name": row["name"], "count": int(row["count"] or 0), "visited": int(row["visited"] or 0)}
            for row in categories
        ],
        "monthly_visits": [
            {"month": row["month"], "count": int(row["count"] or 0)} for row in reversed(monthly)
        ],
        "monthly_saved": [
            {"month": row["month"], "count": int(row["count"] or 0)} for row in reversed(saved_monthly)
        ],
        "recent_visits": [_row_to_place(row) for row in recent],
    }


# --------------------------------------------------------------------------- #
# 파티 실시간(3단계 #23) — 후보·투표·멤버가 바뀌면 달라지는 짧은 지문.
# --------------------------------------------------------------------------- #
def party_revision(party_id: str) -> str:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT (SELECT COUNT(*) FROM party_members WHERE party_id = ?) AS members,
                   (SELECT COUNT(*) FROM party_places WHERE party_id = ?) AS places,
                   (SELECT COUNT(*) FROM party_votes WHERE party_id = ?) AS votes,
                   (SELECT COALESCE(MAX(created_at), '') FROM party_places WHERE party_id = ?) AS last_place,
                   (SELECT COALESCE(MAX(created_at), '') FROM party_votes WHERE party_id = ?) AS last_vote
            """,
            (party_id, party_id, party_id, party_id, party_id),
        ).fetchone()
    if row is None:
        return "0:0:0"
    return f"{row['members']}:{row['places']}:{row['votes']}:{row['last_place']}:{row['last_vote']}"


def apply_referral(user_id: str, code: str | None) -> dict[str, Any]:
    """추천코드를 적용한다(1회 제한·자기 자신 금지). 성공하면 내 요약을 돌려준다."""
    normalized = normalize_referral_code(code)
    if not normalized:
        raise ReferralError("invalid_code", "추천코드 형식이 맞지 않아요. PN-으로 시작하는 4자리 코드예요.")
    my_code = ensure_referral_code(user_id)
    if my_code is None:
        raise ReferralError("unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
    if normalized == my_code:
        raise ReferralError("own_code", "내 추천코드는 적용할 수 없어요.")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT referred_by FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if row is None:
            raise ReferralError("unauthorized", "계정을 찾을 수 없어요. 다시 로그인해 주세요.")
        if row["referred_by"]:
            raise ReferralError("already_applied", "이미 추천코드를 적용했어요. 한 번만 적용할 수 있어요.")
        inviter = conn.execute(
            "SELECT id, referral_reward_until FROM users WHERE referral_code = ?", (normalized,)
        ).fetchone()
        if inviter is None:
            raise ReferralError("code_not_found", "그 추천코드를 찾을 수 없어요. 코드를 다시 확인해 주세요.")
        mine = conn.execute(
            "SELECT referral_reward_until FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        conn.execute(
            "UPDATE users SET referred_by = ?, referral_reward_until = ? WHERE id = ?",
            (normalized, _reward_until(mine["referral_reward_until"] if mine else None), user_id),
        )
        # 코드를 알려 준 친구도 같은 7일 패스를 받는다("둘 다 혜택").
        conn.execute(
            "UPDATE users SET referral_reward_until = ? WHERE id = ?",
            (_reward_until(inviter["referral_reward_until"]), inviter["id"]),
        )
        conn.commit()
    summary = referral_summary(user_id)
    assert summary is not None
    return {**summary, "applied": True, "message": f"추천코드 {normalized}를 적용했어요. 둘 다 7일 패스를 받았어요!"}

# Durable analysis jobs are deliberately small and portable: all columns use types accepted by SQLite and Postgres.
ANALYSIS_JOBS_SCHEMA = """
CREATE TABLE IF NOT EXISTS place_analysis_jobs (
    id TEXT PRIMARY KEY, owner_id TEXT, owner_scope TEXT NOT NULL, input_key TEXT NOT NULL,
    idempotency_key TEXT NOT NULL, url TEXT, text TEXT, status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, result_json TEXT, error_code TEXT, error_message TEXT,
    saved_place_id TEXT, manual_save INTEGER NOT NULL DEFAULT 0, folder_id TEXT,
    ios_share INTEGER NOT NULL DEFAULT 0,
    worker_id TEXT, lease_expires_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(owner_scope, input_key), UNIQUE(owner_scope, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_place_analysis_jobs_owner_created ON place_analysis_jobs(owner_scope, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_place_analysis_jobs_status ON place_analysis_jobs(status, created_at);
CREATE TABLE IF NOT EXISTS analysis_push_deliveries (
    job_id TEXT NOT NULL REFERENCES place_analysis_jobs(id) ON DELETE CASCADE,
    receipt_id TEXT NOT NULL, push_token TEXT NOT NULL, next_attempt INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, duplicate INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (job_id, receipt_id)
);
CREATE INDEX IF NOT EXISTS idx_analysis_push_due ON analysis_push_deliveries(next_attempt);
"""

def _init_analysis_jobs(conn: Connection) -> None:
    conn.executescript(ANALYSIS_JOBS_SCHEMA)
    columns = _existing_columns(conn, "place_analysis_jobs")
    if columns is not None and "manual_save" not in columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE place_analysis_jobs ADD COLUMN{guard} manual_save INTEGER NOT NULL DEFAULT 0")
    if columns is not None and "folder_id" not in columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE place_analysis_jobs ADD COLUMN{guard} folder_id TEXT")
    if columns is not None and "ios_share" not in columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE place_analysis_jobs ADD COLUMN{guard} ios_share INTEGER NOT NULL DEFAULT 0")
    delivery_columns = _existing_columns(conn, "analysis_push_deliveries")
    if delivery_columns is not None and "duplicate" not in delivery_columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE analysis_push_deliveries ADD COLUMN{guard} duplicate INTEGER NOT NULL DEFAULT 0")
    # 다중 인스턴스 안전 장치(2026-12-19): 어느 워커가 점유했는지와 lease 만료 시각.
    if columns is not None and "worker_id" not in columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE place_analysis_jobs ADD COLUMN{guard} worker_id TEXT")
    if columns is not None and "lease_expires_at" not in columns:
        guard = " IF NOT EXISTS" if conn.dialect == "postgres" else ""
        conn.execute(f"ALTER TABLE place_analysis_jobs ADD COLUMN{guard} lease_expires_at TEXT")
# --------------------------------------------------------------------------- #
# AI 분석 일일 사용량 (수익화: 하루 무료 5회 + 보상형 광고 보너스)
# - 세는 단위는 한국 시간 하루(`YYYY-MM-DD`)다. 일반 지도 링크·직접 검색은 세지 않는다.
# - 광고 보상 횟수(`rewarded_count`)는 따로 남겨 하루 상한·쿨다운을 지킨다.
# --------------------------------------------------------------------------- #
def ai_usage_day(now: str | None = None) -> str:
    """사용량을 세는 날짜(한국 시간). `2026-12-06`."""
    return (now or _now())[:10]


def get_ai_usage(user_id: str, day: str | None = None) -> dict[str, Any]:
    """그날의 사용 횟수·광고 보상 횟수. 기록이 없으면 0."""
    day = day or ai_usage_day()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT used, rewarded_count, last_reward_at FROM ai_daily_usage WHERE user_id = ? AND day = ?",
            (user_id, day),
        ).fetchone()
    return {
        "day": day,
        "used": int(row["used"]) if row else 0,
        "rewarded_count": int(row["rewarded_count"]) if row else 0,
        "last_reward_at": int(row["last_reward_at"]) if row and row["last_reward_at"] is not None else None,
    }


def claim_ai_usage(user_id: str, limit: int, day: str | None = None, *, units: int = 1) -> bool:
    """한도 안이면 `units`회(기본 1)를 원자적으로 차감하고 True. 모자라면 아무것도 바꾸지 않고 False.

    캡처 일괄 읽기처럼 한 요청이 여러 회를 차감할 때도 `used + units <= limit` 조건을 한 UPDATE
    안에 묶어 동시 요청이 한도를 넘지 못한다.
    """
    day = day or ai_usage_day()
    now = _now()
    units = max(1, int(units))
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO ai_daily_usage (user_id, day, used, rewarded_count, updated_at)
               VALUES (?, ?, 0, 0, ?)
               ON CONFLICT(user_id, day) DO NOTHING""",
            (user_id, day, now),
        )
        cur = conn.execute(
            """UPDATE ai_daily_usage SET used = used + ?, updated_at = ?
               WHERE user_id = ? AND day = ? AND used + ? <= ?""",
            (units, now, user_id, day, units, max(0, int(limit))),
        )
        conn.commit()
        return bool(cur.rowcount)


def increment_ai_usage(user_id: str, day: str | None = None, *, units: int = 1) -> int:
    """횟수만 `units`(기본 1) 늘린다(한도 없는 계정의 통계용). 늘어난 오늘 사용량을 돌려준다."""
    day = day or ai_usage_day()
    now = _now()
    units = max(1, int(units))
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO ai_daily_usage (user_id, day, used, rewarded_count, updated_at)
               VALUES (?, ?, ?, 0, ?)
               ON CONFLICT(user_id, day) DO UPDATE
               SET used = ai_daily_usage.used + ?, updated_at = ?""",
            (user_id, day, units, now, units, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT used FROM ai_daily_usage WHERE user_id = ? AND day = ?", (user_id, day)
        ).fetchone()
    return int(row["used"]) if row else units


def ai_global_usage(day: str | None = None) -> dict[str, Any]:
    """그날 모든 계정을 합한 AI 호출 수·이미지 수·추정 원가(마이크로 달러).

    전체 합산 하루 원가 회로 차단기(`billing.global_daily_breaker`)가 읽는다.
    """
    day = day or ai_usage_day()
    with get_conn() as conn:
        row = conn.execute(
            """SELECT COALESCE(SUM(ai_calls), 0) AS ai_calls,
                      COALESCE(SUM(ai_images), 0) AS ai_images,
                      COALESCE(SUM(est_cost_microusd), 0) AS est_cost_microusd,
                      COUNT(DISTINCT user_id) AS active_users
               FROM ai_daily_usage WHERE day = ?""",
            (day,),
        ).fetchone()
    return {
        "day": day,
        "ai_calls": int(row["ai_calls"]) if row else 0,
        "ai_images": int(row["ai_images"]) if row else 0,
        "est_cost_microusd": int(row["est_cost_microusd"]) if row else 0,
        "active_users": int(row["active_users"]) if row else 0,
    }


def _merge_label_counts(raw: Any, extra: dict[str, int] | None) -> str:
    """`{"a": 1}` JSON에 새 라벨 횟수를 더해 문자열로 돌려준다(라벨만, 본문 없음)."""
    counts: dict[str, int] = {}
    if raw:
        try:
            loaded = json.loads(str(raw))
        except (TypeError, ValueError):
            loaded = None
        if isinstance(loaded, dict):
            counts = {str(key): int(value) for key, value in loaded.items()}
    for key, value in (extra or {}).items():
        if value:
            counts[str(key)] = counts.get(str(key), 0) + int(value)
    return json.dumps(counts, ensure_ascii=False, sort_keys=True) if counts else ""


def add_ai_usage_metrics(
    user_id: str,
    *,
    day: str | None = None,
    ai_calls: int = 0,
    ai_images: int = 0,
    tokens_in: int = 0,
    tokens_out: int = 0,
    est_cost_microusd: int = 0,
    endpoints: dict[str, int] | None = None,
    models: dict[str, int] | None = None,
) -> dict[str, Any]:
    """그날의 AI 호출·이미지·토큰·추정 원가를 더하고, 더한 뒤의 하루 합계를 돌려준다.

    계측 전용이다(한도 계산에는 쓰지 않는다). 저장하는 것은 숫자와 엔드포인트·모델 라벨뿐이고
    프롬프트·이미지·응답 본문을 받는 인자는 없다. 라벨은 JSON으로 합쳐 둔다.
    """
    day = day or ai_usage_day()
    now = _now()
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO ai_daily_usage (user_id, day, used, rewarded_count, updated_at)
               VALUES (?, ?, 0, 0, ?)
               ON CONFLICT(user_id, day) DO NOTHING""",
            (user_id, day, now),
        )
        row = conn.execute(
            "SELECT endpoints, models FROM ai_daily_usage WHERE user_id = ? AND day = ?",
            (user_id, day),
        ).fetchone()
        merged_endpoints = _merge_label_counts(row["endpoints"] if row else None, endpoints)
        merged_models = _merge_label_counts(row["models"] if row else None, models)
        conn.execute(
            """UPDATE ai_daily_usage
               SET ai_calls = ai_calls + ?, ai_images = ai_images + ?,
                   tokens_in = tokens_in + ?, tokens_out = tokens_out + ?,
                   est_cost_microusd = est_cost_microusd + ?,
                   endpoints = ?, models = ?, updated_at = ?
               WHERE user_id = ? AND day = ?""",
            (
                max(0, int(ai_calls)), max(0, int(ai_images)),
                max(0, int(tokens_in)), max(0, int(tokens_out)),
                max(0, int(est_cost_microusd)), merged_endpoints, merged_models, now,
                user_id, day,
            ),
        )
        conn.commit()
        totals = conn.execute(
            """SELECT ai_calls, ai_images, tokens_in, tokens_out, est_cost_microusd
               FROM ai_daily_usage WHERE user_id = ? AND day = ?""",
            (user_id, day),
        ).fetchone()
    return {
        "day": day,
        "ai_calls": int(totals["ai_calls"]) if totals else 0,
        "ai_images": int(totals["ai_images"]) if totals else 0,
        "tokens_in": int(totals["tokens_in"]) if totals else 0,
        "tokens_out": int(totals["tokens_out"]) if totals else 0,
        "est_cost_microusd": int(totals["est_cost_microusd"]) if totals else 0,
    }


def add_ai_reward(
    user_id: str,
    *,
    max_rewards: int,
    cooldown_seconds: int,
    day: str | None = None,
    now_epoch: int | None = None,
) -> dict[str, Any]:
    """보상형 광고 시청 1회를 기록한다. 하루 상한·쿨다운에 걸리면 `granted=False`.

    확인과 기록을 한 UPDATE 로 묶어 동시 요청으로도 상한을 넘지 않는다.
    """
    day = day or ai_usage_day()
    current_epoch = int(time.time() if now_epoch is None else now_epoch)
    cutoff = current_epoch - max(0, int(cooldown_seconds))
    now = _now()
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO ai_daily_usage (user_id, day, used, rewarded_count, updated_at)
               VALUES (?, ?, 0, 0, ?)
               ON CONFLICT(user_id, day) DO NOTHING""",
            (user_id, day, now),
        )
        cur = conn.execute(
            """UPDATE ai_daily_usage
               SET rewarded_count = rewarded_count + 1, last_reward_at = ?, updated_at = ?
               WHERE user_id = ? AND day = ? AND rewarded_count < ?
                 AND (last_reward_at IS NULL OR last_reward_at <= ?)""",
            (current_epoch, now, user_id, day, max(0, int(max_rewards)), cutoff),
        )
        conn.commit()
        granted = bool(cur.rowcount)
    return {"granted": granted, **get_ai_usage(user_id, day)}


# --------------------------------------------------------------------------- #
# 동선 길찾기 일일 호출 예산 (날짜·수단별 DB 원자 차감)
# - 날짜는 KST `YYYY-MM-DD`, 수단은 walk|transit|car.
# - 서버가 재시작되거나 프로세스가 여러 개여도 합산이 유지되도록, 프로세스 메모리가 아니라
#   DB 행의 `used`를 원자적으로 더한다(`used + ? <= limit` 조건을 UPDATE 한 문장에 묶는다).
# --------------------------------------------------------------------------- #
def ensure_route_directions_quota_table() -> None:
    """init_db 없이 동선 길찾기 예산 표만 먼저 쓰는 경로(단위 테스트)를 위한 보장."""
    with get_conn() as conn:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS route_directions_daily_quota (
                   day        TEXT NOT NULL,
                   mode       TEXT NOT NULL,
                   used       INTEGER NOT NULL DEFAULT 0,
                   updated_at TEXT NOT NULL,
                   PRIMARY KEY (day, mode)
               )"""
        )
        conn.commit()


def route_directions_daily_used(day: str, mode: str) -> int:
    """그날(KST)·수단의 누적 실제 호출 시도 횟수(기록이 없으면 0)."""
    with get_conn() as conn:
        row = conn.execute(
            "SELECT used FROM route_directions_daily_quota WHERE day = ? AND mode = ?", (day, mode)
        ).fetchone()
    return int(row["used"]) if row else 0


def claim_route_directions_daily_quota(day: str, mode: str, limit: int, amount: int = 1) -> bool:
    """한도 안이면 `amount`회를 원자적으로 더하고 True. 한도를 넘으면 아무것도 바꾸지 않고 False.

    - `INSERT ... ON CONFLICT DO NOTHING`으로 (날짜, 수단) 행을 보장한 뒤
      `UPDATE ... WHERE used + ? <= ?` 한 문장으로 확인과 증가를 같이 한다.
    - SQLite는 첫 쓰기 문장에서 잠금을 잡고 커밋까지 다른 연결의 쓰기를 막는다.
    - PostgreSQL은 행 잠금을 잡은 뒤 READ COMMITTED에서 WHERE 조건을 새 행 값으로 다시 확인한다.
      그래서 동시 요청이 와도 `used`가 `limit`을 넘지 않는다.
    """
    amount = int(amount)
    limit = int(limit)
    if amount <= 0:
        return True
    if limit <= 0:
        return False
    now = _now()
    with get_conn() as conn:
        conn.execute(
            """INSERT INTO route_directions_daily_quota (day, mode, used, updated_at)
               VALUES (?, ?, 0, ?)
               ON CONFLICT(day, mode) DO NOTHING""",
            (day, mode, now),
        )
        cur = conn.execute(
            """UPDATE route_directions_daily_quota SET used = used + ?, updated_at = ?
               WHERE day = ? AND mode = ? AND used + ? <= ?""",
            (amount, now, day, mode, amount, limit),
        )
        conn.commit()
        return bool(cur.rowcount)
