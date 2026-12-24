# 2026-12-10 인수인계 (UI·검색창 11건 — 시트가 검색창을 덮던 문제 등)

`🔍 땅콩 UI·검색창 전체 점검` 보고(11건)대로 `fdd6395` 위에서 고쳤다. 화면 배치는 실기기 픽셀을
볼 수 없어, 바뀐 자리를 숫자·구조로 고정하는 회귀 검사를 같이 넣었다(`uiFixRound20261209.test.ts`).

- **A-1(심각)**: 검색 시트가 검색창·필터 칩을 덮던 것. 시트 높이를 화면(844)이 아니라 **시트 컨테이너**
  (탭바·배너 위 실측 `mapHeight`) 기준으로 잡고, 윗변은 검색바+칩 실측 높이(`topBarHeight`) 아래에서 멈춘다.
  키보드는 `keyboardHeight - (screenHeight - mapHeight)`(overlap) 만큼만 `paddingBottom`·높이에 더한다
  — 예전엔 `paddingBottom: keyboardHeight` 라 탭바·배너 높이(193px)만큼을 이중으로 비웠다.
- **A-2**: 검색 중 손잡이 탭·드래그가 목록을 0px로 접던 것. 검색 모드에서는 `open` 고정(`mapSearchingRef`).
- **A-3**: 하단 '담기' 탭에서도 '링크로 담기 ↔ 직접 검색' 탭이 항상 보인다(`api` 만 있으면).
- **B-1**: 펼친 시트가 지도 도구 버튼 3개를 가리던 것 → `showMapControls={!previewExpanded && sheet !== 'open'}`.
- **B-2**: '이 지역 다시 찾기' 알약이 카드 높이 + 도구 여백을 이중 가산해 떠 있던 것 → 도구 버튼(42px) 위,
  펼친 시트에서는 시트 윗변(62%) 위로 계산 한 곳(`areaPillBottom`)에서 처리.
- **B-3**: 전체화면 지도 `wrapper` 의 `borderRadius`/`overflow:'hidden'` 제거(모서리 회색 쐐기). 둥근 카드로
  쓰는 공유 폴더 화면은 바깥 틀이 자른다.
- **C-1**: 상세 사진 출처 줄이 카드 둥근 모서리에 물리던 것 → `heroCard` 클리핑 제거(사진 프레임이 스스로 자른다).
- **C-2**: 상세 하단 `insets.bottom + 110` → `insets.bottom + 32`(고정 하단 바 없음).
- **D-1**: 로그인 법적 링크가 홈 인디케이터에 붙던 것 → `insets.bottom + 24`.
- **E-1**: 미니지도 핀 `marginTop: -30` → `-11`(68px 고리 정중앙).
- **E-2**: 폴더 탭 검색줄 46px → 52px(안쪽 44px 지우기 버튼 위아래 4px).
- 검증: `npm run typecheck` · `npm test` 693개(신규 11건) · `expo export --platform ios` 통과.

# 2026-12-09 인수인계 (빌드 1200/1201 시작 크래시 — 원인 확정·수정)

서우 님이 1201 진단 빌드의 흰 화면에서 원인을 복사해 보냈다: `Rendered more hooks than during the
previous render.` · 스택 `updateCallback` → `Root`(`mobile/App.tsx`). 원인은 1201 코드가 아니라
`77c20fd` 에서 생긴 배치 문제였다 — `Root` 의 `if (auth.status !== 'signedIn') return …`(로그인 전 화면)
**아래**에 `useCallback` 10개를 두어, 첫 렌더(부팅·로그인 전)와 다음 렌더(세션 복원 후 홈)의 훅 개수가
달라졌다(10개 차이 → React 가 즉시 throw → expo-updates 가 SIGABRT 로 바꿈).

- `App.tsx` `Root`: `handleStartLink`…`handleShowPlaceOnMapSaved` 10개를 조기 return **위**로 옮겼다.
  이제 Root 는 부팅·로그인 전·로그인 후 어느 경로로 렌더해도 같은 훅을 같은 순서로 부른다.
