/**
 * 평생 광고 제거(4,900원) 인앱결제 — expo-iap(StoreKit 2 / Play Billing) 어댑터.
 *
 * 흐름: 스토어 결제 → **구매 결과의 영수증만** 서버로 보낸다(`POST /api/billing/ad-free/verify`).
 * 서버가 검증에 성공하면 계정의 `ad_free`가 켜지고, 그 뒤에 스토어 트랜잭션을 마무리한다
 * (검증 전에 마무리하면 실패했을 때 다시 시도할 영수증이 사라진다).
 *
 * 결제는 **시작한 계정에만** 적용한다(7차 점검). 결제를 시작할 때 서버가 발급한 계정 UUID를
 * iOS `appAccountToken` / Android `obfuscatedAccountId` 로 넣고, 구매 결과에 실린 값이 지금
 * 계정의 값과 일치할 때만 서버에 보낸다. 값이 없는 규격 이전 결제는 자동 적용하지 않고
 * 사용자가 '구매 복원'을 누른 요청에서만 적용한다.
 *
 * Expo Go·웹처럼 네이티브 결제 모듈이 없는 환경에서는 `available=false`로 조용히 물러나고
 * 구매 시트는 "스토어 결제 준비 중" 안내만 보여 준다(가짜 영수증을 만들지 않는다).
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as Iap from 'expo-iap';

import {
  AD_FREE_PRODUCT_ID,
  OTHER_ACCOUNT_PURCHASE_MESSAGE,
  setPurchaseDeclineProvider,
  setStoreReceiptProvider,
  type PurchaseProvider,
} from './monetization';
import {
  normalizeAppAccountToken,
  purchaseAccountToken,
  purchaseApplyDecision,
} from './iapAccountToken';
import type { Purchase } from 'expo-iap';

export const IAP_UNAVAILABLE_MESSAGE = '스토어 결제를 준비 중이에요. 앱을 업데이트한 뒤 다시 시도해 주세요.';
/** 결제를 이 계정에 묶을 식별값을 못 받았을 때(Android). 묶이지 않은 결제를 시작하지 않는다. */
export const IAP_ACCOUNT_ID_MISSING_MESSAGE = '결제 준비가 아직 안 됐어요. 네트워크를 확인하고 잠시 뒤 다시 시도해 주세요.';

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
/** 결제 시트가 기다리는 결제를 '다른 계정 것'이라 붙이지 않았을 때의 안내(6차 점검 E). */
let lastDeclineMessage: string | null = null;
/** 지금 실행 플랫폼. Android 구매 토큰에는 appAccountToken 이 없어 따로 판단한다(6차 점검 F). */
function purchasePlatform(): 'ios' | 'android' | 'other' {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'other';
}
const RECONCILE_MIN_GAP_MS = 30_000;

/**
 * 지금 로그인한 계정의 StoreKit `appAccountToken`(서버가 계정마다 발급한 UUID).
 *
 * 결제를 이 값으로 시작하면 Apple이 서명한 거래에 함께 들어가, 계정을 바꿔도 다른 계정이
 * 그 결제의 혜택을 받지 않는다(서버도 같은 값으로 대조한다).
 */
let accountToken: string | null = null;
let accountTokenOwner: string | null = null;
let accountTokenFetcher: (() => Promise<string | null>) | null = null;

/**
 * 로그인한 계정이 바뀔 때 App 이 부른다(`ownerId`가 null이면 로그아웃).
 * `fetcher`는 서버(`GET /api/billing/app-account-token`)에서 토큰을 받아 오는 함수다.
 */
export function setAdFreeAccountTokenSource(
  ownerId: string | null,
  fetcher: (() => Promise<string | null>) | null,
): void {
  if (ownerId !== accountTokenOwner) {
    accountToken = null;
    accountTokenOwner = ownerId;
  }
  accountTokenFetcher = fetcher;
}

/** 지금까지 받아 둔 토큰(아직 없으면 null). 화면·테스트가 읽기만 한다. */
export function currentAdFreeAccountToken(): string | null {
  return accountToken;
}

/** 로그인 직후 토큰을 미리 받아 둔다(결제 시트가 네트워크를 기다리지 않게). 실패는 조용하다. */
export function warmAdFreeAccountToken(): Promise<string | null> {
  return ensureAccountToken();
}

