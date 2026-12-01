-- 땅콩 마이그레이션 006: 파티 테마 + 여행 기간(끝나는 날)
--
-- 이미 001·005로 만든 데이터베이스에 적용한다. 새로 만드는 DB는 001만 적용해도 같은 상태가 된다
-- (001_init_postgres.sql에 이 변경이 반영되어 있다). 앱은 시작할 때 `CREATE TABLE IF NOT EXISTS`와
-- `ALTER TABLE … ADD COLUMN`으로 같은 일을 스스로 한 번 더 확인하므로, Render 재배포만으로도 적용된다.
--
-- 적용:
--   psql "$DATABASE_URL" -f docs/migrations/006_party_theme.sql
--
-- 원칙
-- - `theme`: 파티 성격 6종(데이트·친구·가족·회사·여행·기타). 테마 칩 한 번이면 파티가 만들어지고
--   이름은 `데이트 파티`처럼 자동으로 채운다. 기존 파티는 NULL(테마 없음)로 남는다.
-- - `end_date`: 여행처럼 여러 날 이어지는 파티의 끝나는 날. `meet_date`(시작일)가 없으면 쓸 수 없고,
--   끝나는 날은 시작일과 같거나 그 뒤여야 한다(서버가 검증). 하루짜리는 end_date = meet_date.
-- - `meet_date`·`end_date`는 `YYYY-MM-DD` 문자열이다(앱 달력이 이 형식으로 보낸다).
-- - 되돌리기:
--     ALTER TABLE parties DROP COLUMN IF EXISTS theme, DROP COLUMN IF EXISTS end_date;

ALTER TABLE parties ADD COLUMN IF NOT EXISTS theme TEXT;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS end_date TEXT;
