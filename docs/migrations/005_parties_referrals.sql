-- 핀맵 마이그레이션 005: 파티(모임) 공동 지도·투표 + 추천코드(레퍼럴)
--
-- 이미 001로 만든 데이터베이스에 적용한다. 새로 만드는 DB는 001만 적용해도 같은 상태가 된다
-- (001_init_postgres.sql에 이 변경이 반영되어 있다). 앱은 시작할 때 `CREATE TABLE IF NOT EXISTS`와
-- `ALTER TABLE … ADD COLUMN`으로 같은 일을 스스로 한 번 더 확인하므로, Render 재배포만으로도 적용된다.
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/005_parties_referrals.sql
--
-- 원칙
-- - 파티는 `invite_code`(6자) 하나로 초대한다. 링크를 아는 사람만 들어오고, 로그인 전에도 미리 구경할 수 있다.
-- - 후보(`party_places`)는 이름·동네·좌표만 복사한다. 다른 사람의 저장 장소 id·메모·계정 정보는 나가지 않는다.
-- - 투표(`party_votes`)는 `(파티, 후보, 투표자)` 한 줄이다. 같은 사람이 여러 번 눌러도 하나로 센다.
-- - 추천코드는 `PN-` + 헷갈리지 않는 4자(31자 집합). `referred_by`는 한 번만 채워진다(1회 제한).
-- - 기존 계정의 `referral_code`는 비어 있고, 처음 추천 화면을 열 때 서버가 채운다.
-- - 되돌리기:
--     DROP TABLE IF EXISTS party_votes, party_places, party_members, parties;
--     ALTER TABLE users DROP COLUMN IF EXISTS referral_code, DROP COLUMN IF EXISTS referred_by,
--       DROP COLUMN IF EXISTS referral_reward_until;

ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_reward_until TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code);

CREATE TABLE IF NOT EXISTS parties (
    id          TEXT PRIMARY KEY,
    invite_code TEXT NOT NULL,
    owner_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    memo        TEXT,
    meet_date   TEXT,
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
