# 🥜 땅콩 모바일 앱 (Expo + TypeScript)

인스타그램에서 **공유하기 → 땅콩**를 누르면 앱이 열리며 장소 초안이 뜨고, 확인 후 저장하면 내 지도에 핀이 꽂힌다.
이 폴더는 iOS Share Extension 과 Android 공유 인텐트를 모두 같은 코드로 처리한다.

> 백엔드는 이 저장소의 FastAPI(`app/`)를 그대로 쓴다. API 계약은 [`docs/api.md`](../docs/api.md).

## 1. 빠른 실행

요구사항: **Node.js 22 LTS 이상**, Xcode(iOS) 또는 Android Studio(Android), 실기기 테스트는 EAS 개발 빌드 권장.

```bash
cd mobile
npm install

# iOS 개발 빌드 (Share Extension 은 Expo Go 에서 동작하지 않는다)
npm run prebuild          # expo prebuild --clean
npx expo run:ios          # 또는 npm run ios

# Android(갤럭시) 개발 빌드
npx expo run:android
```

처음 실행하면 `ios/`, `android/` 네이티브 폴더가 만들어진다. **커밋하지 않는다**(`.gitignore`).
네이티브 설정은 항상 `app.config.ts` 에서 만들고, 필요할 때 `npm run prebuild` 로 다시 생성한다.

### API 주소

| 상황 | 주소 |
|---|---|
| iOS 시뮬레이터 기본 | `http://127.0.0.1:8000` |
| Android 에뮬레이터 기본 | `http://10.0.2.2:8000` (앱이 자동 선택) |
| 실제 아이폰·갤럭시 | `PINMAP_API_URL=http://<PC의 LAN IP>:8000` 로 빌드 |

```bash
# 백엔드 (저장소 루트)
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 실기기용 빌드
PINMAP_API_URL=http://192.168.0.12:8000 npx expo run:ios --device
```

## 2. 공유 시트 설정

`app.config.ts` 의 `expo-share-intent` 플러그인 설정이 iOS/Android 를 함께 담당한다.

| 항목 | 값 | 의미 |
|---|---|---|
| `scheme` | `pinmap` | 앱 복귀·딥링크(`pinmap://share?url=&text=`) |
| iOS `bundleIdentifier` | `com.seowoo.pinmap` | 앱과 확장이 같은 앱 그룹을 공유 |
| iOS `iosAppGroupIdentifier` | `group.com.seowoo.pinmap` | Share Extension ↔ 앱 데이터 인계 |
| iOS `iosActivationRules` | URL 1 + 웹페이지 1 + 텍스트 | 이미지·동영상은 받지 않는다 |
| iOS `iosShareExtensionName` | `PinmapShareExtension` | 확장 타깃 이름 |
| Android `androidIntentFilters` | `["text/*"]` | 갤럭시 공유 시트에서 URL·캡션을 받는다 |
| Android `package` | `com.seowoo.pinmap` | `applicationId` |

- Android 는 App Group 대신 인텐트 extra 로 값을 넘기므로 별도 그룹 설정이 없다.
- 공유를 받은 뒤 확장은 **데이터 인계만** 하고, 추출 요청과 사용자 확인은 본 앱에서 실행한다.
- 수신 상태는 초안 화면으로 옮긴 직후 초기화해, 앱을 다시 열어도 같은 항목이 또 뜨지 않게 한다.

### 실제 기기에서 확인할 것

1. 인스타그램 게시물 → 공유 → **땅콩** → 초안 화면이 바로 뜬다. (앱 종료 상태 / 실행 중 상태 각각)
2. Safari URL 공유, 메모 앱 텍스트 공유도 같은 초안 화면으로 이어진다.
3. 인스타 로그인 벽(`seek_text: true`)이면 **캡션 붙여넣기** 칸이 뜨고, 붙여넣고 "후보 위치 다시 찾기"로 저장까지 된다.
4. 비행기 모드 등 네트워크 오류에서도 입력값이 남아 있고, 저장 버튼이 비활성화되며, 두 번 눌러도 한 번만 저장된다.
5. TestFlight/내부 배포 빌드에서 서명과 앱 그룹(확장이 값을 넘기는지)을 다시 확인한다.

