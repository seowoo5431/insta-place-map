/**
 * 평생 광고 제거(4,900원) 인앱결제 — expo-iap(StoreKit 2 / Play Billing) 어댑터.
 *
 * 흐름: 스토어 결제 → **구매 결과의 영수증만** 서버로 보낸다(`POST /api/billing/ad-free/verify`).
 * 서버가 검증에 성공하면 계정의 `ad_free`가 켜지고, 그 뒤에 스토어 트랜잭션을 마무리한다
 * (검증 전에 마무리하면 실패했을 때 다시 시도할 영수증이 사라진다).
 *
 * Expo Go·웹처럼 네이티브 결제 모듈이 없는 환경에서는 `available=false`로 조용히 물러나고
 * 구매 시트는 "스토어 결제 준비 중" 안내만 보여 준다(가짜 영수증을 만들지 않는다).
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as Iap from 'expo-iap';

import { AD_FREE_PRODUCT_ID, setStoreReceiptProvider, type PurchaseProvider } from './monetization';
import type { Purchase } from 'expo-iap';

export const IAP_UNAVAILABLE_MESSAGE = '스토어 결제를 준비 중이에요. 앱을 업데이트한 뒤 다시 시도해 주세요.';

let available = false;
let initialized = false;
let inFlight: Promise<boolean> | null = null;
let foundProductPrice: string | null = null;
let pendingPurchase: Purchase | null = null;
/** 결제 시트가 기다리는 답(영수증 또는 null). 시트가 닫힌 뒤에는 `null`. */
let purchaseResolver: ((value: string | null) => void) | null = null;
/** 시트가 닫힌 뒤 늦게 도착한 결제를 앱이 서버에 확인할 수 있게 알린다(5차 점검 F10). */
let lateHandler: ((receipt: string) => void) | null = null;
let listenerAttached = false;
let lastReconcileAt = 0;
const RECONCILE_MIN_GAP_MS = 30_000;

/**
 * 결제 시트(120초)가 닫힌 뒤에 도착한 구매 결과를 받을 처리기.
 * 앱은 이 영수증을 서버에 검증하고 `finishTransaction`까지 마쳐야 결제가 끝난다.
 */
export function setLateAdFreePurchaseHandler(handler: ((receipt: string) => void) | null): void {
  lateHandler = handler;
}

function inStoreClient(): boolean {
  return Constants.executionEnvironment === 'storeClient';
}

/** 지금 이 실행 환경에서 스토어 결제를 쓸 수 있는가(준비 뒤에만 true). */
export function isIapAvailable(): boolean {
  return available;
}

/** 스토어가 알려 준 표시 가격(없으면 null — 화면은 서버 가격 문구를 그대로 쓴다). */
export function storePriceLabel(): string | null {
  return foundProductPrice;
}

function receiptOf(purchase: Purchase): string | null {
  const token = (purchase.purchaseToken ?? '').trim();
  if (token) return token; // iOS: 서명된 트랜잭션(JWS), Android: Play 구매 토큰
  const transactionId = (purchase.transactionId ?? '').trim();
  return transactionId || null;
}

/**
 * 구매 이벤트는 **앱 생존 동안 계속** 받는다.
 *
 * 예전에는 결제 시트마다 리스너를 달고 120초 타임아웃에서 지웠기 때문에, 그 뒤 도착한
 * 결제는 아무도 받지 않아 사용자는 실패로 보지만 결제는 남았다(5차 점검 F10).
 */
function attachPurchaseListener(): void {
  if (listenerAttached) return;
  listenerAttached = true;
  try {
    Iap.purchaseUpdatedListener((purchase) => handlePurchase(purchase));
    Iap.purchaseErrorListener(() => {
      const resolve = purchaseResolver;
      purchaseResolver = null;
      resolve?.(null);
    });
  } catch {
    listenerAttached = false;
  }
}

function handlePurchase(purchase: Purchase): void {
  if (purchase.productId !== AD_FREE_PRODUCT_ID) return;
  if (purchase.purchaseState !== 'purchased') return;
  const receipt = receiptOf(purchase);
  if (!receipt) return;
  pendingPurchase = purchase; // 서버 검증이 끝난 뒤 finalizeAdFreePurchase()가 마무리한다.
  const resolve = purchaseResolver;
  if (resolve) {
    purchaseResolver = null;
    resolve(receipt);
    return;
  }
  // 시트가 이미 닫혔다: 다음 앱 복귀·확인 때 서버 검증으로 이어진다.
  lateHandler?.(receipt);
}

/**
 * 스토어 연결·상품 조회. 앱 시작 때 한 번 부른다(실패해도 앱은 그대로 동작).
 * 상품이 아직 App Store Connect/Play Console에 등록되지 않았으면 `available=false`.
 */
