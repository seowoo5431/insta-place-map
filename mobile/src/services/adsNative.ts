/**
 * AdMob 네이티브 모듈 접근 (react-native-google-mobile-ads).
 *
 * - 광고가 꺼진 빌드(`admobEnabled === false`)에서는 **모듈을 불러오지도, 초기화하지도,
 *   광고를 요청하지도 않는다**(광고 요청 0회). 배너·보상형 모두 `unavailable`.
 * - Expo Go(스토어 클라이언트)·웹처럼 네이티브 모듈이 없는 환경은 `null`로 폴백한다.
 * - 광고가 켜진 빌드에서도 `mobileAds().initialize()` 가 성공한 뒤에만 광고를 요청한다.
 *   초기화 전 `adsReady()` 는 false 이고 배너·보상형은 요청하지 않는다.
 * - 초기화 전에 아동·청소년 대상 설정(`setRequestConfiguration`)과 UMP 동의 확인을 먼저 한다.
 * - 광고가 없거나 초기화가 실패해도 장소 검색·저장은 이 모듈과 무관하게 그대로 동작한다.
 * - 맞춤 광고는 쓰지 않는다(`requestNonPersonalizedAdsOnly: true`).
 *
 * 상태 기계는 `adsCore.ts`(순수 모듈)에 있고, 여기서는 react-native·expo 설정만 읽는다.
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { ADMOB_ENABLED } from '../config';
import {
  adsEnabled as coreAdsEnabled,
  adsReady as coreAdsReady,
  initializeAdsWith,
  setAdsEnabled,
  shouldRequestAds,
  showRewardedWith,
  type AdsModuleLike,
  type RewardedOutcome,
} from './adsCore';
import { resolveAdUnitId, type AdmobUnitIds, type AdKind } from './adUnits';

type AdsModule = typeof import('react-native-google-mobile-ads');
type ExtraConfig = { admob?: AdmobUnitIds | null };

let cached: AdsModule | null | undefined;

// 빌드 설정을 상태 기계에 알린다(꺼져 있으면 이후 모든 요청은 0회).
setAdsEnabled(ADMOB_ENABLED);

function configuredIds(): AdmobUnitIds | null {
  return (Constants.expoConfig?.extra as ExtraConfig | undefined)?.admob ?? null;
}

function inStoreClient(): boolean {
  // Expo Go는 네이티브 모듈(AdMob·IAP)이 없다. 불러오면 예외가 나므로 미리 걸러 낸다.
  return Constants.executionEnvironment === 'storeClient';
}

/** 광고가 설정에서 켜져 있는지. 꺼져 있으면 어떤 광고 요청도 하지 않는다. */
export function adsEnabled(): boolean {
  return coreAdsEnabled();
}

/** AdMob 모듈(없으면 null). 광고가 꺼져 있으면 시도조차 하지 않는다. */
export function loadAdsModule(): AdsModule | null {
  if (!coreAdsEnabled()) return null;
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
  return coreAdsEnabled() && loadAdsModule() !== null;
}

/** `mobileAds().initialize()` 가 성공한 뒤에만 true. 배너·보상형 요청의 조건이다. */
export function adsReady(): boolean {
  return coreAdsReady();
}

/** 배너 컴포넌트가 실제 요청 여부를 정할 때 쓴다(꺼짐·초기화 전·모듈 없음 = 요청 0회). */
export function canRequestAds(): boolean {
  return shouldRequestAds(loadAdsModule() !== null);
}

/** 광고 단위 ID(비어 있으면 Google 테스트 ID). */
export function adUnitIdFor(kind: AdKind): string {
  return resolveAdUnitId(kind, Platform.OS, configuredIds());
}

/**
 * 앱 시작 때 한 번 부른다.
 *
 * - 광고가 꺼져 있으면 모듈을 부르지 않고 즉시 false(광고 요청 0회).
 * - 초기화가 끝나야 `adsReady()` 가 true 가 된다. 실패해도 앱은 그대로 쓴다.
 */
export function initializeAds(): Promise<boolean> {
  if (!coreAdsEnabled()) return Promise.resolve(false);
  return initializeAdsWith(loadAdsModule() as AdsModuleLike | null);
}

/**
 * 보상형 광고를 한 번 보여 주고, **끝까지 본 경우에만** `rewarded`를 돌려준다.
 * 광고가 꺼져 있거나 초기화가 안 됐거나 광고가 없으면 `unavailable`. 예외를 던지지 않는다.
 */
export function showRewardedAd(): Promise<RewardedOutcome> {
  if (!coreAdsEnabled()) return Promise.resolve('unavailable');
  return showRewardedWith(loadAdsModule() as AdsModuleLike | null, adUnitIdFor('rewarded'));
}

/** 테스트 전용: 광고 켜짐/꺼짐·네이티브 모듈을 바꿔 끼운다. */
export function __setAdsForTests(options: { enabled?: boolean; module?: AdsModule | null } = {}): void {
  if (options.enabled !== undefined) setAdsEnabled(options.enabled);
  if (options.module !== undefined) cached = options.module;
}

/** 테스트 전용: 모듈 캐시를 비운다(실제 `require` 다시 시도). */
export function __resetAdsForTests(): void {
  cached = undefined;
  setAdsEnabled(ADMOB_ENABLED);
}
