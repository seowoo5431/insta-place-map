# TTANGKONG Windows Codex 인계

작성일: 2026-12-03 KST. 범위: 현재 Android 에뮬레이터 개발 버전의 소스·로컬 실행 인계만. main 병합, 기존 초안 PR #50 변경, EAS/운영 빌드·배포는 하지 않는다.

## 1. 브랜치와 소스 기준

- 저장소: `seowoo5431/insta-place-map` (비공개)
- 인계 브랜치: `handoff/codex-windows-20261203`
- 부모 기준 커밋: `19a9441f469798462d3273c57d2ba14df5f6d07d` (`aside/mobile-audit-cc6bff8`). main 기준은 `cc6bff8bf06cc0506d9cfe8ecb342003e075735d`이며 건드리지 않는다.
- 기존 검토 수정 위에 현재 실행 스냅샷의 변경 43개를 반영했다. `SOURCE-MANIFEST.json`은 추가 인계 설정·문서를 포함한 변경 파일의 SHA-256 목록이다.
- 기존 폴더는 ZIP에서 꺼낸 소스여서 `.git`이 없다. 그 폴더에서 `git checkout`하지 말고 새 Git 체크아웃을 만든다.
- **실제 Metro의 JS 소스는 아래 원본 `mobile` 폴더다.** `native11-mx5xbhuy`는 APK를 빌드한 복사본이며 거기에 남은 TS/TSX를 최신 JS 소스로 섞지 않는다.

현재 PC 위치:

```text
원본 소스:
C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\insta-place-map-cc6bff8bf06cc0506d9cfe8ecb342003e075735d
모바일: 위 폴더\mobile
기존 Android 빌드 복사본:
C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\native11-mx5xbhuy
기존 검증·실행 도구:
C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\share-flow-implementation\native-validation
이번 인계 소스 작업본 (Git 체크아웃 아님):
C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\codex-handoff-20261203\project
```

새 PC/Codex 체크아웃 예시 (Git for Windows가 PATH에 있어야 함):

```powershell
git clone --branch handoff/codex-windows-20261203 --single-branch https://github.com/seowoo5431/insta-place-map.git C:\dev\ttangkong
Set-Location C:\dev\ttangkong
git rev-parse HEAD
```

비공개 저장소 접근은 사용자의 정상 GitHub 로그인/Git Credential Manager를 사용한다. URL에 토큰을 넣거나 토큰을 문서·채팅·소스에 붙이지 않는다. Windows C++/Ninja 경로 길이 문제를 줄이기 위해 짧은 경로로 체크아웃한다.

## 2. 도구와 설치

- 이번 검증 환경: Node `26.5.0`, Python `3.14.7`, JetBrains JBR/Java `25.0.4.1`, Gradle wrapper `9.4.1`, Android Emulator `Medium_Phone_API_37.0` / `emulator-5554` / `x86_64`.
- Node/Java/Python은 위 환경이 관찰값이다. 다른 버전 조합은 이 인계에서 새로 검증하지 않았다. 의존성 버전을 임의 업그레이드하지 않는다.
- Android SDK 기본 위치: `%LOCALAPPDATA%\Android\Sdk`. Android Studio SDK Manager에서 프로젝트/Gradle이 요청하는 SDK·Build Tools·NDK/CMake를 설치한다. 이미 설치된 것은 재설치하지 않는다.
- PowerShell 7, Git for Windows, Android Studio/JDK/SDK 및 가상화가 준비되어 있어야 한다. iOS 네이티브 빌드는 Windows에서 하지 않는다.

```powershell
# 저장소 루트: 새 개발 가상환경. 기존 가상환경/데이터를 삭제하지 않는다.
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt

Set-Location mobile
npm ci
# 아래 복사는 기존 .env.local이 없을 때만 한다.
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run check
npm run test:native-plugin
npm run test:handoff-config
```

Node의 `node:sqlite`는 내부 검증 도구에 쓰였지만 앱의 런타임 의존성은 아니다. `node_modules`, `.venv`, 생성된 Android, SDK, Gradle 캐시는 Git에 올리지 않는다.

## 3. API와 Metro 실행

### 새 체크아웃: 터미널을 두 개 유지

저장소 루트에서 각각 실행한다.

```powershell
# 터미널 A: 로컬 API, 포트 8767
pwsh -File .\scripts\windows\start-local-api.ps1
```

```powershell
# Android Studio에서 에뮬레이터를 먼저 실행.
# 터미널 B: adb reverse + Metro, 포트 8081
pwsh -File .\scripts\windows\start-local-mobile.ps1 -Device emulator-5554
```

