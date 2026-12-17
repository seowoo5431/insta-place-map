-- 018: 앱 '의견 보내기' — 한 줄 피드백 저장
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `CREATE TABLE IF NOT EXISTS`로도 만들어진다).
--   psql "$DATABASE_URL" -f docs/migrations/018_feedback.sql
--
-- - 버그 제보(`bug`) · 기능 제안(`idea`) · 기타(`etc`) 세 가지만 받는다.
-- - `user_id`는 남기되, 계정을 지우면 앱이 NULL로 끊는다(누가 썼는지 계속 남기지 않는다).
-- - 이름·이메일·기기 id 같은 개인정보는 저장하지 않는다(앱 버전·플랫폼만 함께 남긴다).
CREATE TABLE IF NOT EXISTS feedback (
    id          TEXT PRIMARY KEY,
    user_id     TEXT,
    category    TEXT NOT NULL,
    message     TEXT NOT NULL,
    app_version TEXT,
    build       TEXT,
    platform    TEXT,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