- `src/utils/hooksOrder.test.ts`(신규): react-hooks/rules-of-hooks 를 소스에서 검사한다(typescript AST).
  ① 조기 return 뒤 훅 ② if·삼항·&&·반복·try 안 훅 ③ 콜백(`map(() => useState())`) 안 훅 ④ 컴포넌트/훅이
  아닌 함수 안 훅. 검사기 자체 검증 + `App.tsx` + `src/**`(185개 파일) 전수 → 위반 0. 고치기 전 코드로는
  같은 검사가 10건을 잡는다(회귀 확인). 렌더러(react-test-renderer)를 새로 들이지 않았다.
- `services/crashReport.ts` + `CrashOverlayHost`: 지난 실행에 남은 진단 기록은 **지금 설치된 빌드에서 난 것일
  때만** 띄운다(`isLeftoverFromCurrentBuild`). 1201 이 남긴 훅 오류 기록이 1202 에서 "또 죽었다"로 보이지 않게.
  지금 빌드를 알 수 없으면 지우지 않고 보여 준다(진짜 크래시를 놓치지 않게).
- 안전망(`AppErrorBoundary`·`CrashScreen`·전역 핸들러)은 그대로 둔다. `PINMAP_UPDATES_DISABLED` 는 쓰지
  않는다(이 빌드는 평소처럼 OTA 켜짐).
- 검증: `npm run typecheck` · `npm test` 682개 · `test:native-plugin` 24개 · `expo export --platform ios` 통과.

# 2026-12-09 인수인계 (빌드 1200 시작 크래시 진단 — 오류를 화면에 남긴다)

TestFlight `0.2.0 (1200)`(커밋 `56734a6`)이 시작 **1.33초** 만에 `SIGABRT` 로 죽었다. 애플 로그에는
expo-updates `ErrorRecovery.crash()` 스택만 있고 진짜 예외 메시지·JS 스택이 없어 원인을 볼 수 없었다.
빌드 1201 은 **앱을 죽이지 않고 오류를 화면에 남기는** 진단 빌드다(운영 `main`·Render 는 그대로).

- `services/crashReport.ts`: 던져진 값 → `{id, at, kind(render|global), fatal, message, stack,
  componentStack, appVersion, build, platform}`. `formatCrashReport`(복사용 전문) · `parseCrashReport`
  (깨진 저장본은 null) · 구독/게시(`publishCrash`·`subscribeCrash`). RN import 없음 → node 테스트.
- `services/crashLogNative.ts`: AsyncStorage `pinmap.crashReport.v1` 저장/로드/삭제(실패는 조용히).
- `services/globalErrorHandler.ts`: `index.ts` 에서 **`registerRootComponent` 앞에** 설치.
  `ErrorUtils.setGlobalHandler` 로 기록·저장·게시하고 **이전 핸들러로 넘기지 않는다**(넘기면 RN/expo-updates
  가 `RCTFatal` → `SIGABRT` 로 죽인다). `__DEV__` 에서만 이전 핸들러를 한 번 더 불러 빨간 창을 유지.
- `components/AppErrorBoundary.tsx`: 렌더 오류용. `getDerivedStateFromError` 로 즉시 기록(반복 렌더 방지),
  `componentDidCatch` 에서 컴포넌트 스택을 붙여 저장·게시. `App()` 안에서 `<Root />` 를 감싼다.
- `components/CrashScreen.tsx`: **흰 배경·큰 글씨**로 전문 + `오류 내용 복사`(expo-clipboard) + `닫고 계속 쓰기`.
  테마·모션·아이콘 부품을 쓰지 않는다(그 부품이 깨져도 떠야 한다).
- `components/CrashOverlayHost.tsx`: 전역 예외를 즉시 얹고, 이번 실행 기록이 없으면 **지난 실행에 남은 기록**을
  한 번 보여 준다(앱이 화면 전에 죽었을 때). 닫으면 저장본을 지운다.
- **expo-updates**: OTA 는 발행 0건이라 이 빌드만 `PINMAP_UPDATES_DISABLED=true`(EAS production env)로
  `updates.enabled=false` → `StartupProcedure`/`ErrorRecovery` 가 예외를 감싸지 않는다(애플 로그에 원래
  메시지가 남는다). 공유 확장·AdMob·로그인 env 는 손대지 않았다. 빌드 뒤 이 env 는 지운다.
