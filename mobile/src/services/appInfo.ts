/**
 * 오류 화면·기록에 함께 남기는 실행 정보(어느 빌드에서 났는지).
 *
 * 모듈 로드 시점(앱 첫 줄)에도 부를 수 있게 **지연 로드 + try/catch** 로 감쌌다.
 * `expo-constants` 가 없거나 모양이 달라도 진단 화면은 그대로 뜬다(값만 '?').
 */
import { Platform } from 'react-native';

export interface AppInfo {
  appVersion: string | null;
  build: string | null;
  platform: string | null;
}

type ConstantsLike = {
  expoConfig?: { version?: unknown; ios?: { buildNumber?: unknown } } | null;
  nativeBuildVersion?: unknown;
  nativeAppVersion?: unknown;
};

export function readAppInfo(): AppInfo {
  const platform = typeof Platform.OS === 'string' ? Platform.OS : null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded = require('expo-constants') as { default?: ConstantsLike } & ConstantsLike;
    const constants = (loaded.default ?? loaded) as ConstantsLike;
    const config = constants.expoConfig ?? null;
    const version = constants.nativeAppVersion ?? config?.version;
    const build = constants.nativeBuildVersion ?? config?.ios?.buildNumber;
    return {
      appVersion: typeof version === 'string' && version ? version : null,
      build: typeof build === 'string' || typeof build === 'number' ? String(build) : null,
      platform,
    };
  } catch {
    return { appVersion: null, build: null, platform };
  }
}