## 3. 로그인 · 계정 삭제 (issue #4)

App Store 4.8(Apple 로그인)과 5.1.1(v)(앱 안에서 계정 삭제)을 채우는 부분이다.

| 구성 | 파일 | 동작 |
|---|---|---|
| 토큰 저장 | `src/services/authStorage.ts` | `expo-secure-store`(iOS 키체인 / Android 암호화 저장소)에 토큰+사용자를 JSON 한 덩어리로 저장. 깨졌거나 만료됐으면 조용히 지우고 `null`. 테스트는 메모리 어댑터 주입 |
| 세션 복원 | `src/services/session.ts` | 앱 시작 시 `GET /api/auth/me` 로 확인. **401 이면 저장본 삭제 후 로그인 화면**, 네트워크 오류면 로그아웃시키지 않고 저장본으로 계속 |
| 로그인 | `src/screens/LoginScreen.tsx` | 카카오(노랑) · 네이버(그린) · Apple(iOS) · Google · 둘러보기(`POST /api/auth/guest`) · 하단 `/privacy`·`/terms`·`/support` |
| 계정 | `src/screens/AccountScreen.tsx` | 로그인 방식·이름/이메일·저장 수·광고 제거 상태, 로그아웃, **계정 및 모든 데이터 삭제**(확인 후 `DELETE /api/auth/me` → 키체인 삭제 → 로그인 화면) |
| 401 전역 처리 | `src/api/client.ts` `setUnauthorizedHandler` | 어느 요청이든 401 이면 앱이 세션을 지우고 로그인 화면으로 이동 |
| 소셜 로그인 어댑터 | `src/services/authProviders.ts` · `oauthRedirect.ts` | 인가 URL → 시스템 브라우저 → `pinmap://auth/{provider}` 딥링크. **새 네이티브 모듈 없이** `expo-linking` 만 쓴다 |

- **Apple**: `ios.usesAppleSignIn: true` + `expo-apple-authentication`. Xcode 에서 `com.seowoo.pinmap` App ID 에 *Sign in with Apple* capability 가 켜져 있어야 실기기에서 동작한다(EAS 가 entitlement 를 만든다).
- **카카오·네이버**: `expo-linking` 으로 인가 URL 을 열고 돌아온 **인가 코드**를 서버(`POST /api/auth/kakao|naver`)가 카카오·네이버 API 로 교환·검증한다. 시크릿은 앱에 넣지 않는다.
  빌드에 클라이언트 id 를 넣는다: `EXPO_PUBLIC_KAKAO_CLIENT_ID`(REST 키) · `EXPO_PUBLIC_NAVER_CLIENT_ID`. 없으면 버튼은 "아직 준비되지 않았어요" 안내만 보여 준다(가짜 로그인 없음).
  콘솔 Redirect URI 는 `pinmap://auth/kakao` · `pinmap://auth/naver`(다르면 `EXPO_PUBLIC_KAKAO_REDIRECT_URI` 로 바꾼다).
- **Google**: `EXPO_PUBLIC_GOOGLE_CLIENT_ID` 로 `response_type=id_token` 인가 URL 을 열고, 돌아온 idToken 을 기존 `POST /api/auth/google` 이 JWKS 로 검증한다. `createCallbackGoogleSignIn(...)` 로 다른 흐름을 주입할 수도 있다.
- 커스텀 스킴 딥링크를 받으려면 dev-client·배포 빌드가 필요하다(Expo Go 는 `exp://` 스킴이라 `pinmap://` 로 돌아오지 못한다).
- 게스트 토큰도 같은 키체인에 저장되므로 앱을 다시 열면 그대로 이어진다.

## 4. EAS 빌드 · TestFlight · OTA

```bash
npm install -g eas-cli
eas login
eas init                    # EAS 프로젝트 연결(projectId 발급 → updates.url 자동 계산)
```

| 프로필 | 용도 | 비고 |
|---|---|---|
| `development` | 실기기 디버그 (dev client) | `PINMAP_API_URL` 로 로컬 서버 연결 |
| `preview` | 지인 테스트 · **TestFlight 베타** | iOS 내부 배포 / Android APK |
| `production` | App Store 정식 | `autoIncrement` 로 빌드 번호 자동 증가 |