- 두 스크립트는 현재 디렉터리가 아니라 저장소 위치를 기준으로 동작한다.
- API는 loopback에만 바인딩하고, 외부 AI/장소검색 키를 비워 오프라인 지오코딩으로 실행한다. 공개 공유 링크의 OG 메타 조회는 있을 수 있다.
- 서버 서명 설정은 최초 실행 시 `.local-dev/auth-signing.dpapi`로 Windows 현재 사용자에게 암호화해 보관한다. 값은 출력하지 않는다. 서버 DB는 `.local-dev/places.sqlite`다. 동일 파일을 보존해야 재시작 후 기존 로컬 세션이 유지된다.
- `-CheckOnly`는 경로 점검만 하며 키 생성·서버 시작·adb 설정을 하지 않는다. API의 `-PauseAnalysisWorker`는 재현 시험에서만 사용한다. 평상시는 worker가 켜진 기본 실행을 쓴다.
- 포트가 사용 중이면 기존 프로세스의 소유·용도를 확인한다. 기존 API/Metro를 무단 종료하거나 같은 DB에 worker를 중복 실행하지 않는다.
- API 확인: `Invoke-RestMethod http://127.0.0.1:8767/api/health`. 기기에서 PC localhost를 쓰는 것은 `adb reverse`가 있을 때다. 실기기/Wi-Fi는 별도 주소·연결 검증이 필요하다.
- 개발검증 앱의 개발 프로젝트 URL은 `http://127.0.0.1:8081`이다. 개발 런처로 돌아왔다면 프로젝트를 명시적으로 연다. 이번 성공 시험은 `exp+pinmap-review` 런처를 통한 재실행이며 앱 아이콘만 눌러 즉시 복귀하는 배포 동작은 검증하지 않았다.

### 같은 PC에서 기존 검증 데이터를 그대로 볼 때

원래 API의 DB/서명 설정은 인계 브랜치에 포함하지 않았다. 필요하면 기존 PC에서 아래 원래 시작 스크립트를 사용한다. 새 시작 스크립트와 동시에 같은 포트로 실행하지 않는다.

```powershell
& 'C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\share-flow-implementation\native-validation\start-api.ps1'
& 'C:\Users\user\.aside\u\0\work-in-progress\peanut-mobile-dev\share-flow-implementation\native-validation\start-metro.ps1'
```

위 두 명령도 각각 별도 터미널에서 실행한다. 이 경로는 같은 PC에만 유효하며 원래 `.venv`/Python 경로에 의존한다. 새 PC는 새 DB·새 게스트로 시작하므로 이전 저장 1건이 자동으로 복제되지 않는다. DB·토큰·서명 파일을 GitHub로 옮기거나 앱 데이터를 지우지 않는다.

## 4. Android 빌드 프로필

**현재 에뮬레이터 APK는 EAS가 아니라 로컬 Gradle `debug`, `x86_64`, Expo dev client다.** 기존 `eas.json`의 `development`/`preview`/`production`은 별도이며 이번 인계에서 실행하지 않았다. 특히 기존 EAS development에는 운영 API 주소가 있으므로 그대로 사용하지 않는다.

- 기존 원본 앱: `com.seowoo.pinmap`.
- 현재 개발검증 앱: `com.seowoo.pinmap.review` / 이름 `땅콩 개발검증`.
- 개발 런처 스킴: `exp+pinmap-review`. 일반 앱/내부 딥링크 `pinmap`은 유지한다.
- **인계용 환경 분기**: `PINMAP_REVIEW_BUILD=true`이면 Android package·이름·slug를 별도 검증앱으로 설정하고 OTA는 항상 끈다. 키 없는 기본 상태에서는 도식 지도다.
- 기존 설치 APK는 원래 namespace + Gradle `.review` suffix로 만들었다. 새 체크아웃의 인계 설정은 같은 application ID를 Expo 설정에서 직접 생성하므로 generated namespace/MainActivity 경로가 달라질 수 있다. 알림 코드는 applicationId로 Activity 이름을 추측하지 않고 실제 launcher component를 사용한다.
- 이 인계 설정은 구성 테스트를 했지만 **이번 작업에서 새 APK를 빌드/설치하지 않았다**. 현재 에뮬레이터의 앱·데이터는 그대로다.

다음은 Codex에서 필요할 때 수행할 로컬 빌드 명령이며 이번 작업에서 실행하지 않았다:

```powershell
# Android Studio의 JBR 또는 호환성을 확인한 JDK를 지정.
$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
$env:PATH="$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"
Set-Location C:\dev\ttangkong\mobile
$env:PINMAP_REVIEW_BUILD='true'
$env:PINMAP_UPDATES_DISABLED='true'
$env:EXPO_PUBLIC_API_BASE_URL='http://127.0.0.1:8767'
npx --no-install expo prebuild --platform android --no-install
Set-Location android
.\gradlew.bat :app:assembleDebug -PreactNativeArchitectures=x86_64 --no-daemon
# APK: app\build\outputs\apk\debug\app-debug.apk
```

