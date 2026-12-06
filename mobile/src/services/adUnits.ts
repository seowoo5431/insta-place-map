/**
 * AdMob 광고 단위 ID 결정 (순수 함수 — 테스트 가능).
 *
 * 실제 단위 ID는 빌드 환경변수(`EXPO_PUBLIC_ADMOB_*`)로 주고, 비어 있으면 **Google 공식
 * 테스트 ID**로 안전하게 폴백한다. 테스트 ID로도 광고는 뜨지만 수익은 발생하지 않는다
 * (AdMob 콘솔에서 만든 단위 ID를 넣고 새 빌드를 내야 정산된다).
 */

export type AdKind = 'banner' | 'rewarded';

/** Google이 공개한 테스트용 App ID·광고 단위 ID. 절대 크래시하지 않는 기본값. */
export const GOOGLE_TEST_IDS = {
  appId: {
    ios: 'ca-app-pub-3940256099942544~1458002511',
    android: 'ca-app-pub-3940256099942544~3347511713',
  },
  banner: {
    ios: 'ca-app-pub-3940256099942544/2934735716',
    android: 'ca-app-pub-3940256099942544/6300978111',
  },
  rewarded: {
    ios: 'ca-app-pub-3940256099942544/1712485313',
    android: 'ca-app-pub-3940256099942544/5224354917',
  },
} as const;

export interface AdmobUnitIds {
  bannerIos?: string | null;
  bannerAndroid?: string | null;
  rewardedIos?: string | null;
  rewardedAndroid?: string | null;
}

function clean(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  return text ? text : null;
}

/** `platform`은 `Platform.OS`(`ios`·`android`·`web`). 웹·기타는 iOS 테스트 ID를 쓴다. */
export function resolveAdUnitId(kind: AdKind, platform: string, ids?: AdmobUnitIds | null): string {
  const test = GOOGLE_TEST_IDS[kind];
  if (platform === 'android') {
    return clean(kind === 'banner' ? ids?.bannerAndroid : ids?.rewardedAndroid) ?? test.android;
  }
  if (platform === 'ios') {
    return clean(kind === 'banner' ? ids?.bannerIos : ids?.rewardedIos) ?? test.ios;
  }
  return test.ios;
}

/** 실제(수익이 나는) 광고 단위인지 — 테스트 ID면 false. */
export function isLiveAdUnit(id: string): boolean {
  return !Object.values(GOOGLE_TEST_IDS.banner).includes(id as never)
    && !Object.values(GOOGLE_TEST_IDS.rewarded).includes(id as never);
}
