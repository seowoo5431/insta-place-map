-- 014: 장소 세부 업종(`sub_category`) — 칩 필터(#45)
--
-- 이미 운영 중인 PostgreSQL에 적용한다.
--   psql "$DATABASE_URL" -f docs/migrations/014_place_sub_category.sql
--
-- - `category`(맛집·카페·술집·쇼핑·숙소·기타) 아래의 세부 업종을 한 칸 더 둔다.
--   예: "베이커리", "브런치", "전시", "팝업".
-- - 지도에서 찍어 저장할 때 제공처 분류의 마지막 칸, 링크 분석에서는 `category_detail`을 쓴다.
-- - 값이 없는 기존 행은 그대로 NULL이며, 앱은 세부 업종 칩을 그리지 않는다.
ALTER TABLE places ADD COLUMN IF NOT EXISTS sub_category TEXT;
CREATE INDEX IF NOT EXISTS idx_places_sub_category ON places(owner_id, sub_category);
