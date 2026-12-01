-- 핀맵 마이그레이션 002: 광고 제거 1회 결제 + 익명 아웃바운드 카운터 (issue #13)
--
-- 이미 001로 만든 데이터베이스에 적용한다. 새로 만드는 DB는 001만 적용해도 같은 상태가 된다
-- (001_init_postgres.sql에 두 변경이 반영되어 있다).
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/002_outbound_and_ad_free.sql
--
-- 원칙
-- - `users.ad_free`는 광고 제거 1회 결제를 확인한 계정만 true다(기본 false).
-- - `outbound_clicks`는 길찾기·제휴 링크 클릭의 장소·유형별 누적 수만 둔다.
--   사용자·기기 식별자는 저장하지 않는다(개인정보 없음).

ALTER TABLE users ADD COLUMN IF NOT EXISTS ad_free BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS outbound_clicks (
    place_id   TEXT NOT NULL,
    event_type TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (place_id, event_type)
);
CREATE INDEX IF NOT EXISTS idx_outbound_type ON outbound_clicks(event_type, updated_at DESC);
