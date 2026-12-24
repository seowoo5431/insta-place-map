import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * 땅콩 iOS/Android 앱 설정.
 *
 * - iOS: Share Extension(expo-share-intent) + App Group 으로 인스타 공유를 받는다.
 * - Android: 같은 플러그인의 ACTION_SEND 인텐트로 갤럭시 등에서도 동일하게 동작한다.
 *   (Android 는 App Group 대신 인텐트 extra 로 데이터를 넘기므로 별도 그룹 설정이 없다.)
 *
 * API 주소는 빌드 시 환경변수로 바꾼다.
 *   - EAS Build: `eas.json` 의 프로필 `env.EXPO_PUBLIC_API_BASE_URL`(TestFlight·내부 배포 공통).
 *   - 로컬: `PINMAP_API_URL=http://<PC의 LAN IP>:8000 npx expo run:ios --device`
 */
const APP_GROUP_IDENTIFIER = 'group.com.seowoo.pinmap';
const IOS_BUNDLE_ID = 'com.seowoo.pinmap';
// 로컬 인계 빌드는 기존 설치 앱·운영 OTA와 분리한다.
const reviewBuild = process.env.PINMAP_REVIEW_BUILD === 'true';
const ANDROID_PACKAGE = reviewBuild ? 'com.seowoo.pinmap.review' : 'com.seowoo.pinmap';
const SHARE_EXTENSION_NAME = 'PinmapShareExtension';
// 공유 시트·설정에 보이는 이름(타깃 이름은 그대로 둔다).
const SHARE_EXTENSION_DISPLAY_NAME = '땅콩';

// iOS 빌드 번호.
// 예전에는 `buildNumber: '1'` 고정 + `eas.json appVersionSource: "remote"` 라서 앱만 19로
// 올라가고 공유 확장은 1에 남았다 → TestFlight 가 `CFBundleVersion Mismatch` 로 반려.
// 이제는 빌드할 때마다 하나의 값(CI 실행 번호)을 정해 앱과 확장에 **같이** 쓴다.
// 수동으로 정하려면 `PINMAP_IOS_BUILD_NUMBER` 를 준다. 로컬 prebuild 는 1로 남는다.
const runNumber = Number.parseInt(String(process.env.GITHUB_RUN_NUMBER || '').trim(), 10);
// 재실행(re-run)은 GITHUB_RUN_NUMBER 가 같고 ATTEMPT 만 올라간다. 시도 번호까지 넣어
// 같은 실행 번호로 다시 돌려도 CFBundleVersion 이 겹치지 않게 한다(2차 점검 B2).
const runAttempt = Number.parseInt(String(process.env.GITHUB_RUN_ATTEMPT || '').trim(), 10);
const IOS_BUILD_NUMBER =
  envText('PINMAP_IOS_BUILD_NUMBER') ??
  // 1000 + 실행 번호×10 + 시도 번호: 이미 올라간 빌드(19)보다 항상 크고, 실행·재실행마다 다르다.
  (Number.isFinite(runNumber) && runNumber > 0
    ? String(1000 + runNumber * 10 + (Number.isFinite(runAttempt) && runAttempt > 0 ? runAttempt : 0))
    : '1');

// Android versionCode.
// Play 는 같은 versionCode 를 두 번 받지 않는다. iOS 와 같은 실행 번호로 빌드마다 하나 올린다.
// (예전 `versionCode: 2` 고정이라 두 번째 Android 업로드가 거부됐다 — 7차 점검 ④)
// 수동으로 정하려면 `PINMAP_ANDROID_VERSION_CODE`, 로컬 prebuild 기본값은 기존과 같은 2다.
const ANDROID_VERSION_CODE =
  Number.parseInt(envText('PINMAP_ANDROID_VERSION_CODE') ?? '', 10) ||
  (Number.isFinite(runNumber) && runNumber > 0
    ? 1000 + runNumber * 10 + (Number.isFinite(runAttempt) && runAttempt > 0 ? runAttempt : 0)
    : 2);

// EAS 프로필의 EXPO_PUBLIC_API_BASE_URL 을 우선 쓰고, 없으면 예전 PINMAP_API_URL 을 쓴다.
const apiBaseUrl =
  (process.env.EXPO_PUBLIC_API_BASE_URL ?? process.env.PINMAP_API_URL)?.trim().replace(/\/+$/, '') ||
  undefined;

// `eas init` 이 만들어 준 EAS 프로젝트 ID(@seowoo5431/pinmap).
// 동적 설정(app.config.ts)은 `eas init` 이 자동으로 못 채우므로 기본값으로 둔다.
const DEFAULT_EAS_PROJECT_ID = 'e5744632-22a6-4709-a5e8-55562de0af1d';
const easProjectIdFromEnv = process.env.EAS_PROJECT_ID?.trim() || undefined;

