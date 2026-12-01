-- 핀맵 마이그레이션 003: 사진·핀 좋아요/코멘트, 6종 카테고리 (핀맵 보완)
--
-- 이미 001로 만든 데이터베이스에 적용한다. 새로 만드는 DB는 001만 적용해도 같은 상태가 된다
-- (001_init_postgres.sql에 이 변경이 반영되어 있다).
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/003_pindmap_parity.sql
--
-- 원칙
-- - `place_photos`는 장소당 최대 5장의 작은 사진(base64)을 둔다. 응답에는 추측하기 어려운
--   사진 id로 만든 주소(`/api/photos/{id}`)만 내보낸다.
-- - `pin_likes`는 공유 지도 한 장의 핀별 좋아요 수만 센다. 로그인 사용자는 `u:{user_id}`,
--   비로그인 열람자는 기기가 만든 임의 키(`a:{key}`)로만 구분하고 계정 정보는 남기지 않는다.
-- - `pin_comments`는 핀 한 곳의 한줄 코멘트(최대 120자)다. 작성자 계정은 내보내지 않는다.
-- - 카테고리는 맛집·카페·술집·쇼핑·숙소·기타 6종으로 바뀌었다. 예전 값은 아래 UPDATE로 옮긴다.

CREATE TABLE IF NOT EXISTS place_photos (
    id          TEXT PRIMARY KEY,
    place_id    TEXT NOT NULL,
    owner_id    TEXT,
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
    created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pin_comments ON pin_comments(collection_slug, place_id, created_at);

UPDATE places SET category = '맛집' WHERE category = '식당';
UPDATE places SET category = '카페' WHERE category = '디저트';
UPDATE places SET category = '술집' WHERE category = '바';
