-- 계정 삭제 Apple 토큰 회수(5.1.1(v)) · 공유 코멘트 신고/자동 숨김(1.2)
-- 이미 운영 중인 DB에 필요한 것만 적용한다(이미 있으면 무시).

-- 1) Apple refresh_token: 앱이 보낸 authorizationCode 를 교환해 보관하고, 계정 삭제 때 /auth/revoke 로 회수한다.
ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_refresh_token TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_refresh_token_at TEXT;

-- 2) 신고로 가린 코멘트 (글은 남기고 목록에서만 뺀다)
ALTER TABLE pin_comments ADD COLUMN IF NOT EXISTS hidden INTEGER NOT NULL DEFAULT 0;

-- 3) 코멘트 신고 1건 = (코멘트, 신고자 키) 한 줄. 같은 사람은 여러 번 눌러도 한 번만 센다.
CREATE TABLE IF NOT EXISTS pin_comment_reports (
    comment_id   TEXT NOT NULL,
    reporter_key TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    PRIMARY KEY (comment_id, reporter_key)
);
CREATE INDEX IF NOT EXISTS idx_pin_comment_reports ON pin_comment_reports(comment_id);
