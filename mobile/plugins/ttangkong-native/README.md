# 땅콩 위젯·라이브 활동 준비물 (#52 · #53)

이 폴더는 **TestFlight 빌드에서 한 번만 Xcode 로 붙이는 네이티브 원본**입니다.
Expo Go·개발 클라이언트 빌드에는 아무 영향이 없고, 지금 배포되는 앱도 그대로 동작합니다.

## 지금 빌드에 이미 들어 있는 것

- `app.config.ts` 의 `withTtangkongNative` 플러그인
  - iOS App Group `group.com.seowoo.pinmap` (공유 확장과 같은 그룹)
  - `Info.plist` 의 `NSSupportsLiveActivities = true`
- JS 다리
  - `src/services/widgetBridge.ts` — 계정별 스냅숏을 AsyncStorage + `TtangkongWidget` 모듈(App Group)에 기록.
    모듈이 없으면 조용히 저장만 한다.
  - `src/services/liveActivity.ts` — `TtangkongLiveActivity` 모듈로 시작/갱신/종료. 없으면 `unsupported`.
  - `src/utils/quickCapture.ts` — 위젯이 여는 `pinmap://add` · `pinmap://capture`.
- 로컬 Expo 모듈 `modules/ttangkong-widget/` (Swift, iOS)
  - `TtangkongWidgetModule` — App Group UserDefaults 에 JSON 쓰기/지우기, `WidgetCenter.reloadAllTimelines()`.
  - `TtangkongLiveActivityModule` — ActivityKit 시작/갱신/종료.

## TestFlight 빌드 때 남은 한 단계 (Xcode)

1. `npx expo prebuild --platform ios` 로 `ios/` 를 만든 뒤 Xcode 에서 `ios/*.xcworkspace` 를 연다.
2. **File → New → Target → Widget Extension**, 이름 `TtangkongWidget`, "Include Live Activity" 체크.
3. 타깃의 `Info.plist` 를 이 폴더의 `ios/Info.plist` 내용으로 바꾸고, `__APP_GROUP__` 를 실제 그룹으로 바꾼다.
4. `ios/TtangkongWidget.swift` · `ios/TtangkongLiveActivity.swift` 를 타깃 Sources 에 추가한다.
5. 두 타깃(앱·확장)의 **Signing & Capabilities → App Groups** 에 `group.com.seowoo.pinmap` 을 함께 켠다.
6. 확장의 Bundle Identifier 는 `com.seowoo.pinmap.TtangkongWidget`, Deployment Target 은 iOS 16.2 이상.
7. 빌드 후: 앱에서 장소를 하나 저장하고 홈 화면에 위젯을 추가해 이름이 보이는지 확인한다.
   코스·파티 화면의 "잠금화면에 띄우기"를 눌러 라이브 활동이 뜨는지 확인한다.

> 타깃 추가를 config plugin 코드로 자동화하면 pbxproj 를 직접 고쳐야 해서, 빌드가 깨질 위험을
> 만들지 않으려고 지금은 원본만 준비해 두었습니다. 위 순서는 한 번만 하면 됩니다.

## Android

Android 는 App Widget(홈 화면)과 Live Update 가 별도 구현입니다. 원본은 `android/` 에 있습니다.

1. `TtangkongWidgetProvider.kt` 를 `android/app/src/main/java/<패키지>/widget/` 에 넣는다.
2. `res/xml/ttangkong_widget_info.xml`, `res/layout/ttangkong_widget.xml` 을 같은 이름으로 넣는다.
3. `AndroidManifest.xml` 의 `<application>` 안에 receiver 를 추가한다(파일 주석 참고).

지금 앱은 Android 에서 위젯·라이브 활동을 **조용히 건너뛴다**(`unsupported`). 저장·알림은 그대로 동작한다.
