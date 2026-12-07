-- 땅콩 쏙핀급 UX: 방문 사진 · 폴더 색/공동 편집 · 공유 시트 폴더
-- 이미 운영 중인 DB에 필요한 것만 적용한다(이미 있으면 무시).

-- 1) 방문 사진: place_photos.kind ('place' 일반 사진 | 'visit' 다녀왔어요 사진)
ALTER TABLE place_photos ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'place';
CREATE INDEX IF NOT EXISTS idx_photos_kind ON place_photos(place_id, kind, created_at);

-- 2) 폴더 대표 색: 지도 핀을 폴더 색으로 구분한다.
ALTER TABLE collections ADD COLUMN IF NOT EXISTS color TEXT;

-- 3) 폴더 공동 편집: 초대 코드로 참여한 친구·연인이 같은 폴더에 장소를 담는다.
CREATE TABLE IF NOT EXISTS collection_members (
    collection_id TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'editor',
    joined_at     TEXT NOT NULL,
    PRIMARY KEY (collection_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_members_user ON collection_members(user_id, joined_at DESC);

-- 4) 공유 시트에서 고른 폴더를 분석 작업에 기억한다.
ALTER TABLE place_analysis_jobs ADD COLUMN IF NOT EXISTS folder_id TEXT;
