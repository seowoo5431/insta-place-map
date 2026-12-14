import Constants from 'expo-constants';
import { Platform } from 'react-native';

type ExtraConfig = {
  apiBaseUrl?: string;
  admobEnabled?: boolean;
  /** '광고 제거(4,900원)' 유료 판매 노출 스위치. 무료 출시 빌드에서는 false. */
  adFreeSaleEnabled?: boolean;
  /** 소셜 로그인 클라이언트 id(공개 값). 없으면 그 로그인 버튼은 "아직 준비 중" 안내만 보여 준다. */
  kakaoClientId?: string;
  naverClientId?: string;
  googleClientId?: string;
  /** 로그인 HTTPS 콜백 주소 재정의. */
  kakaoRedirectUri?: string;
  naverRedirectUri?: string;
  googleRedirectUri?: string;
};

/** 실서버 주소. 프리뷰·배포 번들에서 `extra.apiBaseUrl`이 비어도 여기로 간다. */
export const PRODUCTION_API_BASE_URL = 'https://pinmap-api.onrender.com';

// 실기기에서 열리면 안 되는 개발용 주소(시뮬레이터·에뮬레이터의 localhost).
const LOCAL_BASE_URL = /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/i;

/**
 * 개발 중 기본 API 주소.
 * - iOS 시뮬레이터: localhost 그대로 사용 가능
 * - Android 에뮬레이터: 10.0.2.2 가 호스트 머신
 * - 실기기(아이폰·갤럭시): `PINMAP_API_URL=http://<PC의 LAN IP>:8000` 로 빌드해야 한다.
 *
 * **프리뷰·배포 번들(=`__DEV__` false)에서는 절대 localhost로 떨어지지 않는다.**
 * 예전에 env 주입이 빠진 프리뷰가 `http://127.0.0.1:8000`을 조용히 써서 모든 API가
 * "네트워크에 연결하지 못했어요"로 실패했다. 그래서 배포 번들의 기본값은 실서버다.
 */
function defaultBaseUrl(): string {
  if (!__DEV__) return PRODUCTION_API_BASE_URL;
  if (Platform.OS === 'android') return 'http://10.0.2.2:8000';
  return 'http://127.0.0.1:8000';
}

function fromExpoConfig(): string | null {
  const extra = Constants.expoConfig?.extra as ExtraConfig | undefined;
  const value = extra?.apiBaseUrl;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function resolveBaseUrl(): string {
  // 개발 클라이언트는 설치된 APK의 설정을 유지할 수 있다. 현재 번들의 주소를 먼저 쓴다.
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || fromExpoConfig();
  if (!configured) return defaultBaseUrl();
  // 로컬 주소가 그대로 실려 나간 프리뷰도 실서버로 구제한다(개발 중에는 그대로).
  if (!__DEV__ && LOCAL_BASE_URL.test(configured)) return PRODUCTION_API_BASE_URL;
  return configured;
}

export const API_BASE_URL: string = resolveBaseUrl().replace(/\/+$/, '');

/** AdMob 광고 슬롯 사용 여부(`PINMAP_ADMOB_ENABLED=true`, 기본 false). false면 '광고 없는 클린 모드' 안내만 보인다. */
export const ADMOB_ENABLED: boolean = (Constants.expoConfig?.extra as ExtraConfig | undefined)?.admobEnabled === true;

/**
 * '광고 제거(4,900원)' 유료 판매 노출 스위치(`PINMAP_AD_FREE_SALE=on`, 기본 **off**).
 *
 * 2026-12-14 무료+광고 출시 빌드에서는 꺼 둔다: 사업자등록증 미제출로 유료 결제가 막혀 있어
 * 구매 버튼이 '스토어 결제 준비 중'으로만 보이고, 그런 죽은 버튼은 App Store 리젝 사유다.
 * 유료 앱 계약·상품 승인이 끝나면 `PINMAP_AD_FREE_SALE=on` 으로만 다시 빌드하면 켜진다.
 * (스위치가 켜져 있어도 스토어가 상품을 안 주면 화면은 여전히 숨긴다 — `services/adFreeSale.ts`.)
 */
export const AD_FREE_SALE_ENABLED: boolean =
  (Constants.expoConfig?.extra as ExtraConfig | undefined)?.adFreeSaleEnabled === true;

export const APP_GROUP_IDENTIFIER = 'group.com.seowoo.pinmap';
export const APP_SCHEME = 'pinmap';

function extraText(key: keyof ExtraConfig): string | null {
  const extra = Constants.expoConfig?.extra as ExtraConfig | undefined;
  const value = extra?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * 소셜 로그인 설정 (issue #4 후속: 카카오·네이버·구글·애플 4종).
 *
 * 클라이언트 id 는 비밀이 아니다(앱에 그대로 들어가는 공개 값). 시크릿은 **서버에만** 둔다.
 * 카카오·네이버·구글 공개 기본값은 앱 설정에 있다. 빌드 환경 변수로 재정의할 수 있다.
 */
export const KAKAO_CLIENT_ID: string | null = extraText('kakaoClientId');
export const NAVER_CLIENT_ID: string | null = extraText('naverClientId');
export const GOOGLE_CLIENT_ID: string | null = extraText('googleClientId');

/** 로그인 제공자 콘솔에 등록하는 HTTPS 콜백 주소. 서버가 앱 딥링크로 연결한다. */
export const AUTH_REDIRECT_URIS = {
  kakao: extraText('kakaoRedirectUri') ?? `${API_BASE_URL}/api/auth/kakao/callback`,
  naver: extraText('naverRedirectUri') ?? `${API_BASE_URL}/api/auth/naver/callback`,
  google: extraText('googleRedirectUri') ?? `${API_BASE_URL}/api/auth/google/callback`,
} as const;
