-- 핀맵 마이그레이션 004: 자유 태그 + AI 핵심 요약 + 캡처 일괄 담기 (Central Save + 피드맵)
--
-- 이미 001로 만든 데이터베이스에 적용한다. 새로 만드는 DB는 001만 적용해도 같은 상태가 된다
-- (001_init_postgres.sql에 이 변경이 반영되어 있다).
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/004_tags_and_capture.sql
--
-- 원칙
-- - `places.tags`는 001부터 있는 JSON 배열이다. 값의 뜻만 넓어진다: 사전 16개 말뿐 아니라
--   사용자가 만든 자유 태그도 저장한다(태그당 1~12자, 장소당 최대 8개). 스키마 변경은 없다.
-- - `places.ai_summary`는 AI 핵심 요약이다. `{"headline": "…", "bullets": [{"key","label","text"}]}`
--   JSON 한 덩이를 TEXT로 둔다. 없으면 NULL(빈 목록이 아니라 "아직 없음").
-- - 캡처 원본은 새 테이블을 만들지 않고 기존 `place_photos`에 그 장소의 사진으로 붙인다
--   (`POST /api/places/batch`가 장소 저장과 같은 요청에서 사진을 넣는다).
--   그래서 "왜 저장했는지"가 사진 한 장으로 남고, 사진 조회·삭제 규칙(장소당 5장)도 그대로다.
-- - 되돌리기: `ALTER TABLE places DROP COLUMN IF EXISTS ai_summary;` (태그는 스키마 변경 없음)

ALTER TABLE places ADD COLUMN IF NOT EXISTS ai_summary TEXT;

-- 이미 태그가 있는 행은 그대로 둔다(자유 태그는 값의 형식이 같다). 길이·개수는 앱과 API가 지킨다.