새 APK 설치 전 실제 applicationId와 서명 인증서가 기존 개발검증 앱과 일치하는지 확인한다. 서명 불일치면 중단한다. 기존 원본/검증앱을 uninstall·clear data해서 해결하지 않는다. ARM 실기기는 별도 ABI 빌드가 필요하다. 에뮬레이터 전용 x86_64 APK를 휴대폰 배포용으로 보지 않는다.

같은 PC의 이전 네이티브 빌드 도구는 `native-validation/build-native.ps1`이며 복사본·짧은 C++ staging·별도 Gradle cache에 의존한다. 과거 Windows CMake/Ninja 경로 길이 문제가 있었다. 새 체크아웃에서 재발하면 짧은 clone/cache/C++ staging 위치로 보완하되 기존 프로젝트/SDK/데이터를 삭제하지 않는다. `expo prebuild --clean`도 무조건 실행하지 않는다.

## 5. 환경변수: 이름과 위치만

모바일은 **`mobile/.env.local`** 또는 해당 PowerShell 프로세스 환경에 설정한다. 템플릿은 `mobile/.env.example`이다. `EXPO_PUBLIC_*` 값은 앱 번들에 들어갈 수 있으므로 서버 비밀을 넣으면 안 된다.

- `EXPO_PUBLIC_API_BASE_URL`: 로컬 API 주소. 구형 별칭 `PINMAP_API_URL`도 있으나 전자가 우선.
- `PINMAP_REVIEW_BUILD`: 새 인계 검증 프로필. 위 스크립트가 true로 설정.
- `PINMAP_UPDATES_DISABLED`: 검증에서는 true. 리뷰 프로필에서는 이 값과 무관하게 OTA off.
- `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`: 선택. 기존 별칭 `GOOGLE_MAPS_API_KEY`. 네이티브 플러그인과 JS 설정에 함께 주입되므로 변경 후 APK 재빌드가 필요하다. 현재 값 없음.
- `EXPO_PUBLIC_KAKAO_CLIENT_ID`, `EXPO_PUBLIC_NAVER_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_CLIENT_ID`: 선택 OAuth 공개 식별값. 기존 하드코딩 기본값은 이번 인계에서 제거했다. 없으면 해당 소셜 로그인을 설정 완료로 보지 않는다. 로컬 게스트 로그인은 별개다.
- `EXPO_PUBLIC_KAKAO_REDIRECT_URI`, `EXPO_PUBLIC_NAVER_REDIRECT_URI`, `EXPO_PUBLIC_GOOGLE_REDIRECT_URI`: 선택 콜백 재정의. 운영 URL로 소셜 로그인을 임의 시험하지 않는다.
- `EAS_PROJECT_ID`: 기존 공개 프로젝트 ID의 선택 재정의. 이번에 EAS 계정/채널/프로젝트를 변경하지 않았다.
- `PINMAP_ADMOB_ENABLED`: false. 광고/결제 기능을 활성화하지 않았다.

서버는 **API 프로세스 환경**에 둔다. 제공 스크립트는 아래 로컬 안전 설정을 구성한다. 기존 루트 `.env.example`은 추가 옵션의 이름 참고용이며, 일반 uvicorn 실행이 `.env`를 자동 읽는다고 가정하지 않는다.

- `INSTA_PLACE_DB`, `DATABASE_URL`: 로컬 SQLite 선택과 경로. 제공 스크립트는 DATABASE_URL을 비운다.
- `PINMAP_AUTH_REQUIRED`, `PINMAP_AUTH_SECRET`, `PINMAP_ALLOW_GUEST_LOGIN`: 로컬 인증/서명. secret은 DPAPI 파일로 보호한다.
- `PINMAP_ANALYSIS_WORKER_ENABLED`: true. 단일 로컬 프로세스 검증용 worker.
- `GEOCODE_PROVIDER=offline`, `GEOCODE_NOMINATIM=0`: 유료·외부 지오코딩을 호출하지 않는다.
- `OPENAI_API_KEY`, `KAKAO_REST_API_KEY`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `KAKAO_CLIENT_SECRET`: 외부 추출/검색/소셜 로그인용 선택 서버 설정. 현재 검증에는 필요 없고 API 시작 스크립트는 AI/검색 키를 비운다. 활성화는 별도 검토·승인 대상이다.

