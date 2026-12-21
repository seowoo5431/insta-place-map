-- 핀맵 PostgreSQL 초기 스키마 (v0.1.0 / issue #3)
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/001_init_postgres.sql
--
-- 원칙
-- - 애플리케이션은 시각을 ISO 8601 문자열(한국 시간 `+09:00`)로 저장한다. 그래서 created_at 등은
--   TIMESTAMPTZ가 아니라 TEXT다(기간 필터는 같은 형식의 문자열 비교로 동작한다).
-- - `places.owner_id`는 `users.id`를 가리키며, 계정 삭제 시 장소도 함께 지워진다.
-- - `places.canonical_place_key`는 같은 가게를 여러 사용자가 저장해도 한 줄로 집계하기 위한 키다.
--   `kakao:{id}` / `naver:{id}` / `norm:{이름}:{지역}` (앱이 채운다).
-- - `shared_collections`는 공유 지도·코스(issue #11)다. `slug`가 링크의 열쇠(`/m/{slug}`)이고,
--   장소는 `place_ids_json`(JSON 배열)에 id로만 담는다. 메모·별점은 `include_notes=1`일 때만 나간다.
-- - `places.ai_summary`는 AI 핵심 요약(한 줄 + 불릿 JSON)이다(Central Save). 없으면 NULL.
-- - `places.tags`는 자유 태그(사전 밖의 말도 허용, 최대 8개·태그당 12자) JSON 배열이다.
-- - `users.ad_free`는 1회 결제로 광고를 없앤 계정이다(issue #13).
-- - `users.referral_code`는 친구에게 보여 주는 내 추천코드(`PN-AB3K`)이고, `referred_by`는
--   나를 초대한 코드다(1회). `referral_reward_until`은 초대 보상 7일 패스 만료 시각이다.
-- - `parties`/`party_members`/`party_places`/`party_votes`는 파티(모임) 공동 지도·투표다.
--   `invite_code`가 초대 링크의 열쇠이고, 후보는 `party_places`, 투표는 `(파티, 후보, 투표자)` 한 줄이다.
-- - `outbound_clicks`는 길찾기·제휴 링크 클릭의 **익명 누적 수**다(issue #13).
--   장소·유형별 숫자만 두고 누가 눌렀는지는 남기지 않는다.
-- - 이 파일은 `app/db.py`의 POSTGRES_SCHEMA와 같은 내용이어야 한다.
--   `pytest tests/test_db.py`가 두 벌이 어긋나지 않는지 검사한다.
-- - 기존 SQLite 데이터를 옮길 때는 `scripts/copy_sqlite_to_postgres.py`를 쓴다(같은 폴더 README 참고).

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


-- 3단계(재밌음·바이럴): 장소 1곳 공유(#20)와 가벼운 친구 따라가기(#25)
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

-- 네이버 플레이스 사진·메뉴·영업시간 캐시(구역마다 한 줄). TTL은 app/db.py가 판단한다.
CREATE TABLE IF NOT EXISTS venue_cache (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    place_id    TEXT,
    payload     TEXT NOT NULL,
    fetched_at  TEXT NOT NULL,
    failed_at   TEXT,
    fail_reason TEXT
);

-- 앱 '의견 보내기'로 들어온 한 줄 피드백(버그 제보·기능 제안·기타).
--   user_id 는 남기되 계정을 지우면 NULL 로 끊는다(누가 썼는지 계속 남기지 않는다).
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

-- 공유·초대 웹의 관심 클릭(D-1, 2026-12-18). 개인정보 없이 (종류, 공유물, ref, 채널, 날짜)별 횟수만 센다.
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
