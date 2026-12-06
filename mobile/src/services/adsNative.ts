/**
 * AdMob 네이티브 모듈 접근 (react-native-google-mobile-ads).
 *
 * - Expo Go(스토어 클라이언트)·웹·테스트처럼 **네이티브 모듈이 없는 환경**에서는 모듈을
 *   불러오지 않고 `null`로 폴백한다. 화면은 기존 플레이스홀더를 그대로 보여 준다(크래시 없음).
 * - 광고 요청은 맞춤 광고를 쓰지 않는다(`requestNonPersonalizedAdsOnly: true`).
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { resolveAdUnitId, type AdmobUnitIds, type AdKind } from './adUnits';

type AdsModule = typeof import('react-native-google-mobile-ads');
type ExtraConfig = { admob?: AdmobUnitIds | null };

let cached: AdsModule | null | undefined;
let initialized = false;

function configuredIds(): AdmobUnitIds | null {
  return (Constants.expoConfig?.extra as ExtraConfig | undefined)?.admob ?? null;
}

function inStoreClient(): boolean {
  // Expo Go는 네이티브 모듈(AdMob·IAP)이 없다. 불러오면 예외가 나므로 미리 걸러 낸다.
  return Constants.executionEnvironment === 'storeClient';
}

/** AdMob 모듈(없으면 null). 한 번만 시도하고 결과를 기억한다. */
export function loadAdsModule(): AdsModule | null {
  if (cached !== undefined) return cached;
  if (inStoreClient() || Platform.OS === 'web') {
    cached = null;
    return cached;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('react-native-google-mobile-ads') as AdsModule;
  } catch {
    cached = null;
  }
  return cached;
}

export function isAdsAvailable(): boolean {
  return loadAdsModule() !== null;
}

/** 광고 단위 ID(비어 있으면 Google 테스트 ID). */
export function adUnitIdFor(kind: AdKind): string {
  return resolveAdUnitId(kind, Platform.OS, configuredIds());
}

/** 앱 시작 때 한 번 부른다(실패해도 조용히 넘어간다). */
export async function initializeAds(): Promise<boolean> {
  const ads = loadAdsModule();
  if (!ads || initialized) return Boolean(ads);
  try {
    await ads.default();
    initialized = true;
    return true;
  } catch {
    return false;
  }
}

export type RewardedOutcome = 'rewarded' | 'dismissed' | 'unavailable' | 'error';

export const REWARDED_LOAD_TIMEOUT_MS = 20_000;

/**
 * 보상형 광고를 한 번 보여 주고, **끝까지 본 경우에만** `rewarded`를 돌려준다.
 * 광고가 없거나(Expo Go·웹·재고 없음) 실패하면 `unavailable`/`error`.
 */
export function showRewardedAd(): Promise<RewardedOutcome> {
  const ads = loadAdsModule();
  if (!ads) return Promise.resolve('unavailable');

  return new Promise<RewardedOutcome>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribers: (() => void)[] = [];

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      for (const unsubscribe of unsubscribers) {
        try {
          unsubscribe();
        } catch {
          // 구독 해제 실패는 광고 결과와 무관하다.
        }
      }
      unsubscribers.length = 0;
    };
    const finish = (outcome: RewardedOutcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    let ad;
    try {
      ad = ads.RewardedAd.createForAdRequest(adUnitIdFor('rewarded'), { requestNonPersonalizedAdsOnly: true });
    } catch {
      finish('error');
      return;
    }

    unsubscribers.push(
      ad.addAdEventListener(ads.RewardedAdEventType.LOADED, () => {
        Promise.resolve(ad.show()).catch(() => finish('error'));
      }),
      ad.addAdEventListener(ads.RewardedAdEventType.EARNED_REWARD, () => finish('rewarded')),
      // 보상을 받은 뒤 닫히면 이미 settled라 무시된다.
      ad.addAdEventListener(ads.AdEventType.CLOSED, () => finish('dismissed')),
      ad.addAdEventListener(ads.AdEventType.ERROR, () => finish('error')),
    );
    timer = setTimeout(() => finish('error'), REWARDED_LOAD_TIMEOUT_MS);

    try {
      ad.load();
    } catch {
      finish('error');
    }
  });
}