실제 API 키·토큰·서명키·로그인 세션·DB·APK·개인 알림 캡처는 새 커밋/인계 문서에 포함하지 않는다. 테스트용 가짜 문자열과 변수 이름은 실제 자격증명이 아니다. 기존 저장소 이력을 재작성하거나 키를 새로 발급/폐기한 작업은 아니다.

## 6. 완료·직접 검증·다음 작업

### 구현 완료

- 공유 자동 접수 → 서버 영속 분석 작업 → 모바일 영속 결과함. 닫아도 분석 유지, 재시도/캡션/직접 검색 복구.
- 분석만으로 자동 저장하지 않음. 사용자의 명시 저장, 중복 공유/저장/알림 방어, 계정별 저장소 격리.
- Android dataSync foreground service·결과 알림·실제 launcher component를 여는 알림 탭.
- 캐릭터 원화 5장 보존, 작은 표식 정적·상태 40/64px·성공 반응 1회·로그인 80px·움직임 토글. 선택 핀이 하단 시트에 가려지던 도식 지도 보정.

### 2026-12-03 기존 에뮬레이터에서 직접 통과한 구간

- 앞서 실제 YouTube 공유를 관찰. 최종 재현은 공개 YouTube URL의 controlled ACTION_SEND이며 모든 SNS 원문 추출을 시험한 것은 아님.
- Home 백그라운드에서 서비스 유지 → 서버 worker 재개 → 결과 알림 1개·자동 저장 0개 → 알림 탭으로 결과 복귀 → 직접 저장 1개 → 도식 지도 핀 노출.
- 강제 종료 후 개발 프로젝트 명시 재실행과 동일 공유 재전달에서도 작업·분석 시도·소유 장소가 각 1개, 추가 결과 알림 0개.
- 알림 권한은 사용자 처리 후 허용 상태를 확인. OS 권한창을 자동 클릭하지 않았으며 위치·카메라·마이크 등은 추가로 켜지 않음.
- 원본 앱에서 focus ANR 및 후속 ADB/UIAutomator 타임아웃을 관찰했다. 실패 시도는 통과로 세지 않았다. 데이터 삭제 없는 에뮬레이터 재시작 후 성공 시나리오를 별도 확인했으며 자동화 연결 안정성을 보장하지 않는다.

### 이번 인계에서 검사한 범위

- 모바일 TypeScript + 회귀 검사, native plugin, 새 인계 설정 구성 테스트. 결과는 `verification/RESULTS.md` 참고.
- Windows 스크립트 구문 및 `-CheckOnly` 경로 점검. 새 시작 스크립트로 서버/Metro를 실행하거나 새 APK를 빌드한 검증은 아님.
- 원본 실행 소스의 UI/분석 코드 41개는 동일 해시로 보존. 나머지 2개(app.config/package)는 인계 환경 분기·식별값 제거·테스트 명령을 위해 변경했다.

### 남은 일 / 다음 순서

1. Codex에서 새 branch/hash 확인 후 npm ci·Python 설치·로컬 API/Metro 실행. 새 환경은 게스트 재로그인이 필요할 수 있으나 기존 앱/DB 초기화 금지.
2. **Google 지도: 키를 받는 코드만 준비됨. 키 발급·결제 연결·SDK 콘솔 활성화는 하지 않음.** 사용자가 승인한 Cloud 설정 후 앱 제한(applicationId + 해당 APK 인증서 SHA-1)·API 제한을 적용한 키를 로컬에만 저장 → 리뷰 APK 재빌드 → 실제 지도 타일/핀 검증이 필요하다. 현재 도식 지도/오프라인 시험 좌표이며 정확한 실장소 좌표 검증과 구분한다.
3. Instagram·네이버 지도/블로그·카카오맵은 현재 미설치로 실제 앱별 공유/다중 경유지 인계가 미검증. 승인 없이 설치·계정 로그인하지 않는다.
4. 저장 장소의 기존 동선 기능은 직선거리 기반 최근접 이웃 + 2-opt/평균속도 추정이다. 실제 도로·교통 기반 최적 경로가 아니다. 최근 논의한 순서 추천/외부 지도 안내 UX와 경유지 한도 처리는 별도 실제 앱 검증·필요 시 후속 개발 대상이며 이번 인계에서 확장하지 않았다.
5. 원격 FCM, 부팅 자동 복원, 강제 중지 후 즉시 알림, 제조사/Doze 전 범위, 프로덕션 durable worker·다중 인스턴스는 미완료/미검증. 로컬 foreground service를 운영 푸시나 서버 상시 운영으로 보지 않는다.

이번 작업은 **인계 브랜치 준비까지만**이다. main 병합·운영 배포·새 유료 API·실거래/결제는 보류한다.
