import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type HttpResponseLike } from '../api/client';
import {
  adsEnabled,
  adsReady,
  initializeAdsWith,
  resetAdsStateForTests,
  REWARDED_WATCH_TIMEOUT_MS,
  setAdsEnabled,
  shouldRequestAds,
  showRewardedWith,
  type AdsModuleLike,
} from './adsCore';

/** Google 공식 테스트 광고 단위 ID만 쓴다(실제 광고 요청 없음). */
const TEST_REWARDED_ID = 'ca-app-pub-3940256099942544/5224354917';
const TEST_BANNER_ID = 'ca-app-pub-3940256099942544/6300978111';

interface Calls {
  config: number;
  consent: number;
  initialize: number;
  requests: string[];
  order: string[];
}

function newCalls(): Calls {
  return { config: 0, consent: 0, initialize: 0, requests: [], order: [] };
}

function fakeAdsModule(calls: Calls, options: { failInit?: boolean; adEvent?: 'rewarded' | 'error' } = {}): AdsModuleLike {
  return {
    MaxAdContentRating: { PG: 'PG' },
    AdsConsent: {
      requestInfoUpdate: async () => {
        calls.consent += 1;
        calls.order.push('consent');
      },
      loadAndShowConsentFormIfRequired: async () => {
        calls.order.push('consent-form');
      },
    },
    default: () => ({
      setRequestConfiguration: async () => {
        calls.config += 1;
        calls.order.push('config');
      },
      initialize: async () => {
        calls.initialize += 1;
        calls.order.push('initialize');
        if (options.failInit) throw new Error('init failed');
      },
    }),
    AdEventType: { CLOSED: 'closed', ERROR: 'error' },
    RewardedAdEventType: { LOADED: 'loaded', EARNED_REWARD: 'earned' },
    RewardedAd: {
      createForAdRequest: (unitId: string) => {
        calls.requests.push(unitId);
        const listeners = new Map<string, () => void>();
        return {
          addAdEventListener: (event: string, handler: () => void) => {
            listeners.set(event, handler);
            return () => listeners.delete(event);
          },
          load: () => {
            // 로드 결과를 다음 틱에 알린다(실패해도 앱은 계속 동작해야 한다).
            setTimeout(() => {
              if (options.adEvent === 'error') {
                listeners.get('error')?.();
                return;
              }
              listeners.get('loaded')?.();
              setTimeout(() => listeners.get('earned')?.(), 0);
            }, 0);
          },
          show: async () => undefined,
        };
      },
    },
  };
}

/** 로드가 느리고 광고 길이도 긴 경우(예: 3초 로드 + 26초 시청)를 흉내 낸다. */
function slowAdsModule(calls: Calls, options: { loadMs: number; watchMs: number }): AdsModuleLike {
  return {
    MaxAdContentRating: { PG: 'PG' },
    AdEventType: { CLOSED: 'closed', ERROR: 'error' },
    RewardedAdEventType: { LOADED: 'loaded', EARNED_REWARD: 'earned' },
    default: () => ({
      initialize: async () => {
        calls.initialize += 1;
      },
    }),
    RewardedAd: {
      createForAdRequest: (unitId: string) => {
        calls.requests.push(unitId);
        const listeners = new Map<string, () => void>();
        return {
          addAdEventListener: (event: string, handler: () => void) => {
            listeners.set(event, handler);
            return () => listeners.delete(event);
          },
          load: () => {
            setTimeout(() => listeners.get('loaded')?.(), options.loadMs);
          },
          show: async () => {
            // 광고를 보는 시간이 지나야 보상 이벤트가 온다.
            setTimeout(() => listeners.get('earned')?.(), options.watchMs);
          },
        };
      },
    },
  };
}

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

test.afterEach(() => {
  resetAdsStateForTests();
});

test('광고가 꺼져 있으면 초기화·배너·보상형 요청이 0회다', async () => {
  const calls = newCalls();
  const module = fakeAdsModule(calls);
  setAdsEnabled(false);

  assert.equal(adsEnabled(), false);
  assert.equal(adsReady(), false);
  assert.equal(shouldRequestAds(true), false, '광고가 꺼졌으면 배너도 요청하지 않는다');

  assert.equal(await initializeAdsWith(module), false);
  assert.equal(await showRewardedWith(module, TEST_REWARDED_ID), 'unavailable');

  assert.deepEqual(calls, { config: 0, consent: 0, initialize: 0, requests: [], order: [] });
});

test('광고가 켜지면 설정·동의를 먼저 하고, 초기화 성공 뒤에만 준비 완료가 된다', async () => {
  const calls = newCalls();
  const module = fakeAdsModule(calls);
  setAdsEnabled(true);

  assert.equal(adsReady(), false);
  assert.equal(shouldRequestAds(true), false, '초기화 전에는 배너를 요청하지 않는다');
  assert.equal(await initializeAdsWith(module), true);

  assert.equal(adsReady(), true);
  assert.equal(shouldRequestAds(true), true);
  assert.deepEqual(calls.order, ['config', 'consent', 'consent-form', 'initialize']);
  assert.equal(calls.initialize, 1);

  const outcome = await showRewardedWith(module, TEST_REWARDED_ID);
  assert.equal(outcome, 'rewarded');
  assert.equal(calls.requests[0], TEST_REWARDED_ID);
});

