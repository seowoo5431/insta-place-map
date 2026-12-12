-- 017: 네이버 플레이스 사진·메뉴·영업시간 캐시
--
-- 이미 운영 중인 PostgreSQL에 적용한다(앱이 뜰 때 `CREATE TABLE IF NOT EXISTS`로도 만들어진다).
--   psql "$DATABASE_URL" -f docs/migrations/016_venue_cache.sql
--
-- 상세 화면이 네이버 플레이스에서 받은 가게 자료를 담아 둔다. 네이버는 가게 한 곳의
-- 사진·메뉴(가격·설명)·영업시간(브레이크타임·정기휴무)을 한 응답에 주지만, 요청을 반복하면
-- 429로 막히므로 **가게를 처음 열 때 한 번만** 받고 여기에 오래 담는다.
--   - `key`: `{정규화 장소 키}:{구역}` — 구역은 photos·menus·hours (예: naver:16054749:photos)
--   - `payload`: 앱에 보낼 정규화 JSON(사진 6장·메뉴·영업시간). TTL은 코드가 판단한다.
--     사진·메뉴 14일, 영업시간 1일.
--   - `failed_at`·`fail_reason`: 제공처가 답하지 못한 시각과 이유. 6시간 동안 같은 가게를
--     다시 부르지 않는다. 이미 담아 둔 자료(payload)는 지우지 않는다.
CREATE TABLE IF NOT EXISTS venue_cache (
    key         TEXT PRIMARY KEY,
    source      TEXT NOT NULL,
    place_id    TEXT,
    payload     TEXT NOT NULL,
    fetched_at  TEXT NOT NULL,
    failed_at   TEXT,
    fail_reason TEXT
);
