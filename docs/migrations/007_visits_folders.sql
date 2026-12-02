-- 방문 도장과 사용자 폴더 추가
BEGIN;
ALTER TABLE places ADD COLUMN IF NOT EXISTS visited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE places ADD COLUMN IF NOT EXISTS visited_at TEXT;
ALTER TABLE places ADD COLUMN IF NOT EXISTS visit_verdict TEXT;
ALTER TABLE places ADD COLUMN IF NOT EXISTS visit_note TEXT;
UPDATE places SET visited = TRUE, visited_at = COALESCE(visited_at, updated_at, created_at)
WHERE status = 'visited' AND NOT visited;

CREATE TABLE IF NOT EXISTS collections (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    title       TEXT NOT NULL,
    emoji       TEXT,
    share_code  TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_share ON collections(share_code);
CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS collection_places (
    collection_id TEXT NOT NULL,
    place_id      TEXT NOT NULL,
    position      INTEGER NOT NULL DEFAULT 0,
    added_at      TEXT NOT NULL,
    PRIMARY KEY (collection_id, place_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_places_place ON collection_places(place_id);

COMMIT;
