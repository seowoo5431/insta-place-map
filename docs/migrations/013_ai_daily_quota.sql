-- 013: AI 분석 하루 무료 5회 + 보상형 광고(+5회) 사용량 표
--
-- 이미 운영 중인 PostgreSQL에 적용한다.
--   psql "$DATABASE_URL" -f docs/migrations/013_ai_daily_quota.sql
--
-- - 하루 한도는 한국 시간(Asia/Seoul) 날짜(`day`)로 센다.
-- - `used`는 실제 OpenAI 호출이 있었던 횟수만 센다(지도 링크·직접 검색은 세지 않는다).
-- - `rewarded_count`는 보상형 광고로 받은 +5회 묶음 수, `last_reward_at`은 마지막 시청 시각(epoch 초)이다.
--   서버가 하루 상한(기본 3회)과 쿨다운(기본 45초)을 이 값으로 지킨다.
CREATE TABLE IF NOT EXISTS ai_daily_usage (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day             TEXT NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    rewarded_count  INTEGER NOT NULL DEFAULT 0,
    last_reward_at  INTEGER,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (user_id, day)
);
