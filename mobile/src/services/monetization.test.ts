import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type RequestInitLike } from '../api/client';
import {
  AD_FREE_PRODUCT_ID,
  formatKrw,
  OTHER_ACCOUNT_PURCHASE_MESSAGE,
  loadStoreReceipt,
  purchaseProviderForPlatform,
  requestAdFreePurchase,
  resetPurchaseDeclineProvider,
  resetStoreReceiptProvider,
  setPurchaseDeclineProvider,
  setStoreReceiptProvider,
  shouldShowAds,
} from './monetization';

function clientWith(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(body),
      };
    },
  });
  return { api, calls };
}

test('purchaseProviderForPlatform: iOS는 Apple, Android는 Google, 그 외 테스트', () => {
  assert.equal(purchaseProviderForPlatform('ios'), 'apple');
  assert.equal(purchaseProviderForPlatform('android'), 'google');
  assert.equal(purchaseProviderForPlatform('web'), 'test');
});

test('formatKrw: 천 단위 쉼표', () => {
  assert.equal(formatKrw(4900), '4,900원');
  assert.equal(formatKrw(49000), '49,000원');
  assert.equal(formatKrw(0), '0원');
});

test('shouldShowAds: 광고 제거 계정에는 슬롯을 그리지 않는다', () => {
  assert.equal(shouldShowAds(false), true);
  assert.equal(shouldShowAds(true), false);
});

test('requestAdFreePurchase: 영수증을 서버로 보내고 결과를 그대로 준다', async () => {
  const response = {
    ad_free: true,
    verified: true,
    mode: 'test',
    provider: 'test',
    product_id: AD_FREE_PRODUCT_ID,
    user: { id: 'us_1', provider: 'guest', email: null, display_name: '게스트', ad_free: true, created_at: '' },
    message: '광고 제거를 적용했어요.',
  };
  const { api, calls } = clientWith(response);
  setStoreReceiptProvider(async () => 'receipt-123');

  const result = await requestAdFreePurchase(api, 'apple');
  assert.equal(result.ad_free, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/billing/ad-free/verify');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    provider: 'apple',
    receipt: 'receipt-123',
    product_id: AD_FREE_PRODUCT_ID,
    // 자동 경로(결제 시트·늦은 결제)는 복원 요청이 아니다(7차 점검).
    restore: false,
  });
});

test('requestAdFreePurchase: 결제가 완료되지 않았으면 서버를 부르지 않는다', async () => {
  const { api, calls } = clientWith({});
  setStoreReceiptProvider(async () => null);
  await assert.rejects(() => requestAdFreePurchase(api, 'google'), /결제를 완료하지 못했어요/);
  assert.equal(calls.length, 0);
});

test('requestAdFreePurchase: 검증 실패는 오류로 전해진다', async () => {
  const { api } = clientWith(
    { error: { code: 'receipt_verifier_unavailable', message: '영수증 검증이 아직 연결되지 않았어요.' } },
    503,
  );
  setStoreReceiptProvider(async () => 'receipt');
  await assert.rejects(() => requestAdFreePurchase(api, 'apple'), /영수증 검증이 아직 연결되지 않았어요/);
});

test('스토어 연결이 없으면 가짜 영수증을 만들지 않고 서버 요청도 하지 않는다', async () => {
  resetStoreReceiptProvider();
  const { api, calls } = clientWith({ ad_free: true });
  for (const provider of ['apple', 'google', 'test'] as const) {
    await assert.rejects(() => requestAdFreePurchase(api, provider), /스토어 결제가 아직 연결되지 않았어요/);
  }
  assert.equal(calls.length, 0);
  setStoreReceiptProvider(async (provider) => `store-${provider}`);
  assert.equal(await loadStoreReceipt('google'), 'store-google');
  resetStoreReceiptProvider();
});

test('requestAdFreePurchase: 다른 계정에서 시작한 결제는 구분된 안내를 낸다(6차 E)', async () => {
  const { api, calls } = clientWith({});
  setStoreReceiptProvider(async () => null);
  setPurchaseDeclineProvider(() => OTHER_ACCOUNT_PURCHASE_MESSAGE);
  await assert.rejects(() => requestAdFreePurchase(api, 'apple'), /다른 계정에서 시작한 결제/);
  assert.equal(calls.length, 0, '서버 검증을 부르지 않는다');
  resetPurchaseDeclineProvider();
});

test('requestAdFreePurchase: 이유가 없으면 기존 안내를 유지한다', async () => {
  const { api } = clientWith({});
  setStoreReceiptProvider(async () => null);
  setPurchaseDeclineProvider(() => null);
  await assert.rejects(() => requestAdFreePurchase(api, 'apple'), /결제를 완료하지 못했어요/);
  resetPurchaseDeclineProvider();
});

test('OTHER_ACCOUNT_PURCHASE_MESSAGE: 로그인하면 적용된다고 안내한다', () => {
  assert.match(OTHER_ACCOUNT_PURCHASE_MESSAGE, /다른 계정/);
  assert.match(OTHER_ACCOUNT_PURCHASE_MESSAGE, /로그인/);
});