- 테스트: typecheck · 677(node, `crashReport.test.ts` 6개 추가) · `expo export --platform ios` 성공.

# 2026-12-08 인수인계 (쏙핀식 매장카드 — 목록 가로 카드 · 사진 오버레이 카드)

서우 님 요청으로 장소 카드·상세 UI를 쏙핀(`s1`·`s2`) 스타일로 바꿨다.
TestFlight 빌드·main 머지·운영 배포는 하지 않았다.

- **공통 부품** `components/PlaceHero.tsx`: `PhotoScrim`(네이티브 모듈 없이 얇은 띠 14장으로
  만드는 하단 다크 그라데이션), `PlaceHeroOverlay`(이름 27 · 카테고리 칩 · 주소), `PlaceCover`
  (사진이 없을 때 폴더 색을 옅게 깐 바탕 + 카테고리 아이콘). `PLACE_HERO_HEIGHT=232`,
  `PLACE_HERO_COMPACT_HEIGHT=188`.
- **목록·지도 시트 카드** `PlaceCard`: 폴더 색 세로 막대(3px, 카드 끝까지) + 62px 둥근 사진
  (r16) + 이름/카테고리·세부업종·지역/주소 + 메모 또는 메뉴 강조 한 줄. 사진이 없거나 실패하면
  같은 자리에 카테고리 아이콘 타일. 폴더 색은 `place.folder_color`(FOLDER_COLOR_VALUES).
- **상세** `PlaceDetailScreen`: 첫 화면을 232px 사진 카드로 바꾸고 이름·카테고리 칩(누르면 종전처럼
  6종 변경)·주소를 사진 위에 얹었다. 헤더 제목은 사진을 지나 스크롤하면 나타난다(이름 중복 방지,
  `Animated.ScrollView` + opacity). 영업 상태·길찾기·기록·사진/메모는 그대로.
- **지도 시트** `HomeScreen`: 펼친 카드(`PinPreviewCard`)·지도에서 바로 연 카드(`MapSymbolCard`)에
  같은 사진 오버레이를 넣고, 펼친 동안 헤더 글자는 `접기` 알약으로 바꿨다. 사진 장 수 배지는
  오버레이와 겹치지 않게 오른쪽 위로 옮겼다.
- **저장 확인** `ShareConfirmScreen`: 저장 전에는 공유한 게시물 사진, 저장 뒤에는 내 사진 →
  구글 매장 사진 순으로 사진 카드를 보여 주고 이름·카테고리·주소를 얹었다.
- **유지**: `VenuePhoto` 에 `height`·`overlay` 만 추가했고 `사진: 작성자 · Google` 출처 줄과
  `photo_uri` 링크 규칙(`author_uri` 오용 금지)은 그대로. `AppImage` 의 `/api/photos/` 비캐시도 그대로.
- 테스트: typecheck · 671 · handoff-config 12 · native-plugin 24 통과, `expo export --platform ios` 성공.

# 2026-12-08 인수인계 (1안 아이콘 · 노란 60fps 스플래시 · 사진 캐시·해상도)

- **에셋**: 1안 땅콩(`peanut-icon-refined-v1`)에서 바깥 흰 배경만 지운 투명 PNG
  `mobile/assets/peanut-character.png`(1000px)를 만들고 `icon.png`(1024·흰 바탕 720px),
  `adaptive-icon.png`(전경 640px), `splash-icon.png`(크림 원 1024 + 땅콩 768), `favicon.png` 교체.
- **첫 화면**: 노란 바탕 `#FFCF48` + 크림 원 210 + 땅콩 158 → 로그인 히어로(땅콩 112,
  안전영역+40)로 내려앉으며 바탕이 순백으로. 네이티브 스플래시도 같은 바탕색·같은 원 크기
  (`imageWidth: 210`)라 첫 프레임이 어긋나지 않는다. 이미 로그인된 사람은 톡 튄 뒤 지도로 페이드.
