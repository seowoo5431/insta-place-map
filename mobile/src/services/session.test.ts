import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type FetchLike, type HttpResponseLike, type RequestInitLike } from '../api/client';
import { AUTH_SESSION_KEY, createAuthStorage, createMemorySecureStore } from './authStorage';
import { restoreSession } from './session';

const USER = {
  id: 'u_1',
  provider: 'apple',
  email: 'me@privaterelay.appleid.com',
  display_name: '서우',
  ad_free: false,
  created_at: '2026-12-01T10:00:00+09:00',
};

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

function seedSession(expiresAt: number | null = null) {
  const store = createMemorySecureStore({
    [AUTH_SESSION_KEY]: JSON.stringify({
      access_token: 'stored.token.value',
      token_type: 'Bearer',
      expires_at: expiresAt,
      user: USER,
    }),
  });
  return { store, storage: createAuthStorage({ store }) };
}

function setup(response: HttpResponseLike | ((url: string, init: RequestInitLike) => Promise<HttpResponseLike>)) {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return typeof response === 'function' ? response(url, init) : response;
  };
  const api = createApiClient({ baseUrl: 'http://127.0.0.1:8000', fetchImpl });
  return { api, calls };
}

test('복원: 저장된 세션이 없으면 서버를 부르지 않고 로그인 화면(anonymous)', async () => {
  const { storage } = seedSession();
  await storage.clear();
  const { api, calls } = setup(jsonResponse({ user: USER, stats: { total: 0, before: 0, visited: 0, samples: 0 } }));

  const result = await restoreSession(api, storage);
  assert.equal(result.status, 'anonymous');
  assert.equal(result.cleared, false);
  assert.equal(calls.length, 0);
  assert.equal(api.getAccessToken(), null);
});

test('복원: 유효한 토큰이면 /api/auth/me 로 확인하고 사용자 정보를 최신으로 맞춘다', async () => {
  const { storage, store } = seedSession();
  const me = { user: { ...USER, display_name: '새 이름', ad_free: true }, stats: { total: 3, before: 2, visited: 1, samples: 0 } };
  const { api, calls } = setup(jsonResponse(me));

  const result = await restoreSession(api, storage);
  assert.equal(result.status, 'authenticated');
  assert.equal(result.offline, false);
  assert.equal(result.me?.stats.total, 3);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/me');
  assert.equal(calls[0]?.init.headers.Authorization, 'Bearer stored.token.value');
  assert.equal(result.session?.user.ad_free, true);
  assert.equal(JSON.parse(store.dump()[AUTH_SESSION_KEY] ?? '{}').user.display_name, '새 이름');
});

test('복원: 401(만료·삭제된 계정)이면 저장본을 지우고 로그인 화면으로 돌린다', async () => {
  const { storage, store } = seedSession();
  const { api } = setup(jsonResponse({ error: { code: 'token_expired', message: '로그인 유효 시간이 지났어요. 다시 로그인해 주세요.' } }, 401));

  const result = await restoreSession(api, storage);
  assert.equal(result.status, 'anonymous');
  assert.equal(result.cleared, true);
  assert.match(result.message ?? '', /다시 로그인/);
  assert.deepEqual(store.dump(), {});
  assert.equal(api.getAccessToken(), null);
});

test('복원: 네트워크 오류는 로그아웃이 아니다 — 저장된 로그인으로 계속 쓴다', async () => {
  const { storage, store } = seedSession();
  const { api } = setup(async () => {
    throw new Error('offline');
  });

  const result = await restoreSession(api, storage);
  assert.equal(result.status, 'authenticated');
  assert.equal(result.offline, true);
  assert.equal(result.session?.access_token, 'stored.token.value');
  assert.ok(store.dump()[AUTH_SESSION_KEY]);
  assert.equal(api.getAccessToken(), 'stored.token.value');
});

test('복원: 기기에 남은 토큰이 이미 만료됐으면 서버를 부르지 않고 지운다', async () => {
  const { storage } = seedSession(Date.now() - 1000);
  const { api, calls } = setup(jsonResponse({ user: USER, stats: {} }));

  const result = await restoreSession(api, storage);
  assert.equal(result.status, 'anonymous');
  assert.equal(calls.length, 0);
});
