-- 020: 계정별 일일 AI 호출·추정 원가 계측 (3차 C, 2026-12-18)
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `ALTER TABLE`로도 채워진다).
--   psql "$DATABASE_URL" -f docs/migrations/020_ai_usage_metrics.sql
--
-- - 숫자 칸만 더한다: 호출 수·이미지 입력 수·입출력 토큰·추정 원가(마이크로 달러).
-- - `endpoints`·`models`에는 엔드포인트 라벨과 모델 이름별 호출 수만 JSON으로 둔다.
-- - 프롬프트·이미지·모델 응답 본문을 저장하는 칸은 없다(개인정보·비밀 보관 없음).
-- - 기존 한도 계산(`used`·`rewarded_count`)은 그대로다.
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS ai_calls INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS ai_images INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS tokens_in INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS tokens_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS est_cost_microusd INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS endpoints TEXT;
ALTER TABLE ai_daily_usage ADD COLUMN IF NOT EXISTS models TEXT;