- **로그인**: 배지(링크로 담는 맛집 지도) → 땅콩 → `링크만 공유하면 지도에 쏙 저장돼요` →
  카카오/네이버/Apple/Google → 둘러보기(글자 링크). 등장은 마스터 시계 하나(stagger 80ms).
  두 화면이 `components/splash/peanutSplashArt.ts` 치수를 같이 본다.
- **Lottie 제거**: `peanut-mascot.json`·`PeanutLottie.tsx`·`lottie-react-native` 삭제.
- **사진**: 모든 사진 화면을 `AppImage`(expo-image, memory-disk)로, 매장 사진도 expo-image.
  `PHOTO_LIST_WIDTH=300`(목록·카드·핀) / `PHOTO_DETAIL_WIDTH=900`(상세·크게 보기).
- **사진 캐시(개인정보)**: 인증·공유 서명이 필요한 사진(`/api/photos/`)은 `cachePolicy="none"`으로
  캐시하지 않고, 로그아웃·계정 삭제·세션 만료(401) 때 `clearPhotoCaches()`로 메모리·디스크를 비운다.
- **매장 사진 출처**: 서버가 내려 주는 작성자(`attribution`)·사진 페이지를 사진 아래 한 줄로
  붙이고, 누르면 구글 사진 페이지가 열린다. 서버가 못 주면 `사진: Google`만 남긴다.
- **로그인 문구**: `링크를 공유하고, 장소를 확인해 저장해요`(공유만으로 핀이 생기지 않는 흐름).
- 테스트: 모바일·네이티브 플러그인·handoff-config 전부 통과,
  `expo export --platform ios` 성공. 운영 배포·TestFlight 빌드 없음.

# 2026-12-08 인수인계 (속도 최적화 · 안드로이드 배경 위치 제거 · 예전 알림 정리)