### 4-1. 베타 빌드 → TestFlight

```bash
cd mobile
eas build --platform ios --profile preview        # TestFlight 베타 빌드
# 또는 지인 배포용: eas build --platform android --profile preview
eas submit --platform ios --profile preview      # App Store Connect → TestFlight 로 제출
```

- `eas.json` 의 `preview`·`production` 프로필에는 운영 API 주소가 박혀 있다
  (`env.EXPO_PUBLIC_API_BASE_URL: https://pinmap-api.onrender.com`). 주소를 바꾸면 **eas.json 을 고치고 다시 빌드**한다.
- `eas submit` 에 필요한 App Store Connect 값은 `eas.json` 의 `submit.production.ios` 자리 표시자
  (`REPLACE_WITH_APPLE_ID`, `REPLACE_WITH_ASC_APP_ID`, `REPLACE_WITH_APPLE_TEAM_ID`)를 본인 값으로 바꾼다.
  값 위치는 [`docs/release-checklist.md`](../docs/release-checklist.md) 3-3 에 적어 두었다.
- TestFlight 에 올린 빌드는 **Internal Testing** 그룹에 Apple ID 를 추가해야 테스터에게 보인다.

### 4-2. OTA (Expo Updates) — 재심사 없이 JS 만 갱신

`expo-updates` 를 붙였고 `app.config.ts` 의 `runtimeVersion.policy` 는 `appVersion`(현재 `0.1.0`)이다.
채널은 빌드 프로필의 `channel` 을 따르므로 **빌드 프로필과 같은 이름의 branch 로 업데이트를 올린다**.

```bash
# JS/TS·문구만 바뀐 수정 → TestFlight 베타 테스터에게 바로 (앱을 다시 열면 적용)
eas update --branch preview --message "베타 1차 수정"

# 정식 배포용
eas update --branch production --message "1.0.1 문구 수정"
```

- 네이티브(권한·SDK·새 모듈·앱 아이콘)가 바뀌면 OTA 로는 못 간다. `app.config.ts` 의 `version` 을 올리고
  (`appVersion` 이 곧 `runtimeVersion`) 새 빌드를 내야 한다.
- 긴급 롤백: `eas update:rollback`(또는 이전 커밋에서 `eas update --branch preview --message rollback`).
- OTA 를 잠시 끄려면 `PINMAP_UPDATES_DISABLED=true` 로 빌드한다(심사 중 문제 대응용).
- `updates.url` 은 `EAS_PROJECT_ID` 환경변수나 `app.config.ts` 의 `extra.eas.projectId`(eas init 결과)에서 자동으로 만들어진다.
  둘 다 비어 있으면 OTA 는 동작하지 않는다.

## 5. 구조

