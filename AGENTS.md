# 비트(Beet) — Codex 작업 규칙

인스타·유튜브·블로그 링크를 장소로 저장하는 1인용 앱. 웹(FastAPI 정적 UI) → iOS(Expo) 순서로 확장 중.

## 구조
- 백엔드: `app/main.py`(라우트) · `app/db.py`(SQLite, 운영은 `DATABASE_URL`=PostgreSQL) · `app/auth.py`(토큰·Apple/Google 검증) · `app/services/`(extractor·geocode·recommender·billing·affiliate)
- 웹 UI: 빌드 없는 정적 파일 `app/static/{index.html,app.css,app.js}` (Leaflet + OSM)
- 모바일: Expo SDK 58 / React Native 0.88 / TypeScript, 코드 `mobile/src/`
- 계약·스펙: `docs/api.md`, `docs/product-spec.md`, `docs/release-checklist.md`

## 고정 명령 (이것만 쓴다)
- 백엔드 테스트: `GEOCODE_PROVIDER=offline python3 -m pytest -q` — 통과 기준은 전부 통과(실패 0).
- 린트: `python3 -m ruff check app tests`
- 모바일 검사: `cd mobile && npm run check` (tsc --noEmit + tsx 테스트)
- 개발 서버: `python3 -m uvicorn app.main:app --reload --port 8000`

이 컨테이너에는 `make`가 없으므로 `make test`를 쓰지 않는다. `node`/`npm`은 PATH에 없고 `/workspace/.toolchain/node-v20.18.1-linux-x64/bin`에 있으므로 모바일 명령 전에 그 디렉터리를 PATH에 넣는다.

## 지켜야 할 것
- 테스트는 네트워크 없이 돈다: `GEOCODE_PROVIDER=offline` 유지, httpx 호출은 monkeypatch로 대체.
- 외부 HTTP 호출은 `app/http_retry.get_with_retry`를 쓴다. 재시도는 전송 오류·5xx만(최대 3회, 대기 1초 안팎)이고 4xx는 절대 다시 보내지 않는다. 5xx가 끝까지 이어지면 마지막 응답을 돌려줘 기존 폴백(`warnings`/503)이 그대로 동작해야 한다.
- API 응답 형태를 바꾸면 `docs/api.md`와 `tests/test_api.py`를 같은 커밋에서 고친다.
- DB 스키마 변경은 `app/db.py` 마이그레이션 + `docs/migrations/` SQL + `scripts/copy_sqlite_to_postgres.py`를 함께 본다.
- 모바일 토큰 저장은 `mobile/src/services/authStorage.ts`의 `expo-secure-store` 경로만 쓴다.
- 웹 UI는 빌드 도구를 추가하지 않는다(정적 파일 유지).
- 주석·문서·응답은 한국어, 기존 문체(짧은 문장, 근거 숫자 포함)를 따른다.

## 모바일 변경 미리보기
- 모바일 UI와 사용 흐름은 Android와 iOS에 같은 화면 코드를 적용한다. 네이티브 구현이 다른 기능도 두 플랫폼에서 같은 사용자 목표를 달성하도록 확인한다.
- 모바일 화면이나 사용 흐름을 수정한 뒤 Android 에뮬레이터에서 현재 개발 빌드를 열고, 바뀐 화면이나 동작을 확인한다.
- 사용자가 PC에서 바로 볼 수 있게 확인한 화면을 띄워 둔다. 바로 확인하기 어려운 경우 확인 가능한 지점까지 진행하고 막힌 이유를 알린다.
- iPhone에서도 확인해 달라는 요청이 있으면 같은 변경을 담은 TestFlight 내부 빌드까지 준비하고, 설치 가능 상태와 실제 기기 검증 여부를 알려준다.
