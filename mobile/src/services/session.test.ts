import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type FetchLike, type HttpResponseLike, type RequestInitLike } from '../api/client';
import { AUTH_SESSION_KEY, createAuthStorage, createMemorySecureStore } from './authStorage';
import { DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS, restoreSession } from './session';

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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

test('복원: 늦은 성공 응답은 새 로그인 토큰·저장본을 덮어쓰지 않는다', async () => {
  const { storage, store } = seedSession();
  const pending = deferred<HttpResponseLike>();
  const { api } = setup(() => pending.promise);
  let current = true;

  const restoring = restoreSession(api, storage, { isCurrent: () => current });
  await Promise.resolve();
  const newer = { ...USER, display_name: '새 로그인' };
  await storage.save({ access_token: 'new.token.value', token_type: 'Bearer', expires_at: null, user: newer });
  api.setAccessToken('new.token.value');
  current = false;
  pending.resolve(jsonResponse({ user: { ...USER, display_name: '늦은 서버 이름' }, stats: { total: 1, before: 0, visited: 0, samples: 0 } }));

  const result = await restoring;
  assert.equal(result.cancelled, true);
  assert.equal(api.getAccessToken(), 'new.token.value');
  assert.equal(JSON.parse(store.dump()[AUTH_SESSION_KEY] ?? '{}').user.display_name, '새 로그인');
});

test('복원: 늦은 401은 새 로그인 토큰·저장본을 지우지 않는다', async () => {
  const { storage, store } = seedSession();
  const pending = deferred<HttpResponseLike>();
  const { api } = setup(() => pending.promise);
  let current = true;

  const restoring = restoreSession(api, storage, { isCurrent: () => current });
  await Promise.resolve();
  const newer = { ...USER, display_name: '새 로그인' };
  await storage.save({ access_token: 'new.token.value', token_type: 'Bearer', expires_at: null, user: newer });
  api.setAccessToken('new.token.value');
  current = false;
  pending.resolve(jsonResponse({ error: { code: 'token_expired', message: 'old token expired' } }, 401));

  const result = await restoring;
  assert.equal(result.cancelled, true);
  assert.equal(result.cleared, false);
  assert.equal(api.getAccessToken(), 'new.token.value');
  assert.equal(JSON.parse(store.dump()[AUTH_SESSION_KEY] ?? '{}').access_token, 'new.token.value');
});

test('복원: 느린 /me는 제한 시간 뒤 캐시 로그인으로 계속하고 요청을 중단한다', async () => {
  const { storage, store } = seedSession();
  const pending = deferred<HttpResponseLike>();
  let signal: AbortSignal | undefined;
  const { api } = setup((_url, init) => {
    signal = init.signal;
    return pending.promise;
  });

  const result = await restoreSession(api, storage, { verificationTimeoutMs: 10 });
  assert.equal(result.status, 'authenticated');
  assert.equal(result.offline, true);
  assert.equal(result.timedOut, true);
  assert.equal(result.session?.access_token, 'stored.token.value');
  assert.equal(signal?.aborted, true);
  assert.ok(store.dump()[AUTH_SESSION_KEY]);
  pending.reject(new Error('aborted after timeout'));
});

test('복원: 제한 시간보다 먼저 확정된 401은 캐시 로그인이 아니라 로그아웃이다', async () => {
  const { storage } = seedSession();
  const { api } = setup(jsonResponse({ error: { code: 'token_expired', message: 'expired' } }, 401));

  const result = await restoreSession(api, storage, { verificationTimeoutMs: 50 });
  assert.equal(result.status, 'anonymous');
  assert.equal(result.cleared, true);
  assert.equal(result.timedOut, false);
});


test('기본 세션 확인 상한은 8초 — 서버가 조금 느려도 매번 지연 안내를 띄우지 않는다', () => {
  // 2026-12-08 이전에는 2초였고, 실서버 /api/auth/me(4.4초)가 매 실행마다 끊겼다.
  assert.ok(DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS >= 8_000);
  assert.ok(DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS <= 10_000);
});

test('복원: 저장본이 살아 있으면 서버 확인 전에 onStoredSession 으로 먼저 알린다(지도를 먼저 그린다)', async () => {
  const { storage } = seedSession(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pending = deferred<HttpResponseLike>();
  const { api, calls } = setup(() => pending.promise);
  const seen: string[] = [];

  const restoring = restoreSession(api, storage, {
    onStoredSession: (stored) => seen.push(`${stored.user.id}:${api.getAccessToken() ?? ''}`),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  // 서버 응답이 오기 전에 이미 알렸다.
  assert.deepEqual(seen, [`u_1:stored.token.value`]);
  assert.equal(calls.length, 1, '확인 요청은 그대로 나간다');

  pending.resolve(jsonResponse({ user: { ...USER, display_name: '서버 이름' }, stats: { total: 0, before: 0, visited: 0, samples: 0 } }));
  const result = await restoring;
  assert.equal(result.status, 'authenticated');
  assert.equal(result.session?.user.display_name, '서버 이름');
  assert.equal(seen.length, 1, '한 번만 알린다');
});

test('복원: 저장본 만료가 1분 안쪽이면 먼저 그리지 않는다(곧 끊길 로그인으로 지도를 열지 않게)', async () => {
  const { storage } = seedSession(Date.now() + 30_000);
  const { api } = setup(jsonResponse({ user: USER, stats: { total: 0, before: 0, visited: 0, samples: 0 } }));
  const seen: string[] = [];
  await restoreSession(api, storage, { onStoredSession: (stored) => seen.push(stored.user.id) });
  assert.deepEqual(seen, []);
});

test('복원: 확인이 401이면 먼저 그린 화면을 로그인으로 되돌릴 수 있게 anonymous 를 돌려준다', async () => {
  const { storage } = seedSession(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const { api } = setup(jsonResponse({ error: { code: 'token_expired', message: '만료' } }, 401));
  const seen: string[] = [];
  const result = await restoreSession(api, storage, { onStoredSession: (stored) => seen.push(stored.user.id) });
  assert.deepEqual(seen, ['u_1']);
  assert.equal(result.status, 'anonymous');
  assert.equal(result.cleared, true);
});
