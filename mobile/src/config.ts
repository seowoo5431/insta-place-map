import Constants from 'expo-constants';
import { Platform } from 'react-native';

type ExtraConfig = {
  apiBaseUrl?: string;
  admobEnabled?: boolean;
};

/**
 * 개발 중 기본 API 주소.
 * - iOS 시뮬레이터: localhost 그대로 사용 가능
 * - Android 에뮬레이터: 10.0.2.2 가 호스트 머신
 * - 실기기(아이폰·갤럭시): `PINMAP_API_URL=http://<PC의 LAN IP>:8000` 로 빌드해야 한다.
 */
function defaultBaseUrl(): string {
  if (Platform.OS === 'android' && __DEV__) return 'http://10.0.2.2:8000';
  return 'http://127.0.0.1:8000';
}

function fromExpoConfig(): string | null {
  const extra = Constants.expoConfig?.extra as ExtraConfig | undefined;
  const value = extra?.apiBaseUrl;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export const API_BASE_URL: string = (fromExpoConfig() ?? defaultBaseUrl()).replace(/\/+$/, '');

/** AdMob 광고 슬롯 사용 여부(`PINMAP_ADMOB_ENABLED=true`, 기본 false). false면 '광고 없는 클린 모드' 안내만 보인다. */
export const ADMOB_ENABLED: boolean = (Constants.expoConfig?.extra as ExtraConfig | undefined)?.admobEnabled === true;

export const APP_GROUP_IDENTIFIER = 'group.com.seowoo.pinmap';
export const APP_SCHEME = 'pinmap';
