# 마이그레이션

SQLite → PostgreSQL로 옮길 때 쓰는 파일 모음이다.

## 1. 스키마 적용

```bash
export DATABASE_URL='postgresql://user:password@host:5432/pinmap'
psql "$DATABASE_URL" -f docs/migrations/001_init_postgres.sql
```

`app/db.py`는 `DATABASE_URL`이 있으면 시작할 때 같은 DDL을 `CREATE TABLE IF NOT EXISTS`로
한 번 더 확인한다(운영에서 스키마를 손으로 만들지 않아도 되게). 이 파일과 `app/db.py`의
`POSTGRES_SCHEMA`는 같은 내용이며, `tests/test_db.py`가 둘이 어긋나지 않는지 검사한다.

이미 운영 중인 DB에는 필요한 것만 따로 적용한다.

```bash
psql "$DATABASE_URL" -f docs/migrations/002_outbound_and_ad_free.sql   # 광고 제거·클릭 카운터
psql "$DATABASE_URL" -f docs/migrations/003_pindmap_parity.sql         # 사진·핀 좋아요/코멘트·6종 카테고리
psql "$DATABASE_URL" -f docs/migrations/004_tags_and_capture.sql       # AI 핵심 요약 + 자유 태그 값 규칙
psql "$DATABASE_URL" -f docs/migrations/005_parties_referrals.sql      # 파티(모임)·투표 + 추천코드
psql "$DATABASE_URL" -f docs/migrations/006_party_theme.sql            # 파티 테마 + 여행 기간(끝나는 날)
psql "$DATABASE_URL" -f docs/migrations/007_visits_folders.sql         # 방문 도장 + 사용자 지도 폴더
psql "$DATABASE_URL" -f docs/migrations/011_ssokpin_ux.sql             # 방문 사진 · 폴더 색/공동 편집 · 공유 시트 폴더
psql "$DATABASE_URL" -f docs/migrations/012_apple_revoke_and_reports.sql # Apple 토큰 회수 · 코멘트 신고/자동 숨김
psql "$DATABASE_URL" -f docs/migrations/013_ai_daily_quota.sql         # AI 일일 무료 한도 · 보상형 광고 횟수
psql "$DATABASE_URL" -f docs/migrations/016_venue_photo_place_id.sql   # 구글 매장 사진 지점 id · 확인 시각
psql "$DATABASE_URL" -f docs/migrations/017_venue_cache.sql            # 네이버 플레이스 사진·메뉴·영업시간 캐시
psql "$DATABASE_URL" -f docs/migrations/018_feedback.sql               # 앱 '의견 보내기' 한 줄 피드백
psql "$DATABASE_URL" -f docs/migrations/020_ai_usage_metrics.sql    # 계정별 일일 AI 호출·추정 원가
psql "$DATABASE_URL" -f docs/migrations/021_ios_share_auto_save.sql   # iOS 공유 즉시 자동 저장 · 중복 알림 표시
psql "$DATABASE_URL" -f docs/migrations/022_analysis_job_leases.sql   # 분석 작업 worker_id·lease_expires_at
psql "$DATABASE_URL" -f docs/migrations/023_route_directions_daily_quota.sql # 동선 길찾기 수단별 일일 호출 예산(날짜·수단별 DB 원자 차감)
```

## 2. 데이터 승계

```bash
# 1) 먼저 세어 보기
python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me --dry-run
# 2) 실제 복사 (같은 id는 건너뛰므로 여러 번 돌려도 안전)
python scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me
```

- `--owner`는 기존 로컬 장소(소유자 없음)를 물려받을 사용자 id다. 없으면 `local` 프로바이더로 만든다.
- 복사가 끝난 뒤 `GET /api/rankings`, `GET /api/auth/me`로 행 수를 확인한다.
- psycopg가 필요하다: `pip install -r requirements-postgres.txt`

## 3. 되돌리기

복사 전 SQLite 파일을 그대로 보관하면 `INSTA_PLACE_DB`만 원래 파일로 돌려 되돌릴 수 있다.
Postgres 쪽 데이터를 지우려면 `DROP TABLE places, users, geocode_cache;` 후 1번을 다시 적용한다.