```
mobile/
  App.tsx                      세션 복원 → 로그인 화면 | 탭(지도·인기 랭킹·추천) + 공유 초안 화면 라우팅
  app.config.ts               iOS/Android 설정, Share Extension 플러그인, App Group, Sign in with Apple
  eas.json                    development / preview / production(TestFlight) 빌드·submit 프로필
  index.ts                    registerRootComponent
  src/
    api/client.ts             API 클라이언트(타임아웃·오류 정규화·주입 가능한 fetch)
    api/types.ts              docs/api.md 와 1:1 응답 타입
    hooks/useShareReceiver.ts 공유 수신 → /api/places/extract → 초안 화면
    hooks/usePlaces.ts        지도·목록 데이터
    hooks/useMeta.ts          태그·기분 메타
    screens/ShareConfirmScreen.tsx  초안 확인·수정·저장(캡션 대체 흐름 포함)
    screens/HomeScreen.tsx    핀맵 스타일 지도/목록, 카테고리·자유 태그 필터, 통합 검색, 최신순/가까운 순, 핀 미리보기 카드
    screens/CaptureBatchScreen.tsx 캡처로 담기(스크린샷 최대 10장 → 후보 카드 → 한 번에 저장)
    components/AISummaryCard.tsx  AI 핵심 요약(한 줄 + 추천 메뉴·분위기·방문 팁) + 메모로 저장
    components/TagEditor.tsx      자유 태그 편집(직접 입력·원탭 추천·× 빼기, 최대 8개)
    services/currentLocation.ts   가까운 순 정렬용 현재 위치 1회 조회(거부·실패는 폴백)
    utils/tags.ts · utils/nearSort.ts · utils/captureBatch.ts · utils/aiSummary.ts  위 기능의 순수 규칙
    screens/PlaceDetailScreen.tsx   별점·방문 상태·메모·사진·카테고리 원탭 변경·위치 수정 + 카카오·네이버 길찾기·제휴 링크
    screens/RoutePlannerScreen.tsx  동선 짜기(장소 고르기·출발지·도보/차·순서 핀·연결선·구간 링크)
    components/PhotoMemoField.tsx   사진 썸네일 + 한줄 메모(저장·상세 공용)
    components/LocationFixSheet.tsx 위치·주소 재검색 + 지도 핀 드래그 수정
    components/PlaceMap.tsx        Apple/Google 지도 + 카테고리 핀·내 위치·전체 보기·플로팅 컨트롤
    services/photoPicker.ts        expo-image-picker 래퍼(권한·2MB·5장 제한)
    services/viewerKey.ts          공유 지도 좋아요용 비로그인 기기 키
    screens/RankingScreen.tsx  인기 랭킹(기간·카테고리 필터, 1탭 내 지도 담기)
    screens/RecommendationScreen.tsx 기분 추천 + 광고 제거 구매 카드
    screens/ReminderSettingsScreen.tsx 근처 알림 설정(반경·조용한 시간·하루 한도·내 주변 확인)
    screens/LoginScreen.tsx   Apple·Google·체험 로그인, 정책 링크
    screens/AccountScreen.tsx 로그인 방식·광고 제거·로그아웃·계정 및 모든 데이터 삭제
    services/authStorage.ts   세션 영속 저장(주입 가능한 SecureStore, 만료·손상 처리)
    services/session.ts       세션 복원(401 → 로그아웃, 네트워크 오류 → 유지)
    services/authActions.ts   로그인·로그아웃·계정 삭제 흐름
    services/authProviders.ts Apple(expo-apple-authentication)·Google(idToken 콜백) 어댑터
    services/nearbyReminder.ts     근처 알림 판정 로직(순수 함수) + 서비스(어댑터 주입)
    services/nearbyReminderNative.ts expo-location·expo-notifications·expo-task-manager 연결
    services/monetization.ts   광고 제거 구매 흐름(상품 ID·가격·영수증 훅)
    components/AdBannerSlot.tsx 하단 광고 슬롯/클린 모드 안내(ad_free면 숨김)
    components/AdFreeSheet.tsx  '✨ 평생 광고 제거(4,900원)' 구매 시트
    components/LegalLinks.tsx   개인정보 처리방침·이용약관·고객 지원 링크(서버 /privacy·/terms·/support)
    components/               PlaceCard · Field · TagPicker · PlaceMap(도식 지도 폴백) …
    utils/shareInput.ts       공유 URL/텍스트 정규화, 메뉴 파싱, 저장 본문 생성
    utils/saveGuard.ts        중복 저장 방지
    utils/mapLinks.ts         카카오·네이버 길찾기 앱 스킴 + 웹 폴백
    theme/tokens.ts           색·글자·모서리·여백·모션 토큰 (화면은 이 파일만 본다)
    utils/savePath.ts         "링크 저장까지 몇 탭인지"를 한 곳에서 고정
    utils/feedback.ts         마이크로 인터랙션 계획(폭죽·눌림·상태 전환) + 동작 줄이기 처리
    components/PressableScale.tsx  누르면 살짝 줄어드는 Pressable
    components/ScreenEnter.tsx · FadeView.tsx  화면·카드 진입 모션(150~250ms)
    components/Confetti.tsx   저장 성공 폭죽(도형 + Animated, 이미지 없음, 입력 막지 않음)
```

## 6. 검사

