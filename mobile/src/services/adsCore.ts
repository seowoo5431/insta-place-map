/**
 * AdMob 상태 기계(네이티브·리액트 의존 없음 — 테스트 가능한 순수 모듈).
 *
 * 광고를 **켜 둔 빌드에서만** 초기화·요청을 하고, 초기화가 성공하기 전에는 광고를 요청하지
 * 않는다. 광고가 꺼졌거나 초기화가 실패해도 장소 검색·저장 같은 앱 기능은 이 모듈과 무관하다.
 *
 * `adsNative.ts` 가 react-native·expo 설정을 읽어 이 모듈을 감싼다.
 */

export type RewardedOutcome = 'rewarded' | 'dismissed' | 'unavailable' | 'error';

export const REWARDED_LOAD_TIMEOUT_MS = 20_000;
/**
 * 광고를 **보는 동안**의 안전 타이머(3분). 로드가 끝나면 위 20초 로드 타이머는 즉시 지우고
 * 이 타이머로 바꾼다. 보상형 광고는 보통 15~30초라, 로드+시청이 20초를 넘어도 끊기지 않게
 * 한다(3차 점검 #1). 끝내 아무 이벤트도 오지 않을 때만 `error`로 정리한다.
 */
export const REWARDED_WATCH_TIMEOUT_MS = 180_000;

export interface AdsModuleLike {
  MaxAdContentRating?: Record<string, string>;
  AdsConsent?: {
    requestInfoUpdate?: () => Promise<unknown>;
    loadAndShowConsentFormIfRequired?: () => Promise<unknown>;
  };
  default(): {
    setRequestConfiguration?: (config: Record<string, unknown>) => Promise<unknown> | unknown;
    initialize: () => Promise<unknown> | unknown;
  };
  RewardedAd: {
    createForAdRequest: (unitId: string, options?: Record<string, unknown>) => {
      addAdEventListener: (event: string, handler: () => void) => () => void;
      load: () => void;
      show: () => Promise<unknown> | unknown;
    };
  };
  RewardedAdEventType: { LOADED: string; EARNED_REWARD: string };
  AdEventType: { CLOSED: string; ERROR: string };
}

let enabled = false;
let initialized = false;
let initPromise: Promise<boolean> | null = null;

/** 설정에서 광고를 켰는지 알린다(`admobEnabled`). 끄면 어떤 요청도 하지 않는다. */
export function setAdsEnabled(value: boolean): void {
  enabled = value;
  if (!value) {
    initialized = false;
    initPromise = null;
  }
}

export function adsEnabled(): boolean {
  return enabled;
}

/** `mobileAds().initialize()` 가 성공한 뒤에만 true. 배너·보상형 요청의 조건이다. */
export function adsReady(): boolean {
  return enabled && initialized;
}

/** 배너를 실제로 요청해도 되는지. 컴포넌트가 이 값으로 요청 여부를 정한다(0회 보장). */
export function shouldRequestAds(moduleAvailable: boolean): boolean {
  return enabled && initialized && moduleAvailable;
}

/** 초기화 전에 아동·청소년 대상 설정과 UMP 동의를 적용한다(실패해도 초기화는 계속). */
async function prepareAds(module: AdsModuleLike): Promise<void> {
  try {
    const mobileAds = module.default();
    if (mobileAds.setRequestConfiguration) {
      await mobileAds.setRequestConfiguration({
        // 만 14세 이상 대상 앱: 아동 대상 아님, 성인 콘텐츠는 제한한다.
        maxAdContentRating: module.MaxAdContentRating?.PG ?? 'PG',
        tagForChildDirectedTreatment: false,
        tagForUnderAgeOfConsent: false,
      });
    }
  } catch {
    // 설정을 못 넣어도 광고 요청 자체는 막지 않는다(기본값 사용).
  }
  try {
    const consent = module.AdsConsent;
    if (consent?.requestInfoUpdate) {
      await consent.requestInfoUpdate();
      await consent.loadAndShowConsentFormIfRequired?.();
    }
  } catch {
    // 동의 도구가 없는 버전·지역이면 건너뛴다.
  }
}

/**
 * 광고 초기화. 광고가 꺼져 있거나 모듈이 없으면 모듈을 부르지 않고 false.
 * 동시에 여러 번 불러도 실제 초기화는 한 번만 한다.
 */
export async function initializeAdsWith(module: AdsModuleLike | null): Promise<boolean> {
  if (!enabled || !module) return false;
  if (initialized) return true;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      await prepareAds(module);
      await module.default().initialize();
      initialized = true;
      return true;
    } catch {
      initialized = false;
      return false;
    } finally {
      initPromise = null;
    }
  })();
  return initPromise;
}

/**
 * 보상형 광고 한 번. 광고가 꺼졌거나 초기화가 안 됐으면 **요청하지 않고** `unavailable`.
 * 요청 후 실패하면 `error`. 어떤 경우에도 예외를 던지지 않는다.
 */
export async function showRewardedWith(
  module: AdsModuleLike | null,
  unitId: string,
): Promise<RewardedOutcome> {
  if (!enabled) return 'unavailable';
  const ready = await initializeAdsWith(module);
  if (!ready || !module) return 'unavailable';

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
      ad = module.RewardedAd.createForAdRequest(unitId, { requestNonPersonalizedAdsOnly: true });
    } catch {
      finish('error');
      return;
    }

    unsubscribers.push(
      ad.addAdEventListener(module.RewardedAdEventType.LOADED, () => {
        // 로드가 끝난 순간 20초 로드 타이머를 지우고, 시청용 타이머(3분)로 바꾼다.
        // 지우지 않으면 로드가 조금만 느려도 시청 도중 'error'로 끝나 보상이 사라진다.
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => finish('error'), REWARDED_WATCH_TIMEOUT_MS);
        Promise.resolve(ad.show()).catch(() => finish('error'));
      }),
      ad.addAdEventListener(module.RewardedAdEventType.EARNED_REWARD, () => finish('rewarded')),
      // 보상을 받은 뒤 닫히면 이미 settled라 무시된다.
      ad.addAdEventListener(module.AdEventType.CLOSED, () => finish('dismissed')),
      ad.addAdEventListener(module.AdEventType.ERROR, () => finish('error')),
    );
    timer = setTimeout(() => finish('error'), REWARDED_LOAD_TIMEOUT_MS);

    try {
      ad.load();
    } catch {
      finish('error');
    }
  });
}

/** 테스트 전용: 초기화 상태를 되돌린다. */
export function resetAdsStateForTests(): void {
  enabled = false;
  initialized = false;
  initPromise = null;
}
