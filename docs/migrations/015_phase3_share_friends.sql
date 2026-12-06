-- 015: 3단계(재밌음·바이럴) — 장소 1곳 공유·친구 따라가기·다녀옴 배지 공개
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `CREATE TABLE IF NOT EXISTS`로도 만들어진다).
--   psql "$DATABASE_URL" -f docs/migrations/015_phase3_share_friends.sql
--
-- - `shared_collections.include_visits`: 공유 페이지에 '다녀옴 · 또 갈래요' 배지를 보여 줄지.
--   기본 0(비공개)이다. 공유할 때 작성자가 켤 때만 1이 된다.
ALTER TABLE shared_collections ADD COLUMN IF NOT EXISTS include_visits INTEGER NOT NULL DEFAULT 0;

-- 장소 1곳 공유(#20): 링크를 받은 사람은 이 표의 내용만 본다.
--   이름·좌표·메뉴는 공유 시점 그대로 떠 두고, 메모·별점·방문 기록은 작성자가 허용한 것만 담는다.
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

-- 가벼운 친구(#25): 공유 링크에서 '따라가기'를 누른 사람만. 상대의 공개 공유만 보인다.
CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL,
    PRIMARY KEY (follower_id, followee_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id, created_at DESC);
