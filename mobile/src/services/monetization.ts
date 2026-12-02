/**
 * 광고 제거(1회 결제) 구매 흐름 (issue #13).
 *
 * 가격·상품 ID는 서버(`/api/meta`의 `monetization.ad_free`)와 같은 값을 쓴다. 실제 결제는
 * App Store/Google Play가 하고, 앱은 **영수증만** 서버로 보낸다. 서버가 검증에 성공해야
 * 계정의 `ad_free`가 켜진다.
 *
 * 아직 StoreKit/Play Billing SDK를 붙이지 않은 개발 빌드에서는 `setStoreReceiptProvider()`로
 * 영수증을 가져오는 부분을 갈아 끼울 수 있다(연결 전에는 결제를 차단한다). 운영 빌드에서는
 * 결제 결과의 영수증을 그대로 넘기면 된다.
 */

import type { ApiClient } from '../api/client';
import type { AdFreeVerifyResponse } from '../api/types';

export const AD_FREE_PRODUCT_ID = 'com.seowoo.pinmap.ad_free';
export const AD_FREE_PRICE_KRW = 4900;
export const AD_FREE_PRICE_LABEL = '4,900원';

export type PurchaseProvider = 'apple' | 'google' | 'test';

/** 스토어 결제 결과에서 영수증 문자열을 꺼내는 함수. `null`이면 결제가 완료되지 않은 것이다. */
export type StoreReceiptProvider = (provider: PurchaseProvider) => Promise<string | null>;

let storeReceiptProvider: StoreReceiptProvider | null = null;

/** 운영 빌드에서 StoreKit/Play Billing 영수증을 넘기도록 갈아 끼운다. `null`이면 기본(개발용). */
export function setStoreReceiptProvider(provider: StoreReceiptProvider | null): void {
  storeReceiptProvider = provider;
}

export function resetStoreReceiptProvider(): void {
  storeReceiptProvider = null;
}

export const STORE_PURCHASE_UNAVAILABLE = '스토어 결제가 아직 연결되지 않았어요. 결제는 진행되지 않았습니다.';

export function isStorePurchaseAvailable(): boolean {
  return storeReceiptProvider !== null;
}

/** 실행 플랫폼에 맞는 결제 제공자. 웹/기타는 테스트 결제. */
export function purchaseProviderForPlatform(platform: string): PurchaseProvider {
  if (platform === 'ios') return 'apple';
  if (platform === 'android') return 'google';
  return 'test';
}

/** 4,900 → `4,900원` (Hermes에서 Intl 없이도 동작하게 직접 포맷한다). */
export function formatKrw(value: number): string {
  const rounded = Math.round(value);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}원`;
}

/** 실제 스토어 제공자가 반환한 영수증만 받는다. 연결 전에는 가짜 영수증을 만들지 않는다. */
export async function loadStoreReceipt(provider: PurchaseProvider): Promise<string | null> {
  if (storeReceiptProvider) return storeReceiptProvider(provider);
  throw new Error(STORE_PURCHASE_UNAVAILABLE);
}

/**
 * 광고 제거를 구매하고 서버에 검증을 요청한다.
 * 결제가 완료되지 않았거나 검증에 실패하면 오류를 던진다(계정 상태는 바뀌지 않는다).
 */
export async function requestAdFreePurchase(
  api: ApiClient,
  provider: PurchaseProvider,
  productId: string = AD_FREE_PRODUCT_ID,
): Promise<AdFreeVerifyResponse> {
  const receipt = await loadStoreReceipt(provider);
  if (!receipt) {
    throw new Error('결제를 완료하지 못했어요. 다시 시도해 주세요.');
  }
  return api.verifyAdFreePurchase({ provider, receipt, productId });
}

/** 광고를 보여 줄지. 광고 제거를 산 계정은 어떤 슬롯도 그리지 않는다. */
export function shouldShowAds(adFree: boolean): boolean {
  return !adFree;
}
