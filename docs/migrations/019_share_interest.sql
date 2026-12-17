-- 019: 공유·초대 웹 관심 클릭 카운터 (D-1, 2026-12-18)
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `CREATE TABLE IF NOT EXISTS`로도 만들어진다).
--   psql "$DATABASE_URL" -f docs/migrations/019_share_interest.sql
--
-- - 공유·초대 웹(`/m`·`/p`·`/f`·`/party`)의 '출시 알림 신청'·설치 클릭을 **횟수로만** 센다.
-- - 누가 눌렀는지·어떤 기기인지·이메일은 저장하지 않는다(방문자 키·IP 컬럼 없음).
-- - `ref`는 공유물을 가리키는 짧은 문자열(`m-<slug>`, `p-<slug>` …)이다.
CREATE TABLE IF NOT EXISTS share_interest_events (
    kind       TEXT NOT NULL,
    target     TEXT NOT NULL DEFAULT '',
    ref        TEXT NOT NULL DEFAULT '',
    channel    TEXT NOT NULL DEFAULT 'web',
    day        TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (kind, target, ref, channel, day)
);
CREATE INDEX IF NOT EXISTS idx_share_interest_day ON share_interest_events(day, kind);