```bash
npm run typecheck   # tsc --noEmit (strict)
npm test            # node:test — API 클라이언트·세션 복원·로그인/계정 삭제·카카오·네이버 인가 URL/딥링크 해석·공유 입력·중복 저장 가드·근처 알림·길찾기/결제·동선·사진·좋아요 로직 + 자유 태그·가까운 순·캡처 일괄 담기·AI 요약 + 디자인 토큰 대비·모션·저장 탭 수 (304개)
npx expo config --type public   # app.config.ts(eas 프로필 env·updates)가 깨지지 않는지
```

앱은 네이티브 확장과 시뮬레이터가 필요해 CI(GitHub Actions)에서는 아직 타입·단위 테스트만 돌릴 수 있다.
`.github/workflows/ci.yml` 은 백엔드 전용이며, 모바일 잡을 추가하려면 워크플로 파일 수정 권한이 필요하다.

## 7. 알려진 한계

- 인증 UI·토큰 저장·계정 삭제는 붙었다(issue #4). 카카오·네이버는 인가 코드 교환을 서버가 하므로 시크릿 없이 동작한다 — 실기기 빌드에서 실제 로그인은 **콘솔 설정(Redirect URI·동의항목)** 이 있어야 끝난다.
- 계정 삭제 흐름은 실기기 빌드에서 Apple 서명·capability 가 필요해 자동 검사로는 끝까지 확인할 수 없다.
- 광고 제거 결제는 계정(`users.ad_free`)에 귀속되므로 로그인 후에만 적용된다. 로그인 전에는 구매 시트가 서버의 `401` 안내를 보여 준다.
- 사진 선택은 Expo Go에 포함된 `expo-image-picker`로 동작하고, 앨범 권한·2MB·장소당 5장을 앱에서 먼저 확인한다.
- AdMob SDK 배너·보상형이 붙어 있다. `PINMAP_ADMOB_ENABLED` 는 **기본 true**(2026-12-06 결정)이고, `false` 로 빌드하면 광고 대신 '광고 없는 클린 모드' 안내만 보인다.
- 서버 멱등 키가 없어 중복 저장은 앱 안의 가드로만 막는다(캡처 일괄 담기는 서버가 `canonical_place_key`로 건너뛴다).
- 캡처의 글자 읽기(OCR)는 이 컨테이너에 엔진이 없어 **서버에서 건너뛴다**. 앱은 `text_hint`/`name_hint` 또는 빈 카드로 폴백하고,
  카드에서 상호명을 넣어 저장한다. `CAPTURE_OCR=auto` + tesseract가 있는 배포 환경에서는 같은 경로로 글자를 읽는다.
- AI 핵심 요약은 외부 LLM 없이 규칙·패턴으로 만든다(같은 입력 → 같은 결과). LLM을 붙여도 응답 모양(`headline`+`bullets`)은 같다.
- 가까운 순의 거리는 직선 거리다(도로 거리·이동 시간 아님). 위치를 거부하면 지도 중심 좌표로 정렬한다.
- Android 네이티브 지도는 Google Maps 키가 있을 때만 켜지고, 없으면 좌표 기반 도식 지도로 보여 준다(iOS 는 Apple Maps, 키 불필요).
- 실기기 공유 시트 검증(위 2장)은 서명된 개발 빌드가 있어야 해서 이 저장소의 자동 검사로는 확인할 수 없다.
- 근처 알림(지오펜스)은 네이티브 모듈이라 **Expo Go에서는 동작하지 않는다**. `npx expo prebuild` + `expo run:ios|android`(개발 빌드)에서 위치를 "항상 허용"으로 두고 300m 안에 들어가 확인한다. iOS 지역 감시는 앱당 20개라 가까운 순으로 20곳만 등록한다.

## 8. 디자인 시스템과 모션

- **토큰 하나**: 색·글자·모서리·여백·모션은 `src/theme/tokens.ts` 에만 있다. 화면에서 색을 새로 만들지 않는다.
  순백(`#FFFFFF`) 바탕에 카드·입력은 테두리 없는 라이트그레이(`#F6F7F9`) 면, 글자는 딥 차콜(`#191F28`)·슬레이트(`#4E5968`).
  포인트는 앰버(`#F59E0B`) 한 색이고, 글자·아이콘으로 쓸 때는 흰 바탕에서도 읽히는 진한 허니(`#9E5F00`)를 쓴다.
  채움 버튼은 딥 차콜 + 흰 글자. `npm test` 의 `theme.test.ts` 가 글자 대비를 WCAG AA(4.5:1)로 검사한다.
- **캐릭터는 첫 화면에만**: 2026-12-05 부터 앱 안 화면(로그인·지도·분석·설정)에는 캐릭터를 그리지 않는다.
  캐릭터는 앱을 켤 때의 첫 화면(SplashIntro) 한 곳에서만 인사하고, 그림은 `src/components/splash/peanutSplashArt.ts`
  한 줄(`SPLASH_CHARACTER`)만 바꾸면 새 시안으로 교체된다. 네이티브 스플래시도 같은 그림을 쓴다
  (`app.config.ts` 의 `expo-splash-screen`, `assets/splash-icon.png`). 앱 아이콘(`assets/icon.png`)은 그대로 둔다.
- **한 화면에 강조 하나**: 채움 버튼(`Button variant="primary"`, 하단 독의 `담기`)은 화면당 하나. 나머지는 `secondary`·`ghost`.
  홈의 부차 기능(근처 알림·사용법·계정·새로고침)은 시트의 `⋯` 안에 접어 둔다.
- **저장까지 2~3탭**: 공유 시트에서 넘어오면 `내 지도에 저장` 1탭, 홈에서 직접은 `담기 → 붙여넣고 초안 만들기 → 내 지도에 저장` 3탭.
  탭 수는 `utils/savePath.ts` 가 정하고 `savePath.test.ts` 가 고정한다. 늘리려면 테스트를 먼저 고친다.
- **첫 화면 인사(스플래시)**: 순백 바탕에서 땅콩이가 아래에서 통통 튀어 오르며 인사하고(380ms + 260ms),
  아래에 '땅콩' 타이틀이 따라 나타난다(360ms 부터 300ms). 최소 860ms 는 보여 준 뒤 220ms 동안 사라지며
  로그인 화면이나 지도로 넘어간다. 박자는 `src/components/splash/splashTiming.ts` 에 있고 `splashTiming.test.ts` 가 고정한다.
- **행동에 대한 반응만**: 상시 루프 애니메이션은 없다. 누르면 90ms 눌림, 화면·시트 진입 150~250ms, 저장 성공은 폭죽 1회(1.2초·최대 18알) + 저장 카드.
  기기 '동작 줄이기'나 앱 토글(`useMotionSettings`)이 켜지면 장식 모션만 멈추고 저장·되돌리기·후보 선택은 그대로 동작한다(공유 확인 화면의 토글이 앱 전체에 적용된다).
- **손맛(누르는 반응)**: 모든 화면의 주요 버튼은 `PressableScale`(90ms 눌림 + 스프링 복귀)이고, 누르면 가장 가벼운 탭 진동이 울린다(기본 on, 화면 모션을 꺼 두면 울리지 않는다). 저장 성공은 `haptic('success')`, 시트를 스와이프로 닫을 때는 가벼운 선택 진동.
- **시트 닫힘·스와이프**: 시트는 열 때 220ms, 닫을 때 190ms 역재생으로 사라진 뒤 언마운트된다(`useSheetAnimation` 의 `rendered`). 핸들을 아래로 92px 넘게(또는 빠르게) 내리면 닫힌다.
- **iOS 뒤로가기 제스처**: 전체화면 서브 뷰(상세·동선·파티·캡처·공유 지도/폴더·내 주변·폴더·분석 결과·담기)는 왼쪽 가장자리 22px 에서 오른쪽으로 밀면 뒤로 간다(`EdgeSwipeBack`). 안드로이드는 기기 뒤로가기(`useAndroidBack`)가 그대로 동작한다.
- **기다림·빈 화면**: 목록을 불러오는 동안은 스켈레톤(`Skeleton`, 1.1초 shimmer)을 쓰고, 빈 화면은 아이콘 + 한 줄 안내 + 다음 행동 버튼을 둔다.
- **햅틱**: `expo-haptics`(~58.0.8)는 프로젝트 의존성에 이미 있고, 이 모듈이 없는 바이너리에서도 지연 로드로 안전하게 no-op 된다(`src/services/haptics.ts`).
