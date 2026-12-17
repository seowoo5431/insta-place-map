# 오류 감지(Sentry) · 행동 분석(PostHog) · 인앱 의견 보내기

2026-12-17 준비. **키만 넣으면 켜지고, 넣지 않으면 아무 것도 하지 않는다**(no-op).
이 문서는 "무엇을 어디에 넣으면 되는지"만 짧게 적는다.

## 1. 앱 오류·크래시 → Sentry

- 코드: `mobile/src/services/errorMonitoring.ts`
  - `EXPO_PUBLIC_SENTRY_DSN` 이 있을 때만 켜진다. Sentry **Envelope HTTP API** 로 `fetch` 한 번.
  - 보내는 자리: `AppErrorBoundary`(화면 그리기 오류), `services/globalErrorHandler`(전역 예외).
    기존 기기 기록(AsyncStorage, 흰 오류 화면)은 그대로 남는다 — Sentry 는 **한 겹 더**다.
  - 한 실행에 20건까지만 보낸다(오류 폭주로 요금·네트워크를 쓰지 않게). 실패는 조용히 버린다.
- 넣는 곳: 빌드 환경변수(로컬 `.env`, EAS 프로필 `env`, GitHub Actions 빌드 env).
  **2026-12-17 지금은 `mobile/eas.json` 의 세 프로필(production·preview·development) `env` 에
  값이 들어 있어 TestFlight·EAS 빌드에 따로 넣을 것이 없다.** 로컬 실행만 `.env.local` 에 적는다.
  (`EXPO_PUBLIC_API_BASE_URL` 처럼 공개 값이라 저장소에 두고 함께 관리한다.)

```
EXPO_PUBLIC_SENTRY_DSN=https://<public-key>@o<org>.ingest.sentry.io/<project-id>
```

- 실어 보내는 것: 오류 메시지·JS 스택·앱 버전·빌드 번호·플랫폼·(렌더 오류면) 컴포넌트 스택.
  **사용자가 쓴 글(메모·검색어·링크)·계정 id·이메일은 싣지 않는다.**
- 네이티브 크래시(Swift/Objective-C)까지 잡으려면 `@sentry/react-native` SDK 와 네이티브 빌드가
  필요하다. 지금은 "JS 오류를 서버로 모으는" 단계이고, SDK 로 바꿔도 이 파일의 호출부
  (`reportError`)는 그대로 두면 된다.

## 2. 유저 행동 분석 → PostHog

- 코드: `mobile/src/services/analytics.ts`
  - `EXPO_PUBLIC_POSTHOG_KEY` 가 있을 때만 켜진다. `POST {host}/capture/` 로 `fetch` 한 번.
  - `EXPO_PUBLIC_POSTHOG_HOST` 기본값은 `https://us.i.posthog.com`(EU 리전이면 바꾼다).
  - 두 값 모두 `mobile/eas.json` 프로필 `env` 에 들어 있다(Sentry 와 같다).

```
EXPO_PUBLIC_POSTHOG_KEY=phc_...
EXPO_PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

- 보내는 이벤트(퍼널):

| 이벤트 | 언제 |
| --- | --- |
| `onboarding_completed` / `onboarding_skipped` | 처음 한 번 뜬 '사용 방법' 안내를 끝까지 보고 담기로 이어감 / 닫음 |
| `login_guest` · `login_apple` · `login_kakao` · `login_naver` · `login_google` | 로그인 성공 |
| `extract_started` / `extract_succeeded` / `extract_failed` | 링크 분석 시작·성공·실패(`mode`: `link`·`multi`·`analysis`) |
| `place_saved` | 장소 저장(`source`: `direct`·`analysis`) |
| `folder_added` | 폴더에 담기 |
| `route_created` | 동선 생성 |
| `together_shared` | '같이 가자' 공유 링크로 공유 창 열기 |

- 실어 보내는 것: 이벤트 이름 + **짧은 값**(문자 120자 이하·숫자·참/거짓, 최대 12개) + 계정 id(또는
  설치 때 만든 임의 id). 가게 이름·주소·좌표·링크·검색어·메모는 싣지 않는다
  (`sanitizeProperties` 가 긴 글을 버린다).
- 폴링으로 같은 작업 응답이 여러 번 와도 성공·실패는 작업 id 마다 한 번만 센다(`trackOnce`).

## 3. 인앱 '의견 보내기'

- 앱: `내 정보 → 앱·이용 설정 → 의견 보내기` (버그 제보 / 기능 제안 / 기타 + 한 줄 입력).
  코드 `mobile/src/screens/AccountScreen.tsx`, 규칙 `mobile/src/utils/feedbackSheet.ts`.
- 서버: `POST /api/feedback` → `feedback` 표에 저장(`app/db.py` `create_feedback`).
  - 로그인 전에도 보낼 수 있고, 같은 네트워크에서 분당 10건까지.
  - 계정을 지우면 `user_id` 만 NULL 로 끊는다(글은 남는다).
  - 볼 때: `psql "$DATABASE_URL" -c "SELECT created_at, category, message, platform, app_version FROM feedback ORDER BY created_at DESC LIMIT 20"`

## 4. 확인 방법(키 없이)

```bash
cd mobile
node node_modules/tsx/dist/cli.mjs --test src/services/analytics.test.ts src/services/errorMonitoring.test.ts
```

키 없이 빌드하면 두 모듈은 네트워크를 전혀 쓰지 않는다(테스트가 `fetch` 호출 0건을 확인한다).