export async function initializeIap(): Promise<boolean> {
  // 성공한 뒤에만 `initialized` 를 세운다. 예전에는 먼저 세워서, 앱 시작 때 네트워크가
  // 잠깐 끊기면 그 세션 내내 `iapReady=false` 로 구매 버튼이 잠겼다(QA 2026-12-06).
  if (initialized) return available;
  // 네이티브 결제 모듈이 없는 환경(Expo Go·웹)은 시도할 필요가 없다(예전과 같은 동작).
  if (inStoreClient() || Platform.OS === 'web') return false;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      await Iap.initConnection();
      const products = await Iap.fetchProducts({ skus: [AD_FREE_PRODUCT_ID], type: 'in-app' });
      const product = Array.isArray(products) ? products.find((item) => item.id === AD_FREE_PRODUCT_ID) : null;
      foundProductPrice = product && 'displayPrice' in product ? product.displayPrice : null;
      available = Boolean(product);
      // 연결은 됐지만 상품이 아직 등록 전이면(available=false) 다시 시도할 여지를 남긴다.
      if (available) {
        initialized = true;
        attachPurchaseListener();
        setStoreReceiptProvider(async (provider: PurchaseProvider) => purchaseAdFree(provider));
      }
    } catch {
      available = false;
    } finally {
      inFlight = null;
    }
    return available;
  })();
  return inFlight;
}

/** 스토어 결제 창을 연다. 사용자가 끝까지 결제했으면 영수증(문자열), 아니면 null. */
async function purchaseAdFree(provider: PurchaseProvider): Promise<string | null> {
  if (!available) throw new Error(IAP_UNAVAILABLE_MESSAGE);
  attachPurchaseListener();
  return new Promise<string | null>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const settle = (value: string | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (purchaseResolver === settle) purchaseResolver = null;
      resolve(value);
    };
    purchaseResolver = settle;
    // 스토어 결제 창을 닫지 않고 앱으로 돌아온 경우를 대비한 안전장치.
    // 리스너는 그대로 두어 늦게 도착한 결제도 받는다(F10).
    timer = setTimeout(() => settle(null), 120_000);

    try {
      const request =
        provider === 'google'
          ? { request: { google: { skus: [AD_FREE_PRODUCT_ID] } }, type: 'in-app' as const }
          : { request: { apple: { sku: AD_FREE_PRODUCT_ID } }, type: 'in-app' as const };
      Promise.resolve(Iap.requestPurchase(request)).catch(() => settle(null));
    } catch {
      settle(null);
    }
  });
}

/**
 * 앱이 켜지거나 돌아올 때, 서버 확인을 마치지 못한 결제를 찾아 넘긴다.
 * (앱이 꺼진 사이 끝난 결제도 다음 실행에서 정리된다.)
 */
export async function reconcilePendingAdFreePurchase(): Promise<boolean> {
  if (!available || !lateHandler) return false;
  const now = Date.now();
  if (now - lastReconcileAt < RECONCILE_MIN_GAP_MS) return false;
  lastReconcileAt = now;
  let purchases: Purchase[] | null = null;
  try {
    purchases = (await Iap.getAvailablePurchases()) as Purchase[] | null;
  } catch {
    return false;
  }
  const found = (purchases ?? []).find(
    (purchase) => purchase.productId === AD_FREE_PRODUCT_ID && purchase.purchaseState === 'purchased',
  );
  const receipt = found ? receiptOf(found) : null;
  if (!found || !receipt) return false;
  pendingPurchase = found;
  lateHandler(receipt);
  return true;
}

/** 서버 검증 성공 뒤 스토어 트랜잭션을 마무리한다(비소모성 상품). 실패는 조용히 넘어간다. */
export async function finalizeAdFreePurchase(): Promise<void> {
  const purchase = pendingPurchase;
  pendingPurchase = null;
  if (!purchase) return;
  try {
    await Iap.finishTransaction({ purchase, isConsumable: false });
  } catch {
    // 다음 실행의 getAvailablePurchases에서 다시 만나면 복원 흐름으로 정리된다.
  }
}

/** 새 기기에서 '구매 복원': 이미 산 광고 제거의 영수증을 찾는다. 없으면 null. */
export async function restoreAdFreeReceipt(): Promise<string | null> {
  if (!available) throw new Error(IAP_UNAVAILABLE_MESSAGE);
  try {
    await Iap.restorePurchases();
  } catch {
    // iOS는 복원이 필요 없을 때도 오류를 낼 수 있다. 아래 조회로 이어 간다.
  }
  let purchases: Purchase[] | null = null;
  try {
    purchases = (await Iap.getAvailablePurchases()) as Purchase[] | null;
  } catch {
    return null;
  }
  const found = (purchases ?? []).find(
    (purchase) => purchase.productId === AD_FREE_PRODUCT_ID && purchase.purchaseState === 'purchased',
  );
  if (!found) return null;
  pendingPurchase = found;
  return receiptOf(found);
}
