-- 기존 분석 작업이 있는 배포에 수동 저장 옵션을 추가한다.
ALTER TABLE IF EXISTS place_analysis_jobs ADD COLUMN IF NOT EXISTS manual_save INTEGER NOT NULL DEFAULT 0;