// OTA 는 기본 켜짐. 심사 대응용으로 잠시 끄려면 PINMAP_UPDATES_DISABLED=true 로 빌드한다.
const updatesEnabled = !reviewBuild && process.env.PINMAP_UPDATES_DISABLED !== 'true';

// '광고 제거(4,900원)' 유료 판매 노출. 무료 출시 빌드에서는 **꺼진 것이 기본**이다.
// (사업자등록증 미제출로 유료 결제가 막혀 있어, 구매 버튼이 죽은 버튼으로 보이면 App Store 리젝 사유다.)
// 켜려면 PINMAP_AD_FREE_SALE=on 으로 빌드한다.
const AD_FREE_SALE_ENABLED = ['on', 'true', '1'].includes((envText('PINMAP_AD_FREE_SALE') ?? '').toLowerCase());

// --------------------------------------------------------------------------- #
// 소셜 로그인(카카오·네이버·구글) — 앱에 들어가는 **공개** 클라이언트 id 만 쓴다.
// 시크릿(카카오 Client Secret, 네이버 Client Secret)은 서버 env 에만 둔다.
// --------------------------------------------------------------------------- #
function envText(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

const authCallbackBase = 'https://pinmap-api.onrender.com/api/auth';

// --------------------------------------------------------------------------- #
// 수익화(AdMob) — 앱에 들어가는 **공개** ID 만 쓴다. 비어 있으면 Google 공식 테스트 ID 로 폴백해
// 네이티브 빌드가 절대 깨지지 않게 한다(테스트 ID 로는 수익이 발생하지 않는다).
// --------------------------------------------------------------------------- #
const ADMOB_TEST_APP_ID_IOS = 'ca-app-pub-3940256099942544~1458002511';
const ADMOB_TEST_APP_ID_ANDROID = 'ca-app-pub-3940256099942544~3347511713';
const admobIosAppId = envText('EXPO_PUBLIC_ADMOB_IOS_APP_ID') ?? ADMOB_TEST_APP_ID_IOS;
const admobAndroidAppId = envText('EXPO_PUBLIC_ADMOB_ANDROID_APP_ID') ?? ADMOB_TEST_APP_ID_ANDROID;
const admobUnits = {
  bannerIos: envText('EXPO_PUBLIC_ADMOB_BANNER_IOS_UNIT_ID'),
  bannerAndroid: envText('EXPO_PUBLIC_ADMOB_BANNER_ANDROID_UNIT_ID'),
  rewardedIos: envText('EXPO_PUBLIC_ADMOB_REWARDED_IOS_UNIT_ID'),
  rewardedAndroid: envText('EXPO_PUBLIC_ADMOB_REWARDED_ANDROID_UNIT_ID'),
};

const socialLoginExtra = {
  // 카카오 REST API 키(앱 번들·인가 URL 의 client_id 로 쓰는 공개 값).
  kakaoClientId: envText('EXPO_PUBLIC_KAKAO_CLIENT_ID'),
  // 네이버 개발자센터의 Client ID.
  naverClientId: envText('EXPO_PUBLIC_NAVER_CLIENT_ID'),
  // Google Cloud 의 iOS/웹 OAuth 클라이언트 ID.
  googleClientId: envText('EXPO_PUBLIC_GOOGLE_CLIENT_ID'),
  // 실서버 콜백이 기본이다. 로그인 제공자 콘솔에 다른 주소를 등록했다면 재정의한다.
  kakaoRedirectUri: envText('EXPO_PUBLIC_KAKAO_REDIRECT_URI') ?? `${authCallbackBase}/kakao/callback`,
  naverRedirectUri: envText('EXPO_PUBLIC_NAVER_REDIRECT_URI') ?? `${authCallbackBase}/naver/callback`,
  googleRedirectUri: envText('EXPO_PUBLIC_GOOGLE_REDIRECT_URI') ?? `${authCallbackBase}/google/callback`,
};

/**
 * EAS 프로젝트 ID. `EAS_PROJECT_ID` 환경변수 → `extra.eas.projectId` → 기본값(@seowoo5431/pinmap) 순으로 쓴다.
 */
function resolveEasProjectId(config: Partial<ExpoConfig>): string | undefined {
  const fromExtra = (config.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  const fromConfig = typeof fromExtra === 'string' && fromExtra.trim() ? fromExtra.trim() : undefined;
  return easProjectIdFromEnv ?? fromConfig ?? DEFAULT_EAS_PROJECT_ID;
}

/** OTA 업데이트 주소(`https://u.expo.dev/<projectId>`). 프로젝트 ID 가 없으면 undefined(OTA 꺼짐과 같음). */
function resolveUpdatesUrl(config: Partial<ExpoConfig>): string | undefined {
  const projectId = resolveEasProjectId(config);
  return projectId ? `https://u.expo.dev/${projectId}` : undefined;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  // Maps의 공개 클라이언트 ID다. 네이버 로그인 클라이언트 ID와 별개다.
  const naverMapClientId = envText('EXPO_PUBLIC_NAVER_MAP_CLIENT_ID');
  return ({
  ...config,
  name: reviewBuild ? '땅콩 개발검증' : '땅콩',
  slug: reviewBuild ? 'pinmap-review' : 'pinmap',
  version: '0.2.0',
  scheme: 'pinmap',
  orientation: 'portrait',
  // 밝기(#43): 기본은 **항상 흰 화면**이고, 어둡게/자동은 앱 설정에서 고른다(2026-12-07).
  // 네이티브 레이어(키보드·알림·스위치)는 ThemeProvider 가 Appearance.setColorScheme 으로 맞춘다.
  // 여기서 'automatic' 으로 두면 폰 다크 모드일 때 JS 는 흰데 네이티브만 까매졌다(2026-12-11 A-1).
  userInterfaceStyle: 'light',
  // 첫 프레임·모달 전환 뒤에 비치는 루트 윈도 바탕도 흰색으로 고정한다(A-2).
  backgroundColor: '#FFFFFF',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: IOS_BUNDLE_ID,
    supportsTablet: false,
    buildNumber: IOS_BUILD_NUMBER,
    // Sign in with Apple (issue #4): App Store 4.8 — 다른 로그인을 두면 Apple 로그인이 필수다.
    usesAppleSignIn: true,
    // 프라이버시 매니페스트(App Store `ITMS-91053`). 앱 코드가 App Group 의
    // `UserDefaults(suiteName:)`(위젯·퀵캡처 저장소)를 쓰므로 UserDefaults 사유(CA92.1)를 선언한다.
    // Expo 가 prebuild 때 `ios/<프로젝트명>/PrivacyInfo.xcprivacy` 로 만들고 리소스에 넣는다.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [],
      NSPrivacyAccessedAPITypes: [
        {
          NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        },
      ],
    },
    infoPlist: {
      // 앱 이름·권한 문구는 한국어로 고정한다.
      CFBundleAllowMixedLocalizations: true,
      CFBundleDisplayName: '땅콩',
      ITSAppUsesNonExemptEncryption: false,
      LSApplicationQueriesSchemes: ['instagram', 'instagram-stories', 'kakaomap', 'nmap', 'tmap'],
      // 지도에서 내 위치를 보여 주고 '이 주변 저장'을 찾을 때만 쓰는 권한 문구.
      // 좌표는 주변 검색 요청에만 실리고 서버는 저장하지 않는다.
      NSLocationWhenInUseUsageDescription:
        '지도에서 내 위치를 보여 주고 주변 장소를 찾을 때 위치를 사용해요. 서버에는 저장하지 않아요.',
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    versionCode: ANDROID_VERSION_CODE,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      // 빼꼼 땅콩 아이콘은 순백 배경 위에 얹는다(아이콘 자체도 흰 바탕).
      backgroundColor: '#FFFFFF',
    },
    permissions: [
      'INTERNET',
      // 앱을 쓰는 동안의 위치만 쓴다(지도 내 위치·이 주변 저장). 배경 위치는 쓰지 않는다.
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      // Android 13+ 알림 권한(공유 분석 결과 알림).
      'POST_NOTIFICATIONS',
    ],
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      // 배경 위치는 쓰지 않는다(지도 '내 위치'는 사용 중 권한). 라이브러리가 요청해도 APK 에
      // 들어가지 않게 막아, 매니페스트에 ACCESS_BACKGROUND_LOCATION 이 남지 않도록 한다.
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      // 앱에 '다른 앱 위에 표시' 기능이 없다. Expo 기본 템플릿이 넣는 민감 권한이라 뺀다(4차 점검 #3).
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
    intentFilters: [
      {
        // 딥링크: pinmap://share?url=…&text=… 로도 초안 화면을 열 수 있게 한다.
        action: 'VIEW',
        data: [{ scheme: 'pinmap' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  // OTA(Expo Updates): TestFlight·내부 배포 빌드를 다시 심사받지 않고 JS 번들만 갱신한다.
  updates: {
    enabled: updatesEnabled,
    checkAutomatically: 'ON_LOAD',
    // 0 = 시작할 때는 저장된 번들로 바로 뜨고, 새 번들은 백그라운드에서 받아 다음 실행에 쓴다.
    fallbackToCacheTimeout: 0,
    // `eas init`(또는 EAS_PROJECT_ID) 뒤에 채워진다. 비어 있으면 OTA 는 꺼진 것과 같다.
    url: resolveUpdatesUrl(config),
  },
  // runtimeVersion 정책이 appVersion 이라 version이 같으면 같은 채널의 업데이트를 받는다.
  // 네이티브 코드·권한·SDK 가 바뀌는 변경은 version 을 올려 새 빌드를 내야 한다(그때부터 다른 runtime).
  runtimeVersion: { policy: 'appVersion' },
  plugins: [
    ['expo-dev-client', { launchMode: 'most-recent' }],
    [
      // 첫 화면(네이티브 스플래시): 앱 아이콘과 같은 순백 바탕. 그림(캐릭터)은 넣지 않는다
      // (2026-12-14 서우 님 요청). JS 의 SplashIntro 가 같은 바탕색으로 시작해 첫 프레임이 번쩍이지 않는다.
      'expo-splash-screen',
      {
        backgroundColor: '#FFFFFF',
      },
    ],
    // 2026-12-23 성능: Pretendard 세 굵기를 **네이티브 앱 번들에 심는다**(Info.plist UIAppFonts·Android assets/fonts).
    // 예전에는 JS 가 시작된 뒤 expo-font `useFonts` 로 4.7MB 를 읽어야 첫 글자가 그려져, 그동안 흰 화면(스플래시)이
    // 멈춰 있었다. 네이티브에 심으면 첫 프레임부터 바로 Pretendard 로 그린다(런타임 로딩 0).
    // 파일의 PostScript 이름(Pretendard-Regular·Medium·Bold)이 앱의 fontFamily 이름과 같다.
    [
      'expo-font',
      {
        fonts: [
          './assets/fonts/Pretendard-Regular.otf',
          './assets/fonts/Pretendard-Medium.otf',
          './assets/fonts/Pretendard-Bold.otf',
        ],
      },
    ],
    './plugins/analysis-background/withAnalysisBackground.cjs',
    // Android 11+ 패키지 가시성: 카카오맵·네이버지도·티맵·인스타 스킴을 `<queries>` 에 넣는다(4차 점검 #4).
    './plugins/android-queries/withAndroidQueries.cjs',
    ['expo-build-properties', { android: { extraMavenRepos: ['https://repository.map.naver.com/archive/maven'] } }],
    ...(naverMapClientId ? [['@mj-studio/react-native-naver-map', { client_id: naverMapClientId }] as [string, object]] : []),
    // 로그인 세션은 키체인(iOS)·암호화 저장소(Android)에 둔다(issue #4).
    // 생체인증으로 잠그지 않으므로 Face ID 문구는 넣지 않는다(영어 기본문구 방지).
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-apple-authentication',
    [
      'expo-location',
      {
        // 지도에서 내 위치를 보여 주고 '이 주변 저장'을 찾을 때만 쓴다.
        // 근처 지오펜스 알림을 걷어 내(2026-12-07 단순화) **배경 위치는 쓰지 않는다**.
        locationWhenInUsePermission:
          '지도에서 내 위치를 보여 주고 주변 장소를 찾을 때 위치를 사용해요. 서버에는 저장하지 않아요.',
        // 배경 위치를 쓰지 않으므로 Always 계열 문구는 넣지 않는다. `false`는 키 자체를 지운다.
        // (값을 비워 두면 플러그인이 영어 기본문구 "Allow … to access your location"을 넣는다.)
        locationAlwaysPermission: false,
        locationAlwaysAndWhenInUsePermission: false,
        // 정확도 전체(Full Accuracy) 요청과 모션 활동을 쓰지 않는다 → 영어 기본문구 키 삭제.
        locationFullAccuracyPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    'expo-notifications',
    // 수익화: 광고 제거 인앱결제(StoreKit 2 / Play Billing) Expo 모듈.
    'expo-iap',
    [
      // 수익화: AdMob 배너·보상형 광고. App ID 는 광고를 요청하는 앱 식별자다(비밀값 아님).
      'react-native-google-mobile-ads',
      {
        iosAppId: admobIosAppId,
        androidAppId: admobAndroidAppId,
      },
    ],
    [
      // 장소 사진(핀맵 보완): 앨범에서 고른 사진을 장소에 붙인다. 카메라·마이크는 쓰지 않는다.
      'expo-image-picker',
      {
        photosPermission: '저장한 장소에 음식·분위기 사진을 붙이기 위해 사진첩을 열어요. 장소에 올린 사진은 서버에 저장되고, 그 장소를 공유한 지도·폴더·파티·공유 페이지에서 함께 보여요. 방문 기록 사진은 나만 볼 수 있어요.',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    [
      // 사진 페이드·캐시(#31). 네이티브 모듈은 Expo Go 에도 들어 있어 지금 배포로 동작한다.
      'expo-image',
    ],
    // 서버가 그린 카드·사진을 기기 파일로 받아 공유한다(#21·#42). 모듈이 없으면 링크 공유로 물러선다.
    'expo-sharing',
    [
      // 위젯·라이브 활동 준비(#52·#53): App Group + 라이브 활동 선언.
      './plugins/ttangkong-native/withTtangkongNative.cjs',
      { appGroup: APP_GROUP_IDENTIFIER },
    ],
    ['./plugins/ios-share/withIosShare.cjs', {
      extensionName: SHARE_EXTENSION_NAME,
      displayName: SHARE_EXTENSION_DISPLAY_NAME,
      appGroup: APP_GROUP_IDENTIFIER,
      apiBaseUrl: apiBaseUrl ?? 'https://pinmap-api.onrender.com',
    }],
    // 순서 중요: config plugin mod 는 배열 **역순**으로 실행된다. 아래 expo-share-intent 가
    // 확장 타깃을 먼저 만들고, 위 withIosShare 가 마지막에 공유 화면·표시 이름·빌드 번호를
    // 덮어쓴다(덮어쓰기에 실패하면 withIosShare 가 빌드를 세운다). 순서를 바꾸지 말 것.
    [
      'expo-share-intent',
      {
        // 공유 시트에서 받는 유형: URL 1개 + 일반 텍스트(인스타 캡션)만.
        iosActivationRules: {
          NSExtensionActivationSupportsWebURLWithMaxCount: 1,
          // Safari·인스타 인앱 브라우저의 "웹페이지 공유"는 링크 + og 메타를 함께 준다.
          NSExtensionActivationSupportsWebPageWithMaxCount: 1,
          NSExtensionActivationSupportsText: true,
        },
        iosShareExtensionName: SHARE_EXTENSION_NAME,
        iosAppGroupIdentifier: APP_GROUP_IDENTIFIER,
        iosHideView: true,
        // Android(갤럭시): 인스타그램의 공유는 text/plain 으로 URL·캡션이 함께 온다.
        androidIntentFilters: ['text/*'],
        androidMainActivityAttributes: { 'android:launchMode': 'singleTask' },
      },
    ],
  ],
  extra: {
    apiBaseUrl,
    naverMapEnabled: Boolean(naverMapClientId),
    appGroupIdentifier: APP_GROUP_IDENTIFIER,
    // 위젯·퀵캡처(#52): 위젯이 여는 주소와 데이터 키. 네이티브 위젯이 없어도 앱은 그대로 동작한다.
    widget: {
      appGroup: APP_GROUP_IDENTIFIER,
      deepLink: 'pinmap://add',
      captureDeepLink: 'pinmap://capture',
    },
    ...socialLoginExtra,
    // 광고 슬롯(issue #13): 2026-12-06 서우 님 결정으로 **켜진 것이 기본**이다.
    // ('광고 제거' 4,900원 인앱결제가 실제 광고와 맞물리게) 끄려면 PINMAP_ADMOB_ENABLED=false 로 빌드한다.
    admobEnabled: process.env.PINMAP_ADMOB_ENABLED !== 'false',
    // '광고 제거' 유료 판매(4,900원): 2026-12-14 **무료 출시** 빌드에서는 꺼진 것이 기본이다.
    // (사업자등록증 미제출로 유료 결제가 막혀 있고, 작동하지 않는 구매 버튼은 App Store 리젝 사유다.)
    // 유료 앱 계약·상품 승인이 끝나면 PINMAP_AD_FREE_SALE=on 으로 빌드해 켠다.
    adFreeSaleEnabled: AD_FREE_SALE_ENABLED,
    // 광고 단위 ID(공개 값). 비어 있으면 앱이 Google 테스트 ID 로 폴백한다.
    admob: {
      appIdIos: admobIosAppId,
      appIdAndroid: admobAndroidAppId,
      ...admobUnits,
    },
    eas: {
      // `eas init` 을 실행하면 이 값이 채워진다.
      projectId: resolveEasProjectId(config),
    },
  },
  });
};