test('초기화가 실패하면 광고를 요청하지 않고 준비 완료가 되지 않는다', async () => {
  const calls = newCalls();
  const module = fakeAdsModule(calls, { failInit: true });
  setAdsEnabled(true);

  assert.equal(await initializeAdsWith(module), false);
  assert.equal(adsReady(), false);
  assert.equal(shouldRequestAds(true), false);
  assert.equal(await showRewardedWith(module, TEST_REWARDED_ID), 'unavailable');
  assert.equal(calls.requests.length, 0);
  // 실패 뒤 다시 부르면 한 번 더 시도할 수 있다(그래도 광고 요청은 0회).
  assert.ok(calls.initialize >= 1);
});

test('광고가 없어 로드가 실패해도 검색·저장은 정상 동작한다', async () => {
  const calls = newCalls();
  const module = fakeAdsModule(calls, { adEvent: 'error' });
  setAdsEnabled(true);

  assert.equal(await initializeAdsWith(module), true);
  assert.equal(await showRewardedWith(module, TEST_REWARDED_ID), 'error');
  assert.equal(calls.requests.length, 1);

  // 같은 시점에 장소 검색·저장 API 는 광고 모듈과 무관하게 그대로 성공한다.
  const saved: string[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (url, init) => {
      if (url.includes('/api/places/search')) return jsonResponse({ items: [{ name: '어니언 성수' }] });
      if (url.includes('/api/places') && init.method === 'POST') {
        saved.push(String(init.body));
        return jsonResponse({ id: 'pl_1', name: '어니언 성수' }, 201);
      }
      return jsonResponse({}, 404);
    },
  });
  const searched = await api.searchPlaces('어니언 성수');
  assert.equal(searched.items[0]?.name, '어니언 성수');
  const created = await api.createPlace({ name: '어니언 성수', region: '성수동', category: '카페' });
  assert.equal(created.id, 'pl_1');
  assert.equal(saved.length, 1);
});

test('광고가 꺼져 있어도 검색·저장 API 는 그대로 동작한다', async () => {
  setAdsEnabled(false);
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (url) => {
      if (url.includes('/api/places/search')) return jsonResponse({ items: [{ name: '성수 카페' }] });
      return jsonResponse({ id: 'pl_2', name: '성수 카페' }, 201);
    },
  });
  const searched = await api.searchPlaces('성수 카페');
  assert.equal(searched.items.length, 1);
  const created = await api.createPlace({ name: '성수 카페', region: '성수동', category: '카페' });
  assert.equal(created.id, 'pl_2');
});

test('보상형 광고를 동시에 불러도 초기화는 한 번만 한다', async () => {
  const calls = newCalls();
  const module = fakeAdsModule(calls);
  setAdsEnabled(true);

  await Promise.all([initializeAdsWith(module), initializeAdsWith(module)]);
  await showRewardedWith(module, TEST_REWARDED_ID);

  assert.equal(calls.initialize, 1);
  assert.equal(calls.requests[0], TEST_REWARDED_ID);
});

test('로드가 늦고 광고가 길어도(3초 로드 + 26초 시청) 20초 타이머가 시청을 끊지 않는다', async (t) => {
  // 3차 점검 #1: 예전에는 LOADED 에서 20초 로드 타이머를 지우지 않아, 로드+시청이 20초를
  // 넘으면 시청 도중 'error'로 끝나 서버 보상 요청이 아예 가지 않았다.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = newCalls();
  const module = slowAdsModule(calls, { loadMs: 3_000, watchMs: 26_000 });
  setAdsEnabled(true);
  assert.equal(await initializeAdsWith(module), true);

  const outcome = showRewardedWith(module, TEST_REWARDED_ID);
  // showRewardedWith 는 초기화 확인(await) 뒤에 광고를 만든다 — 타이머가 등록되도록 마이크로태스크를 먼저 흘려 보낸다.
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(3_000); // 광고 로드 완료(예전 코드라면 여기서 20초 타이머가 남아 있다)
  t.mock.timers.tick(20_000); // 예전 로드 타이머가 만료되던 시점 — 시청 20초
  t.mock.timers.tick(6_000); // 26초 시청 완료 → EARNED_REWARD

  assert.equal(await outcome, 'rewarded');
  assert.equal(calls.requests.length, 1);
  assert.equal(calls.requests[0], TEST_REWARDED_ID);
});

test('보상 이벤트가 끝내 오지 않으면 3분 안전 타이머가 error 로 정리한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = newCalls();
  const module = slowAdsModule(calls, { loadMs: 1_000, watchMs: 10 * 60_000 });
  setAdsEnabled(true);
  assert.equal(await initializeAdsWith(module), true);

  const outcome = showRewardedWith(module, TEST_REWARDED_ID);
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(1_000);
  // 20초 로드 타이머는 이미 지워졌고, 3분 시청 타이머는 아직 살아 있다.
  t.mock.timers.tick(REWARDED_WATCH_TIMEOUT_MS - 1_000);
  t.mock.timers.tick(1_000);

  assert.equal(await outcome, 'error');
});

test('테스트 광고 단위 ID를 그대로 쓴다(실제 광고 아님)', () => {
  assert.match(TEST_REWARDED_ID, /^ca-app-pub-3940256099942544\//);
  assert.match(TEST_BANNER_ID, /^ca-app-pub-3940256099942544\//);
});