async function ensureAccountToken(): Promise<string | null> {
  if (accountToken) return accountToken;
  if (!accountTokenFetcher) return null;
  try {
    accountToken = normalizeAppAccountToken(await accountTokenFetcher());
  } catch {
    accountToken = null; // 네트워크가 없다: 결제 자체는 진행되고, 적용은 다음 확인에서 이어진다.
  }
  return accountToken;
}

/** 결제를 시작하기 직전에 계정 식별값을 확보한다(한 번 더 시도). */
async function ensurePurchaseAccountToken(): Promise<string | null> {
  const first = await ensureAccountToken();
  if (first) return first;
  await new Promise((resolve) => setTimeout(resolve, 400));
  return ensureAccountToken();
}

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
  // 결제 시트가 기다리는 중이면 '사용자가 지금 직접 결제한 것'이다. 시트가 닫혔으면 늦게 온 결제다.
  const settleSheet = purchaseResolver;
  const receiptToken = purchaseAccountToken(purchase, receipt);
  void (async () => {
    const mine = await ensureAccountToken();
    const decision = purchaseApplyDecision({
      receiptToken,
      accountToken: mine,
      explicit: Boolean(settleSheet),
      platform: purchasePlatform(),
    });
    if (decision !== 'apply') {
      // 다른 계정이 시작한 결제이거나, 누구 것인지 알 수 없는 예전 결제다. 적용하지도,
      // 트랜잭션을 마무리하지도 않는다(그 계정으로 로그인하면 그때 한 번 적용된다).
      if (settleSheet) {
        lastDeclineMessage = decision === 'skip_mismatch' ? OTHER_ACCOUNT_PURCHASE_MESSAGE : null;
        if (purchaseResolver === settleSheet) purchaseResolver = null;
        settleSheet(null);
      }
      return;
    }
    pendingPurchase = purchase; // 서버 검증이 끝난 뒤 finalizeAdFreePurchase()가 마무리한다.
    if (settleSheet) {
      if (purchaseResolver === settleSheet) purchaseResolver = null;
      settleSheet(receipt);
      return;
    }
    // 시트가 이미 닫혔다: 다음 앱 복귀·확인 때 서버 검증으로 이어진다.
    lateHandler?.(receipt);
  })();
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
        // 영수증이 null로 돌아온 이유(다른 계정 결제)를 구매 시트가 구분해 보여 준다(E).
        setPurchaseDeclineProvider(() => lastDeclineMessage);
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
  // 결제를 이 계정에 묶는 식별값(iOS `appAccountToken` / Android `obfuscatedAccountId`).
  const token = await ensurePurchaseAccountToken();
  // Android 는 이 값이 없으면 결제가 '누구 것인지' 알 수 없어 서버가 적용·승인하지 못한다.
  // 돈을 내고도 붙지 않는 결제를 시작하지 않는다(값을 못 받으면 한 번 더 시도한 뒤 포기).
  if (provider === 'google' && !token) throw new Error(IAP_ACCOUNT_ID_MISSING_MESSAGE);
  // 새 결제를 시작하면 지난 결제의 '다른 계정' 안내는 지운다.
  lastDeclineMessage = null;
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
          ? {
              // Play 는 이 값을 구매에 함께 보관해 `obfuscatedExternalAccountId` 로 돌려준다.
              // 서버는 그 값이 지금 계정의 값과 같을 때만 광고 제거를 켜고, 그 뒤 승인한다.
              request: { google: { skus: [AD_FREE_PRODUCT_ID], obfuscatedAccountId: token ?? undefined } },
              type: 'in-app' as const,
            }
          : {
              request: { apple: { sku: AD_FREE_PRODUCT_ID, appAccountToken: token ?? undefined } },
              type: 'in-app' as const,
            };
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
  // 자동 정리는 이 계정의 결제일 때만 한다. 예전 결제(토큰 없음)는 사용자가 직접 '구매 복원'을
  // 눌러서만 적용되고, 다른 계정이 시작한 결제는 그 계정으로 로그인했을 때 적용된다.
  const decision = purchaseApplyDecision({
    receiptToken: purchaseAccountToken(found, receipt),
    accountToken: await ensureAccountToken(),
    explicit: false,
    platform: purchasePlatform(),
  });
  if (decision !== 'apply') return false;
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

/** 서버가 이 결제를 적용하지 못했을 때(다른 계정·검증 실패) 마무리 대기에서 뺀다. */
export function clearPendingAdFreePurchase(): void {
  pendingPurchase = null;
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
