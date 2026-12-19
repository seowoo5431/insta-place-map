-- 022: 분석 작업 워커 점유(worker_id)와 lease 만료(lease_expires_at) (2026-12-19)
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `ALTER TABLE`로도 채워진다).
--   psql "$DATABASE_URL" -f docs/migrations/022_analysis_job_leases.sql
--
-- - 여러 Render 인스턴스가 같은 `place_analysis_jobs`를 볼 때, 살아 있는 인스턴스가 처리 중인
--   작업을 다른 인스턴스가 `queued`로 되돌리지 않게 점유 시각(lease)을 남긴다.
-- - 값은 서버 내부용이다(응답에 보내지 않는다). 개인정보·본문은 저장하지 않는다.
ALTER TABLE place_analysis_jobs ADD COLUMN IF NOT EXISTS worker_id TEXT;
ALTER TABLE place_analysis_jobs ADD COLUMN IF NOT EXISTS lease_expires_at TEXT;
