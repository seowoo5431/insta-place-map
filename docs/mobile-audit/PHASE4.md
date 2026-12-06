# 4단계 — 네이티브·고품질 마감 (10개)

기준: `drafts/ttangkong-audit/2026-12-06-consumer-ux-audit.md` 4단계 항목.
브랜치: `handoff/pickle-20261205` · Expo SDK 58 / RN 0.88 · iOS·Android 공통 JS.

| # | 항목 | 구현 | 확인 |
|---|---|---|---|
| 31 | 이미지 페이드·자리표시자 | `components/AppImage.tsx`(`expo-image`, 디스크 캐시·`recyclingKey`·180ms 전환), `utils/imagePlaceholder.ts`(id→옅은 색). `PlaceCard`·`HomeScreen`·`PhotoMemoField`·`PhotoViewer`가 사용. 서버가 `blurhash`를 주면 그대로 넘김 | `imagePlaceholder.test.ts`, `phase4Ux.test.ts` |
| 33 | 마커 재생성·뷰포트 컬링·목록 가상화 | `utils/mapCluster.ts`의 `cullPins`(화면+12% 여백), `pinMarkerKey`(id·줌 단계·색 데이터만, 선택 상태 제외), `memo` 마커. 홈 시트 목록은 `FlatList`(initialNumToRender 6, windowSize 7) | `mapCluster.test.ts` |
| 34 | 화면 폭 기반 클러스터 | `clusterPins`가 `longitudeDelta`+화면 px를 받아 두 축의 m/px로 44px 안을 묶음(화면 크기 없으면 예전 반경) | `mapCluster.test.ts` |
| 37 | 전환·스와이프 손맛 | `ScreenEnter`: 210ms bezier·0.992→1 스케일·18px push. `EdgeSwipeBack`: 손가락 추적(기존)+놓는 속도 반영+이동 거리 비례 그림자·모서리(JS 드라이버 분리) | `transition.test.ts`, `swipeBack.test.ts` |
| 40 | 지도 첫 로딩 | `components/MapSkeleton.tsx`: 지도 격자·도로·얇은 진행, `onInitialized` 전까지 표시(10초 안전장치). 캐릭터 없음(스플래시 전용 원칙) | `phase4Ux.test.ts` |
| 41 | 다이나믹 타입 | `theme/typeScale.ts` 상한(본문 1.6·제목 1.3·칩 1.2), `components/AppText.tsx` 기본 적용, 탭·칩·버튼은 `kind="tight"`. 화면 텍스트는 `AppText`로 교체 | `typeScale.test.ts`, `phase4Ux.test.ts` |
| 42 | 전체화면 사진 보기 | `components/PhotoViewer.tsx`: 좌우 스와이프·핀치(최대 3배)·더블 탭 2.5배·아래로 밀어 닫기·공유. 장소 사진과 방문 사진 모두(`PhotoMemoField`), 지도 카드 갤러리(`HomeScreen`) | `photoViewer.test.ts` |
| 43 | 야간 모드 | `theme/dark.ts`(역할 이름 동일), `services/themePreference.ts`(자동/밝게/어둡게), `hooks/useTheme.tsx`(기기 다크 모드+저장), 설정 화면 3택, `userInterfaceStyle: 'automatic'`(+`expo-system-ui`). 앱·전 화면·공용 부품 스타일을 `makeStyles(colors)`로 전환 | `dark.test.ts`, `themePreference.test.ts` |
| 52 | 위젯·퀵캡처 | `utils/widgetSnapshot.ts`(최근 4곳·개수, 개인정보 최소), `services/widgetBridge.ts`(AsyncStorage+`TtangkongWidget` no-op), 딥링크 `pinmap://add`·`pinmap://capture`(`utils/quickCapture.ts`, App 연결). iOS 플러그인(App Group·AppWidget 원본), Android 위젯 원본 | `widgetSnapshot.test.ts`, `quickCapture.test.ts` |
| 53 | 라이브 활동 | `utils/liveActivityPlan.ts`(코스·파티 계획), `services/liveActivity.ts`(ActivityKit 다리, 미지원 시 안내), 코스 화면·파티 화면 버튼. iOS 확장 원본 + 로컬 모듈 | `liveActivityPlan.test.ts` |
| 21 | 스토리 이미지 공유 | `services/shareFile.ts`: 서버 카드 PNG를 `expo-file-system`으로 받아 `expo-sharing`으로 공유. 모듈이 없으면 기존 인스타 스킴·링크 공유로 폴백 | `phase4Ux.test.ts` |

## 네이티브 준비물(빌드에 영향 없음)

- `plugins/ttangkong-native/withTtangkongNative.cjs`: iOS App Group + `NSSupportsLiveActivities`.
  `npx expo prebuild`에서 entitlements·Info.plist 반영 확인.
- `modules/ttangkong-widget/`(로컬 Expo 모듈, iOS Swift): App Group에 위젯 JSON 쓰기,
  ActivityKit 시작/갱신/종료. Expo Go·Android에서는 `requireOptionalNativeModule`이 null이라 no-op.
- `plugins/ttangkong-native/ios/*.swift`, `android/*.kt`: 위젯·라이브 활동 확장 원본과 붙이는 순서(`README.md`).
  Xcode 타깃 추가는 TestFlight 빌드 때 한 번 수동으로 한다(pbxproj 자동 수정은 빌드 위험이 커서 하지 않음).

## 검증

- `cd mobile && npm run check` → tsc 0, 테스트 673 passed
- `npm run test:native-plugin` → 3 passed
- `npx expo config --type public` → 통과
- `npx expo prebuild --platform ios|android --no-install` → 둘 다 성공(iOS entitlements·Info.plist 확인)
- `npx expo export --platform ios|android` → 번들 성공
- 서버 변경 없음(테스트·API 무변경)