서우 님 승인(실서버 병목 진단 REPORT 기준)으로 서버 최적화(`main` PR #76, 실서버 반영)와
앱 속도·권한 정리를 `handoff/pickle-20261205`에 반영했다.

- **세션 확인**: `services/session.ts` 상한 2초 → **8초**(App 의 2.5초 폴백도 10초로).
  실서버 `/api/auth/me`가 4.4초일 때 매 실행마다 끊기고 "지연" 안내가 뜨던 것을 없앤다.
- **리렌더 감소**: `HomeScreen`을 `memo`로 내보내고, App 이 넘기는 함수 10개를 `useCallback`으로
  고정, `usePlaces`가 같은 결과 객체를 돌려주게 했다. `revision`마다 `/api/meta`를 다시 받던 것도
  제거(장소 수는 목록에서 계산). 지도 idle 개수 요청은 디바운스 650→900ms, 화면이 안 보일 때 스킵.
- **안드로이드 권한**: `ACCESS_BACKGROUND_LOCATION`을 `blockedPermissions`에 넣어 어떤 라이브러리가
  요청해도 최종 매니페스트에서 제거(`tools:node="remove"`). `expo prebuild --platform android`로
  생성한 `AndroidManifest.xml`에 배경 위치 선언이 없고 `ACCESS_FINE/COARSE_LOCATION`만 있음을 확인.
  prebuild 산출물(`android/`)은 커밋하지 않았다.
- **업데이트 사용자 정리**: `services/legacyCleanup.ts`(순수) + `legacyCleanupNative.ts`(기기 연결).
  첫 실행에서 예전 지오펜스 태스크(`pinmap-nearby-geofence`)·백그라운드 위치 갱신·지오펜스 대상
  저장값·`smart:*` 스마트 알림·`smart-reminders` 채널만 정리한다. **분석 결과 알림
  (`place-analysis-*`)·`place-analysis-results` 채널은 절대 건드리지 않는다.** 마커로 한 번만,
  실패하면 다음 실행에서 다시 시도.
- **테스트**: 모바일 658건(레거시 정리 8건·세션 상한 1건 추가), handoff-config 12, 네이티브 24,
  `tsc --noEmit`, `expo export --platform ios` 통과. 운영 배포·TestFlight 는 GitHub Actions
  결제 한도 문제로 이번에 시작하지 못했다(별도 보고).

# 2026-12-08 인수인계 (UI·오류 전수 점검 24건)

서우 님 요청("유아이랑 오류가 엄청 많은거같아 50개 오류 뽑아서 검토하고 수정해")으로
`handoff/pickle-20261205`(e355d20)를 점검·수정했다. 근거가 확인된 24건을 고쳤다.

- **빌드/설정**: 삭제된 `partyBack.test.ts` 참조 제거(`npm test` exit 1 이던 것),
  iOS 영어 권한 문구 4개(Always·Face ID·Full Accuracy·Motion) 삭제, Android `ACCESS_BACKGROUND_LOCATION` 제거.
- **단순화 후유증**: 죽은 '이 사람 지도 따라가기'와 '둘러보기' 안내 삭제(서버 API 유지),
  '저장 탭'→'폴더' 탭 문구, `viewState` 탭 타입 home/saved, 위젯 `pinmap://add`·`pinmap://p` 처리 복원,
  뺀 파티·추천 초대 링크는 한 줄 안내.
- **기능**: 공유 링크 `includeVisits` 스테일 클로저, 계정 통계 무한 스피너(+다시 불러오기),
  스낵바가 하단 탭 바를 덮던 것, 여러 건 삭제 되돌리기(Map), 다중 선택 잔존·마지막 줄 가림,
  지도 중심 검색 기준, 폴더 만들기 취소·링크 붙여넣기, 0곳 태그 칩, 검색 연타, 지도 컨트롤 여백.
- **UI**: 44px 미만 터치 8곳, '광고 영역' 자리표시자, 폴더 없음 CTA, 폴더 보드 공유 입구, 밝기 줄 중복.
- **테스트**: 모바일 649건(회귀 8건 추가), handoff-config 12(권한 계약 3건), 네이티브 24, `expo export ios` 통과.
  운영 배포·TestFlight/EAS 없음. 상세 목록·제외 이유: 워크스페이스 `drafts/ttangkong-50-bugs-2026-12-08.md`.

# 2026-12-07 인수인계 (쏙핀식 단순화 — 핵심 4종 + 광고·계정만)

서우 님 확정: 링크·검색 저장 / 내 지도 / 폴더·공동 초대 / 다녀왔어요 네 가지와
광고·4,900원 인앱결제·로그인만 남긴다. `handoff/pickle-20261205` 기준.

- **뺀 화면**: PartyScreen, ExploreScreen, RankingScreen, RecommendationScreen(추천코드·7일 패스),
  RoutePlannerScreen(AI 코스·동선), CaptureBatchScreen, RecapScreen, ThemeScreen, ReminderSettingsScreen(주변 행사·근처 알림).
- **뺀 진입점**: 저장 탭의 동선/AI 코스/함께 고르기/캡처, 지도 시트의 함께·둘러보기, 주변 행사 칩,
  검색 알약의 설정 톱니(내 정보 탭으로 이동), 설정의 추천코드·나의 기록, 파티·추천 초대 딥링크.
- **하단 탭 4칸**: 지도 · 폴더 · 담기(가운데 강조) · 내 정보. 저장 탭 이름을 '폴더'로 바꾸고 폴더 보드를 첫 화면에 둔다.
- **정리한 코드**: 위젯 스냅숏·라이브 활동 JS 삭제, 공유 확장 대기 큐는 `services/shareQueue.ts`로 분리,
  `utils/{party,partyBack,calendar,routePlan,captureBatch,captureClose,captureRetry,widgetSnapshot,liveActivityPlan}`,
  `services/{nearbyReminder,nearbyReminderNative,smartReminderNative,visitReminderNative,notificationPermission,pendingInvite}` 삭제.
- **권한**: 근처 지오펜스 알림을 걷어 내 iOS/Android 배경 위치(Always)를 끄고, 지도 '내 위치'용 사용 중 권한만 남긴다.
- **남긴 것**: 2주 넘게 안 간 곳 앱 내 카드(기기 알림 없음), 이 주변 저장, 다녀왔어요 도장·사진·메모, 공유 지도·폴더 초대.
- **테스트**: 모바일 642건(삭제 화면 검사 정리 + `simplifiedNav.test.ts` 계약 검사 추가), handoff-config 10, 네이티브 플러그인 24,
  `expo export --platform ios` 통과. 서버·배포·TestFlight/EAS는 건드리지 않았다.
