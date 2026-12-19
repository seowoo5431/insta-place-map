-- 021: iOS 공유 즉시 자동 저장 (2026-12-19)
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `ALTER TABLE`로도 채워진다).
--   psql "$DATABASE_URL" -f docs/migrations/021_ios_share_auto_save.sql
--
-- - `place_analysis_jobs.ios_share`: iOS 공유 확장(또는 그 대기 큐 재전송)으로 만든 작업.
--   엄격한 자동 저장 게이트를 타서, 확실한 장소면 공유 직후 서버가 바로 저장한다.
-- - `analysis_push_deliveries.duplicate`: 이미 저장된 링크를 다시 공유한 알림인지.
--   저장 완료 문구 대신 '이미 담은 장소예요'(확인 화면 이동)로 보낸다.
ALTER TABLE place_analysis_jobs ADD COLUMN IF NOT EXISTS ios_share INTEGER NOT NULL DEFAULT 0;
ALTER TABLE analysis_push_deliveries ADD COLUMN IF NOT EXISTS duplicate INTEGER NOT NULL DEFAULT 0;
