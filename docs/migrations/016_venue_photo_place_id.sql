-- 016: 구글 Places 사진 — 저장 장소에 '확인된 지점 id'만 남긴다.
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `CREATE TABLE IF NOT EXISTS`와
-- `_migrate`로도 만들어지지만, 배포 전에 미리 넣어 두면 첫 요청이 느려지지 않는다).
--   psql "$DATABASE_URL" -f docs/migrations/016_venue_photo_place_id.sql
--
-- - `places.venue_photo_place_id`: 상호·주소가 일치해 하나로 확인된 구글 장소 id.
--   사진은 이 id로 서버가 프록시할 때마다 받아 오고, DB에 이미지를 복사하지 않는다
--   (구글 약관상 place id 보관은 허용, 사진 영구 저장은 피한다).
-- - `places.venue_photo_checked_at`: 사진이 없다고 확인한 시각. 이 값이 있으면 한 달 동안
--   같은 장소를 다시 부르지 않는다(비용 절감). 일시 오류에는 채우지 않아 곧 다시 시도한다.
ALTER TABLE places ADD COLUMN IF NOT EXISTS venue_photo_place_id TEXT;
ALTER TABLE places ADD COLUMN IF NOT EXISTS venue_photo_checked_at TEXT;
