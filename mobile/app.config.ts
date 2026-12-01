import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * 핀맵 iOS/Android 앱 설정.
 *
 * - iOS: Share Extension(expo-share-intent) + App Group 으로 인스타 공유를 받는다.
 * - Android: 같은 플러그인의 ACTION_SEND 인텐트로 갤럭시 등에서도 동일하게 동작한다.
 *   (Android 는 App Group 대신 인텐트 extra 로 데이터를 넘기므로 별도 그룹 설정이 없다.)
 *
 * API 주소는 빌드 시 환경변수로 바꾼다.
 *   PINMAP_API_URL=https://api.example.com npx eas build --profile preview
 */
const APP_GROUP_IDENTIFIER = 'group.com.seowoo.pinmap';
const IOS_BUNDLE_ID = 'com.seowoo.pinmap';
const ANDROID_PACKAGE = 'com.seowoo.pinmap';
const SHARE_EXTENSION_NAME = 'PinmapShareExtension';

const apiBaseUrl = process.env.PINMAP_API_URL?.trim().replace(/\/+$/, '') || undefined;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: '핀맵',
  slug: 'pinmap',
  version: '0.1.0',
  scheme: 'pinmap',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: IOS_BUNDLE_ID,
    supportsTablet: false,
    buildNumber: '1',
    // Sign in with Apple (issue #4): App Store 4.8 — 다른 로그인을 두면 Apple 로그인이 필수다.
    usesAppleSignIn: true,
    infoPlist: {
      // 앱 이름·권한 문구는 한국어로 고정한다.
      CFBundleAllowMixedLocalizations: true,
      CFBundleDisplayName: '핀맵',
      ITSAppUsesNonExemptEncryption: false,
      LSApplicationQueriesSchemes: ['instagram', 'instagram-stories', 'kakaomap', 'nmap'],
      // 근처 알림(issue #12): 저장한 장소 반경에 들어오면 알려 주기 위한 위치 권한 문구.
      // 위치는 기기에만 저장되고 서버로 보내지 않는다(App Store 심사용 설명과 같은 내용).
      NSLocationWhenInUseUsageDescription:
        '저장한 장소 근처에 가면 알려드리기 위해 현재 위치를 사용해요. 위치는 기기에만 저장되고 서버로 전송되지 않아요.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        '앱을 쓰지 않을 때도 저장한 장소 근처에 도착하면 알려드리기 위해 위치를 사용해요. 위치는 기기에만 저장되고 서버로 전송되지 않아요.',
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#F7F5F2',
    },
    permissions: [
      'INTERNET',
      // 근처 알림: 앱 사용 중 위치 + 앱이 꺼져 있을 때의 지역 감시(지오펜싱).
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      // Android 13+ 알림 권한.
      'POST_NOTIFICATIONS',
    ],
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
    intentFilters: [
      {
        // 딥링크: pinmap://share?url=…&text=… 로도 초안 화면을 열 수 있게 한다.
        action: 'VIEW',
        data: [{ scheme: 'pinmap' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  plugins: [
    // 로그인 세션은 키체인(iOS)·암호화 저장소(Android)에 둔다(issue #4).
    'expo-secure-store',
    'expo-apple-authentication',
    [
      'expo-location',
      {
        // iOS 권한 문구(한국어)와 배경 위치 모드(UIBackgroundModes: location).
        locationWhenInUsePermission:
          '저장한 장소 근처에 가면 알려드리기 위해 현재 위치를 사용해요. 위치는 기기에만 저장돼요.',
        locationAlwaysAndWhenInUsePermission:
          '앱을 쓰지 않을 때도 저장한 장소 근처에서 알려드리기 위해 위치를 사용해요. 위치는 기기에만 저장돼요.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    'expo-notifications',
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
    appGroupIdentifier: APP_GROUP_IDENTIFIER,
    // 광고 슬롯(issue #13): 기본 false. 켜려면 PINMAP_ADMOB_ENABLED=true 로 빌드한다.
    admobEnabled: process.env.PINMAP_ADMOB_ENABLED === 'true',
    eas: {
      // `eas init` 을 실행하면 이 값이 채워진다.
      projectId: process.env.EAS_PROJECT_ID ?? undefined,
    },
  },
});
