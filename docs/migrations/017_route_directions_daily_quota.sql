-- 017: 동선 길찾기 수단별 일일 호출 예산 (날짜·수단별 DB 원자 차감)
--
-- 이미 운영 중인 PostgreSQL에 적용한다. (아직 운영 DB에는 적용하지 않는다.)
--   psql "$DATABASE_URL" -f docs/migrations/017_route_directions_daily_quota.sql
--
-- - `day`는 한국 시간(Asia/Seoul) 날짜(`YYYY-MM-DD`), `mode`는 `walk` | `transit` | `car`다.
-- - `used`는 캐시에 없는 구간의 실제 카카오 호출 시도(재시도 포함) 횟수다.
-- - 서버가 재시작되거나 프로세스가 여러 개여도 합산이 유지되고, 동시 요청에서도
--   `UPDATE ... WHERE used + ? <= ?` 한 문장으로 한도를 넘지 않는다.
CREATE TABLE IF NOT EXISTS route_directions_daily_quota (
    day        TEXT NOT NULL,
    mode       TEXT NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (day, mode)
);
