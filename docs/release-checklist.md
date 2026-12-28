# 핀맵 출시 체크리스트 (TestFlight · App Store · Google Play)

이 문서는 **실제 출시할 때 위에서부터 따라 하는 순서**다. 코드는 이 저장소에 있고, 아래 단계는
서우 님의 Apple·Google·Render·Supabase 계정에서 직접 진행한다. 명령은 저장소 루트(`projects/insta-place-map/`) 기준이다.

- 관련 이슈: #4 `[Release] TestFlight 베타 테스트 및 App Store 심사 준비`
- 관련 문서: [`docs/ios-app-store-roadmap.md`](ios-app-store-roadmap.md)(4주 로드맵·심사 체크리스트), [`docs/api.md`](api.md), [`docs/monetization.md`](monetization.md)
- 배포 설정 파일: [`Dockerfile`](../Dockerfile), [`render.yaml`](../render.yaml), [`.dockerignore`](../.dockerignore), [`mobile/eas.json`](../mobile/eas.json)(빌드·submit·OTA 채널)

---

## 0. 준비물

| 항목 | 필요한 이유 | 메모 |
|---|---|---|
| Apple Developer Program | TestFlight·App Store 제출 | 연 $99 (지역 통화 결제, 최신 금액은 [가입 페이지](https://developer.apple.com/programs/) 확인) |
| Google Play Console 개발자 계정 | Android 배포 | 등록비는 [Play Console](https://play.google.com/console) 가입 화면의 최신 금액 확인 |
| Expo(EAS) 계정 | 빌드·제출 | `eas-cli` 설치, 무료 플랜은 빌드 대기열이 길 수 있음 |
| Render 계정 | 백엔드 HTTPS 호스팅 | 무료 웹 서비스로 시작 |
| Supabase 계정 | PostgreSQL | 무료 플랜. **7일 저활동이면 프로젝트가 일시정지**된다(대시보드에서 재개 가능) |
| 도메인(선택) | 스토어에 넣는 URL을 고정 | Render 기본 도메인 `https://<서비스>.onrender.com` 도 HTTPS라 그대로 써도 된다 |

> 스토어에 넣을 개인정보 처리방침·지원 URL은 **백엔드 도메인의 `/privacy`·`/support`** 다.
> 도메인을 나중에 바꾸면 스토어 정보도 함께 바꿔야 하므로, 커스텀 도메인을 쓸 계획이면 배포 전에 정한다.

### 모바일 네이버 지도

- 네이버 클라우드 Maps에서 Mobile Dynamic Map을 활성화한다. 검증 Android는 `com.seowoo.pinmap.review`, 일반 Android는 `com.seowoo.pinmap`을 등록한다. iOS는 앱 번들 ID를 등록한다.
- 지도 Client ID는 로컬 `mobile/.env.local`의 `EXPO_PUBLIC_NAVER_MAP_CLIENT_ID`에 넣는다. 네이버 로그인 Client ID와 별개다.
- 네이티브 SDK와 ID를 포함한 새 개발 빌드를 만든다. 기존 검증 앱에 설치할 때는 동일 패키지와 동일 서명을 확인한 뒤 앱 데이터 유지 방식으로 업데이트한다.
- 지도 홈의 도로·지명과 기존 저장 핀을 확인한다. 동선 화면의 번호 핀·연결선, 위치 수정 화면의 지도 탭으로 핀 이동도 확인한다.

---

## 1. 백엔드 배포 (Supabase + Render)

### 1-1. Supabase 프로젝트 만들기

1. Supabase → **New project** → 이름 `pinmap`, 리전 **Oceania (Sydney)**(호주 시드니, `ap-southeast-2`) → DB 비밀번호 저장.
2. **Connect** → **Session pooler**(포트 `5432`)의 연결 문자열을 복사한다.
   - 형식: `postgresql://postgres.<project-ref>:<비밀번호>@aws-<n>-<region>.pooler.supabase.com:5432/postgres`
   - **왜 Session pooler인가**: Render 무료 인스턴스는 IPv4만 되는데 Supabase 직접 연결은 IPv6다.
     Session pooler는 IPv4로 붙고 준비된 구문(prepared statement)도 지원해 `psycopg`와 그대로 맞는다.
   - **Transaction pooler(6543)는 쓰지 않는다.** 준비된 구문을 지원하지 않아
     `prepared statement "…" already exists` 오류가 날 수 있다(쓰려면 `prepare_threshold=None` 설정 필요).
3. 비밀번호에 `@ : / ? # &` 같은 문자가 있으면 URL 인코딩해서 넣는다.

스키마는 따로 만들지 않아도 된다. 서버가 시작할 때 `CREATE TABLE IF NOT EXISTS`로 필요한 테이블을 만든다
([`app/db.py`](../app/db.py) `POSTGRES_SCHEMA`). 손으로 적용하려면:

```bash
export DATABASE_URL='postgresql://postgres.<ref>:<pw>@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres'
psql "$DATABASE_URL" -f docs/migrations/001_init_postgres.sql
psql "$DATABASE_URL" -f docs/migrations/002_outbound_and_ad_free.sql
```

### 1-2. Render Blueprint 배포

1. Render → **New → Blueprint** → GitHub 저장소 `seowoo5431/insta-place-map` 선택.
2. `render.yaml`이 자동으로 잡힌다. 서비스 이름 `pinmap-api`, 플랜 Free, 리전 Singapore, 도커 빌드.
3. `sync: false` 로 표시된 값만 입력한다.
   - `DATABASE_URL` → 1-1에서 복사한 Session pooler 문자열
   - `KAKAO_REST_API_KEY` / `NAVER_CLIENT_ID` / `NAVER_CLIENT_SECRET` → 있으면 입력(없으면 Nominatim으로 폴백)
   - `PINMAP_GOOGLE_CLIENT_ID` → Google 로그인을 붙일 때 입력
4. **Apply** → 첫 빌드가 끝나면 상태가 **Live** 가 된다.
   - 인증 키(`PINMAP_AUTH_SECRET`)는 Render가 자동 생성한다. 직접 정하지 않는다.
   - 테스트 결제는 꺼져 있다(`PINMAP_BILLING_TEST_MODE=false`).

### 1-3. 배포 확인 (여기까지 오면 절반)

```bash
export API=https://pinmap-api.onrender.com   # 실제 서비스 도메인으로 바꾼다

curl -s "$API/api/health"                     # {"status":"ok", ..., "db":"postgres:<host>/postgres"}
curl -s -o /dev/null -w '%{http_code}\n' "$API/privacy"   # 200
curl -s -o /dev/null -w '%{http_code}\n' "$API/terms"     # 200
curl -s -o /dev/null -w '%{http_code}\n' "$API/support"    # 200
curl -s "$API/privacy" | grep -o 'mailto:[^"]*' | head -1  # 문의처 메일 확인
```

- `/api/health`의 `db` 값이 `postgres:…` 면 Supabase에 붙은 것이다. `pinmap.db`(SQLite)라면 `DATABASE_URL`이 비어 있다.
- **재배포 후 데이터 유지 확인**: 앱에서 장소 하나를 저장 → Render에서 **Manual Deploy** → 다시 조회해 남아 있는지 본다.
  (무료 웹 서비스는 파일 시스템이 휘발성이라 SQLite였다면 이 단계에서 사라진다. Postgres여야 통과한다.)
- 무료 플랜은 15분 무요청이면 잠들고, 다음 요청에 깨어나는 데 **약 1분** 걸린다. 심사 전에 한 번 호출해 깨워 둔다.
- Render 무료 인스턴스는 공식 문서상 **프로덕션 용도가 아니다**(언제든 재시작될 수 있고, 월 750 인스턴스 시간 제한).
  심사 기간에 안정성이 필요하면 Starter 플랜으로 올리는 것을 권한다.

### 1-4. (선택) 데이터 이전·백업

로컬에서 쓰던 SQLite 데이터를 옮기려면:

```bash
python3 -m pip install -r requirements-postgres.txt
python3 scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me --dry-run
python3 scripts/copy_sqlite_to_postgres.py --sqlite app/data/places.db --owner us_me
```

백업은 Supabase 대시보드의 백업 또는 `pg_dump`로 받아 둔다(무료 플랜은 자동 백업이 제한적이다).

---

## 2. 심사용 웹페이지 확인

서버가 직접 그리는 세 페이지가 스토어 심사 자료가 된다. **한국어로 열리고, 로그인 없이 접근되고, HTTPS** 여야 한다.

| 스토어에 넣는 항목 | 값 |
|---|---|
| App Store Connect → 앱 정보 → **개인정보 처리방침 URL** | `https://<도메인>/privacy` |
| App Store Connect → 앱 정보 → **지원 URL(Support URL)** | `https://<도메인>/support` |
| Google Play → 스토어 등록정보 → **개인정보 처리방침** | `https://<도메인>/privacy` |
| 앱 안 링크(근처 알림 설정 하단, 광고 제거 구매 시트) | 같은 주소를 앱이 연다(`mobile/src/components/LegalLinks.tsx`) |

페이지에 담긴 내용(코드와 같은 사실만 적었다):

- **개인정보 처리방침**: Apple/Google 로그인 식별자·이메일, 저장한 장소·메모, 공유 링크, 익명 클릭 수, 서버 로그 /
  위치는 근처 알림·주변 조회 계산에만 쓰고 **서버에 저장하지 않음**. 다만 장소 검색에서 기준 좌표(내 위치·지도 중심)를
  **카카오 로컬 API로 함께 전달**(저장 안 함, '가까운 순'은 현재 위치·그 밖은 지도 중심) / 외부로 나가는 요청 표(링크 메타 조회, 카카오·네이버,
  Nominatim, 길찾기, AdMob, 스토어 결제) / 보관 기간 / **계정·데이터 즉시 삭제: `DELETE /api/auth/me` + 이메일 요청** / 문의처.
- **이용약관**: 무료 기본 제공, 광고 제거 1회 결제(4,900원·인앱 결제·환불은 스토어 정책), 제휴 라벨 고지.
- **고객 지원**: 이용 방법 5단계, FAQ 9개, 계정 삭제, 문의처, 개인정보·약관 링크.

로컬에서 미리 보기:

```bash
python3 -m uvicorn app.main:app --port 8000
open http://127.0.0.1:8000/privacy   # /terms, /support 도 같은 방식
```

---

## 3. 모바일 빌드 · TestFlight

### 3-1. EAS 프로젝트 연결 (최초 1회)

```bash
cd mobile
npm install
npm install -g eas-cli
eas login
eas init          # EAS 프로젝트 연결(projectId 발급)
```

### 3-2. 운영 API 주소로 TestFlight 베타 빌드

API 주소는 `mobile/eas.json` 의 `preview`·`production` 프로필 `env.EXPO_PUBLIC_API_BASE_URL` 에 박혀 있다
(기본값 `https://pinmap-api.onrender.com`). 1장에서 만든 도메인이 다르면 **eas.json 을 고치고 다시 빌드**한다.

```bash
cd mobile
eas build --platform ios --profile production    # TestFlight용 App Store 서명 빌드
eas submit --platform ios --profile production    # App Store Connect로 제출
```

- 빌드 프로필: `development`(개발 클라이언트) / `preview`(기기 등록형 내부 배포) / `production`(TestFlight·App Store).
- API 주소는 **빌드 시점에 박히는 값**이다. 주소를 바꾸면 eas.json 을 고치고 다시 빌드해야 한다(OTA 로는 못 바꾼다).
- 첫 iOS 빌드에서 Apple 로그인·서명 인증서·프로비저닝을 만들도록 안내가 나온다. 배포용 인증서는 EAS가 관리하게 두는 편이 편하다.
- Android는 첫 빌드에서 keystore를 새로 만들지 묻는다. **만든 keystore는 반드시 백업**한다(잃으면 업데이트 불가).

### 3-2b. OTA 업데이트 (Expo Updates) — 재심사 없이 JS 만 갱신

`expo-updates` 가 붙어 있고 `app.config.ts` 의 `runtimeVersion.policy` 는 `appVersion`(현재 `0.1.0`)이다.
채널은 빌드 프로필의 `channel` 을 따르므로 **프로필과 같은 이름의 branch** 로 올린다.

```bash
cd mobile
# TestFlight 베타 테스터에게 바로 반영(앱을 다시 열면 적용)
eas update --branch preview --message "베타 1차 수정"

# 정식 배포용(production 채널 빌드를 쓰는 사용자)
eas update --branch production --message "1.0.1 문구 수정"
```

| 상황 | 대응 |
|---|---|
| JS·문구·스타일만 수정 | `eas update --branch preview` (재심사 없음) |
| 네이티브 변경(권한·SDK·새 모듈·아이콘) | eas.json/app.config.ts 의 `version` 을 올리고 새 빌드 → 새 런타임 |
| 배포한 업데이트가 문제 | `eas update:rollback` 또는 이전 커밋으로 다시 `eas update` |
| 심사 중 OTA 를 잠시 끄기 | `PINMAP_UPDATES_DISABLED=true` 로 빌드 |

- OTA 는 **같은 `runtimeVersion`(앱 `version`) 을 가진 빌드에만** 내려간다. 버전을 올리면 예전 빌드는 업데이트를 받지 않는다.
- `eas init` 으로 받은 프로젝트 ID 를 `mobile/app.config.ts` 의 `extra.eas.projectId`(또는 `EAS_PROJECT_ID` 환경변수)에 넣으면 `updates.url`(`https://u.expo.dev/<projectId>`) 이 그 값으로 자동 생성된다. 그 전에는 OTA 가 동작하지 않는다.

### 3-2c. GitHub Actions 로 굽기 (Expo 클라우드 빌드 횟수 없이)

`.github/workflows/ios-testflight.yml` 은 **GitHub 의 macOS 러너 안에서 `eas build --local` 로 .ipa 를 직접 굽고,**
원하면 그 .ipa 를 TestFlight 로 올린다. Expo 클라우드 빌드 횟수를 쓰지 않고, GitHub Actions 의 무료 사용량만 쓴다.

**수동 실행 전용**이다. `push`·`pull_request` 로는 절대 돌지 않고, GitHub 저장소 → **Actions** → **iOS TestFlight (manual)** →
**Run workflow** 로만 시작한다. `submit_to_testflight` 체크를 끄면 빌드만 하고 .ipa 를 artifact(7일 보관)로 남긴다.

> **워크플로 파일은 main 에 이미 추가되어 있다.**(2026-12-06, 커밋 `06f190e` — GitHub 웹 업로드) 이 저장소의 `git push` 는
> GitHub App(Pickle) 권한에 `workflows` 스코프가 없어 `.github/workflows/*.yml` 이 포함되면 거절되므로, 파일을 고칠 때는
> 원본 [`docs/ios-testflight-workflow.yml`](ios-testflight-workflow.yml) 를 고쳐 쓰고 GitHub 웹에서 다시 올린다.
> (처음 올릴 때와 같은 방식: 원본의 **Raw** 전체 복사 → <https://github.com/seowoo5431/insta-place-map/upload/main/.github/workflows> 에서 업로드 → Commit)

준비물(저장소 → Settings → Secrets and variables → Actions):

| 종류 | 이름 | 필수 | 값 |
|---|---|---|---|
| Secret | `EXPO_TOKEN` | **필수** | <https://expo.dev/settings/access-tokens> 에서 발급(@seowoo5431 계정) |
| Secret | `ASC_API_KEY_P8` / `ASC_KEY_ID` / `ASC_ISSUER_ID` | 선택·권장 | App Store Connect API 키(.p8 내용·Key ID·Issuer ID). 있으면 EAS 가 CI 안에서 인증서·프로파일을 만들고 `eas submit` 도 이 키로 로그인한다 |
| Variable | `EXPO_PUBLIC_KAKAO_CLIENT_ID` / `EXPO_PUBLIC_NAVER_CLIENT_ID` / `EXPO_PUBLIC_GOOGLE_CLIENT_ID` / `EXPO_PUBLIC_NAVER_MAP_CLIENT_ID` | 선택 | 비밀이 아닌 공개 식별값. 없으면 그 로그인 버튼과 네이버 지도만 꺼진 채로 빌드된다 |

- **처음 한 번은 EAS 에 iOS 서명 인증서·프로비저닝 프로파일이 있어야 한다.**(`eas build --local --non-interactive` 는 Apple 로그인을 물어볼 수 없다.)
  PC 에서 `cd mobile && eas credentials` → **iOS** → `production` → 빌드 자격 증명 설정(Apple 로그인·2단계 인증 1회), 또는 위 `ASC_*` 시크릿 3종을 넣으면 자동 생성된다.
  같은 메뉴의 **App Store Connect → Manage your API Key → Set up your project to use an API Key for Expo Submit** 까지 해 두면 `eas submit` 이 CI 에서 로그인 없이 올린다.
  Share Extension 타깃·App Group 도 이때 함께 서명된다.
- 2026-12-06 확인 기준, 이 EAS 프로젝트(`@seowoo5431s-team/pinmap`)에는 iOS 번들 ID·인증서·프로파일·App Store Connect API 키가 하나도 없고 빌드 기록도 0건이다. 위 준비를 하기 전에는 첫 실행이 빌드 단계에서 멈춘다(제출은 더 확실히 멈춘다).
- 비용: macOS 러너는 분당 $0.062 라 25~40분 빌드 1회 ≈ **$1.6~2.5**. GitHub Free 의 월 포함 사용량 $12 기준 **월 5~7회** 수준이다.(
  넘으면 추가 과금되므로, 반복 수정은 OTA(`eas update`)로 하고 TestFlight 빌드는 확인용으로만 돌린다.)
- `workflow_dispatch` 워크플로는 **기본 브랜치(`main`)에 파일이 있어야** Actions 화면 목록에 뜬다. 기능 브랜치에서만 시험하려면 `main` 에 머지한 뒤 브랜치를 골라 실행한다.
- 첫 실행은 캐시가 비어 있어 45분(`timeout-minutes`)에 가까워질 수 있다. 넘기면 그 값만 60으로 올린다.

### 3-3. App Store Connect에 올리기

1. App Store Connect → **My Apps → +** → 새 앱. 번들 ID `com.seowoo.pinmap`, 이름 `핀맵`, 기본 언어 한국어.
2. `eas.json` 의 `submit.production.ios` 자리 표시자를 App Store Connect 값으로 바꾼다.
   | 키 | 값 위치 |
   |---|---|
   | `appleId` | Apple Developer 계정 이메일 |
   | `ascAppId` | App Store Connect → 앱 → **앱 정보** → **Apple ID**(9~10자리 숫자) |
   | `appleTeamId` | Apple Developer → **Membership details** → **Team ID** |
3. `eas submit --profile production --platform ios` (또는 베타는 `--profile preview`, 빌드 화면의 **Submit to App Store**).
4. TestFlight → **Internal Testing** 그룹에 내 Apple ID 추가 → 빌드가 "Ready to Submit"이 되면 테스터에게 배포된다.

### 3-4. 실기기 검증 (TestFlight 빌드에서)

- 네이버 지도 콘솔의 Mobile Dynamic Map에 `com.seowoo.pinmap` iOS 번들 ID를 등록한다. EAS의 지도용 ID와 로그인용 OAuth ID는 별개다.
- 로그아웃 상태에서 Apple·카카오·네이버·Google을 각각 확인한다. 카카오는 별도 공개 ID를 연결하고, 각 제공자 콘솔에서 운영 HTTPS 콜백을 확인한다.
- iOS 공유 확장으로 링크 접수와 결과 확인을 검증한다. iOS 백그라운드 원격 완료 푸시는 APNs 자격 증명, 기기 토큰 등록, 서버 발송을 연결한 뒤 별도로 확인한다.

| # | 확인할 것 | 통과 기준 |
|---|---|---|
| 1 | 인스타그램 → 공유 → 땅콩 | 접수 안내 뒤 인스타그램 화면에 머문다. 땅콩이 백그라운드에 있거나 종료된 상태에서 각각 확인한다 |
| 2 | 분석 완료 → 결과 알림 | 확인된 장소만 자동 저장한다. 장소를 찾지 못하면 실패 알림을 한 번 보여 준다. 알림을 누르면 해당 분석 결과로 이동한다 |
| 3 | 지도·목록·검색·필터 | 저장한 곳이 보이고, 이름·동네·메모로 찾힌다 |
| 4 | 기분 추천 | 태그·평점에 맞는 순서로 나오고 이유가 보인다 |
| 5 | 내 지도 공유 → 다른 기기에서 열기 | 미리보기 카드가 뜨고 "통째로 담기"가 동작한다 |
| 6 | 근처 알림 | 권한 허용 후 반경 안에서 알림이 오고, 누르면 그 장소가 열린다 |
| 7 | 네트워크 끊김 | 오류 문구가 뜨고 입력값이 남는다(무한 로딩 없음) |
| 8 | 재배포 후 | Render 재배포 뒤에도 저장한 곳이 그대로다 |

---

## 4. App Store 제출

### 4-1. 앱 정보

- 이름 `핀맵`, 부제 "링크로 찾은 곳을 내 지도에", 카테고리 **여행** 또는 **라이프스타일**(심사 시 선택).
- 개인정보 처리방침 URL `/privacy`, 지원 URL `/support`.
- 연령 등급: 아동 대상 아님(만 14세 이상). `docs/monetization.md` 4장 기준.

### 4-2. App Privacy(개인정보 라벨)

실제 데이터 흐름과 대조한다. 핀맵 기준으로:

| 데이터 유형 | 수집 | 사용자 연결 | 목적 |
|---|---|---|---|
| 연락처 정보 → 이메일 주소 | 예(Apple/Google 로그인 시 제공되는 경우) | 예 | 앱 기능, 계정 관리 |
| 사용자 콘텐츠 → 기타(저장한 장소·메모·공유 링크) | 예 | 예 | 앱 기능 |
| 식별자 → 사용자 ID | 예(로그인 제공자 식별자) | 예 | 앱 기능, 계정 관리 |
| 사용 데이터 → 제품 상호작용(익명 클릭 수·열람 수) | 예 | **아니오**(익명 집계) | 분석 |
| 위치 → 대략/정확한 위치 | 저장 장소 근처 알림은 기기 내 처리. 주변 행사 검색 시 반올림한 좌표를 한국관광공사 조회에 사용하며 땅콩 서버에 저장하지 않음 | 출시 전에 실제 배포 설정 기준으로 확인 | 앱 기능 |
| 결제 정보 | 아니오(스토어가 처리, 서버는 영수증만 검증) | – | – |

- `PrivacyInfo.xcprivacy`와 필수 사유 API 선언(Required Reason API)을 확인한다. `expo-*` 모듈이 요구하는 선언은
  `npx expo prebuild`로 만든 `ios/`에서 확인하고, 필요하면 `app.config.ts`의 `infoPlist`/플러그인 설정에 반영한다.
- 위치 권한 문구는 이미 한국어로 들어가 있다(`app.config.ts`의 `NSLocationWhenInUseUsageDescription` 등).

### 4-3. 스크린샷

- **1320 × 2868 px**(iPhone 6.9형, 세로) PNG/JPEG, 알파 채널 없이.
- 최소 3장: ① 공유 초안 화면 ② 지도·목록 ③ 기분 추천. 여유가 있으면 근처 알림·공유 링크 화면도.
- App Store Connect는 6.9형 이미지를 작은 기종으로 자동 축소한다. 지금 Apple은 **Dynamic Island 기종 최소 1장**을 요구하니
  6.9형 세트를 올리면 조건을 만족한다([규격](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)).

### 4-4. 심사 메모(App Review Information)

아래를 그대로 붙여넣고 실제 값만 바꾼다.

```
핀맵은 인스타그램·유튜브·블로그·지도에서 본 장소를 저장해 지도에 모으는 앱입니다.

1) 핵심 흐름: 인스타그램 게시물 → 공유 → 핀맵 → 초안 확인 → 저장 → 지도/목록에서 확인 → 기분 추천.
2) 인스타그램은 비로그인 요청에 로그인 벽을 내려보내는 경우가 있습니다. 이때 앱은 "캡션 붙여넣기"를 안내하며,
   심사용 캡션 예시를 아래에 적어 둡니다(붙여넣으면 그대로 저장까지 이어집니다).
   예: "📍성수동 어니언 성수\n팡도르 7,000원 #데이트"
3) 로그인: Apple 로그인 / Google 로그인 / 게스트 체험을 제공합니다.
   심사용 계정: (데모 계정 또는 "게스트 체험으로 로그인" 안내)
4) 위치 권한은 저장 장소 근처 알림과 사용자 요청에 따른 주변 검색에 씁니다. 주변 행사 검색에는 반올림한 좌표를 쓰고 땅콩 서버에 저장하지 않습니다.
5) 개인정보 처리방침: https://<도메인>/privacy · 지원: https://<도메인>/support
6) 계정 삭제: 앱의 (경로)에서 계정과 저장한 장소를 한 번에 삭제할 수 있습니다.
```

### 4-5. 자주 걸리는 사유 대비

| 사유 | 대비 |
|---|---|
| 2.1 완성도 | 빈 상태·추출 실패·네트워크 오류 화면이 모두 문구와 함께 동작(3-4의 7번) |
| 4.2 최소 기능 | 공유 유입 → 편집 → 지도 → 추천이 실제 데이터로 이어짐 |
| 5.1.1 개인정보 | 처리방침 URL·라벨·권한 문구가 실제 수집과 일치, **앱 안에서 계정 삭제 시작 가능** |
| 5.1.1(v) 계정 삭제 | 삭제 경로를 심사 메모에 적고, 실제로 끝까지 동작 |
| 3.1.1 인앱 결제 | 광고 제거는 인앱 결제로만 판매, 외부 결제 유도 없음 |
| 2.3.1 정확한 메타데이터 | 스크린샷·설명이 실제 화면과 일치 |

---

## 5. Google Play 제출

1. Play Console → **앱 만들기**(이름 `핀맵`, 기본 언어 한국어, 앱/무료).
2. **앱 설정 → 앱 무결성 → 앱 액세스 권한**: 로그인이 필요한 경우 테스트 계정을 넣는다(없으면 "모든 기능 사용 가능").
3. **정책 → 앱 콘텐츠**: 개인정보 처리방침 URL `/privacy`, 데이터 보안 양식(수집·전송·삭제 항목),
   콘텐츠 등급 설문, 광고 포함 여부(광고 SDK를 켠 빌드에서만 예).
4. **테스트 → 내부 테스트**로 먼저 설치해 본다(테스터 추가 즉시 설치 가능).
5. **비공개 테스트(Closed testing)** 를 최소 12명 테스터로 14일 연속 유지해야 프로덕션 신청이 가능하다
   (2023-11-13 이후 만든 개인 개발자 계정 기준, [정책](https://support.google.com/googleplay/android-developer/answer/14151465)).
   → **Android 출시는 iOS보다 최소 2주 더 걸린다.** TestFlight와 함께 시작해 두는 편이 좋다.
6. 프로덕션 신청 → 심사(보통 7일 이내) → 출시.

빌드 산출물은 `eas build --profile production --platform android`로 만든 **AAB**를 올린다(Play는 APK 대신 AAB).

---

## 6. 출시 후

- 심사 기간 내내 운영 API를 살려 둔다. 무료 플랜은 잠들 수 있으니 매일 `/api/health`를 한 번 호출한다.
- 롤백: Render는 최근 두 배포로 되돌릴 수 있고, 앱은 TestFlight/Play의 이전 빌드를 다시 올린다.
- 첫 주 모니터링: Render 로그(5xx), Supabase 대시보드(연결 수·용량), 스토어 리뷰·크래시 리포트.
- 사고 시: `/privacy`·`/support`는 정적 문서라 서버가 살아 있으면 항상 열린다. API 장애 때도 심사 URL은 유지된다.
- 데이터 백업: `pg_dump`로 주 1회 받아 두거나 Supabase 백업 기능을 확인한다.

---

## 7. 지금 코드에서 막혀 있는 것 (제출 전에 반드시)

배포 설정은 끝났지만, 아래는 **앱 코드가 아직 따라오지 못한 부분**이다. 심사 제출 전에 처리해야 한다.

1. **앱에 로그인 화면이 없다.** `mobile/`은 `POST /api/auth/apple|google|guest`를 호출할 UI가 없고,
   토큰을 저장·주입하는 곳도 없다(`setAccessToken`/`tokenProvider`는 API에만 존재).
   운영 설정(`PINMAP_AUTH_REQUIRED=true`)에서는 **모든 요청이 401**이라 핵심 흐름이 동작하지 않는다.
   → 로그인 화면(Apple/Google/게스트) + `expo-secure-store`로 토큰 저장 → `api.setAccessToken` 연결이 필요하다.
   Apple 로그인을 넣을 경우 App Store 4.8에 따라 **Sign in with Apple도 함께** 제공해야 한다.
2. **앱 안 계정 삭제 진입점이 없다.** 서버 `DELETE /api/auth/me`는 완성돼 있지만 앱에서 시작할 버튼이 없다.
   App Store 5.1.1(v)는 앱 안에서 삭제를 시작할 수 있어야 한다.
3. **스토어 영수증 검증기가 연결되지 않았다.** `app/services/billing.py`의 `set_receipt_verifier()`를
   App Store/Google Play 검증으로 연결하기 전까지, 운영(`PINMAP_BILLING_TEST_MODE=false`)에서 광고 제거 구매는
   `503 receipt_verifier_unavailable`을 돌려준다. 심사 전에 연결하거나, 심사 빌드에서는 구매 UI를 숨긴다.
4. **AdMob SDK 미연결**(`PINMAP_ADMOB_ENABLED=false` 기본). 광고 없이 심사해도 문제는 없지만, 구매 화면의
   "광고 배너를 없애요"가 실제로 보이는 광고를 가리키도록 SDK를 붙이거나 광고 제거 판매를 잠시 내린다.
5. **스크린샷·심사 메모·데모 계정**은 계정이 있어야 만들 수 있다(4-3, 4-4).

---

## 8. 참고 링크

- 심사 가이드라인 — https://developer.apple.com/app-store/review/guidelines/
- App Privacy — https://developer.apple.com/app-store/app-privacy-details/
- 스크린샷 규격 — https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
- 계정 삭제 요구 — https://developer.apple.com/support/offering-account-deletion-in-your-app/
- EAS Build / Submit — https://docs.expo.dev/build/introduction/ · https://docs.expo.dev/submit/introduction/
- Render 무료 플랜 제한 — https://render.com/docs/free
- Render Blueprint(`render.yaml`) — https://render.com/docs/blueprint-spec
- Supabase 연결 방법(Session/Transaction pooler) — https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase 무료 프로젝트 일시정지 — https://supabase.com/docs/guides/platform/free-project-pausing
- Google Play 신규 개인 계정 테스트 요건 — https://support.google.com/googleplay/android-developer/answer/14151465
