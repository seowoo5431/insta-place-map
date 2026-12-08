import test from 'node:test';
import assert from 'node:assert/strict';
import { createPendingOAuthStore, recoverPendingOAuth, PENDING_OAUTH_MAX_AGE_MS } from './pendingOAuth';
import { createAuthStorage, createMemorySecureStore } from './authStorage';
import { createApiClient } from '../api/client';
import { resumeSocialSignIn } from './authActions';
import { createOAuthSignIn } from './authProviders';

const request = { provider: 'kakao' as const, state: 'request-state', redirectUri: 'https://example.test/callback', createdAt: 1000 };

test('OAuth 콜드 스타트: 같은 기기 요청의 provider·state를 대조하고 한 번만 소비한다', async () => {
  const store = createPendingOAuthStore(createMemorySecureStore());
  await store.save(request);
  const recovered = await recoverPendingOAuth(store, 'pinmap://auth/kakao?code=test-code&state=request-state', 1001);
  assert.equal(recovered?.pending.redirectUri, request.redirectUri);
  assert.equal(recovered?.redirect.code, 'test-code');
  await assert.rejects(() => recoverPendingOAuth(store, 'pinmap://auth/kakao?code=test-code&state=request-state', 1001), /만료|확인/);
});

test('OAuth 콜드 스타트: 만료·미래 요청·다른 provider·다른 state는 거절한다', async () => {
  for (const [url, now] of [
    ['pinmap://auth/kakao?code=c&state=request-state', 1000 + PENDING_OAUTH_MAX_AGE_MS],
    ['pinmap://auth/kakao?code=c&state=request-state', 999],
    ['pinmap://auth/naver?code=c&state=request-state', 1001],
    ['pinmap://auth/kakao?code=c&state=other', 1001],
  ] as const) {
    const store = createPendingOAuthStore(createMemorySecureStore());
    await store.save(request);
    await assert.rejects(() => recoverPendingOAuth(store, url, now), /만료|확인/);
    assert.equal(await store.take(), null);
  }
});

test('OAuth 콜드 스타트: 일반 공유 링크는 로그인 요청을 소비하지 않는다', async () => {
  const store = createPendingOAuthStore(createMemorySecureStore());
  await store.save(request);
  assert.equal(await recoverPendingOAuth(store, 'pinmap://m/abcd2345', 1001), null);
  assert.equal((await store.take())?.state, request.state);
});

test('OAuth 콜드 스타트: 동시에 소비해도 하나만 얻는다', async () => {
  const store = createPendingOAuthStore(createMemorySecureStore());
  await store.save(request);
  const results = await Promise.all([store.take(), store.take()]);
  assert.equal(results.filter(Boolean).length, 1);
});

test('OAuth 콜드 스타트: 기존 로그인 API·키체인 저장 경로로 복원을 마친다', async () => {
  const pending = createPendingOAuthStore(createMemorySecureStore());
  await pending.save({ ...request, createdAt: Date.now() });
  const storage = createAuthStorage({ store: createMemorySecureStore() });
  const paths: string[] = [];
  const api = createApiClient({ baseUrl: 'https://example.test', fetchImpl: async (url) => {
    paths.push(url);
    return { ok: true, status: 200, headers: null, text: async () => JSON.stringify({ access_token: 'local-test-session', token_type: 'Bearer', expires_in: 3600, user: { id: 'test-user', provider: 'kakao', email: null, display_name: null, ad_free: false, created_at: '' } }) };
  } });
  const result = await resumeSocialSignIn(api, storage, pending, 'pinmap://auth/kakao?code=test-code&state=request-state');
  assert.equal(result?.user.provider, 'kakao');
  assert.equal((await storage.load())?.user.id, 'test-user');
  assert.deepEqual(paths, ['https://example.test/api/auth/kakao']);
  await assert.rejects(() => resumeSocialSignIn(api, storage, pending, 'pinmap://auth/kakao?code=test-code&state=request-state'));
  assert.equal(paths.length, 1);
});

test('OAuth 웜 스타트: 브라우저를 열기 전에 요청을 저장하고 완료 후 정리한다', async () => {
  const memory = createMemorySecureStore();
  const store = createPendingOAuthStore(memory);
  const handlers: ((event: { url: string }) => void)[] = [];
  const adapter = createOAuthSignIn('kakao', { clientId: 'test-client', pendingStore: store, timeoutMs: 500,
    linking: {
      addEventListener: (_type, handler) => { handlers.push(handler); return { remove() {} }; },
      openURL: async (url) => {
        assert.equal(Object.keys(memory.dump()).length, 1);
        const state = new URL(url).searchParams.get('state');
        handlers.forEach((handler) => handler({ url: `pinmap://auth/kakao?code=c&state=${state}` }));
        return true;
      },
    },
  });
  assert.equal((await adapter.signIn())?.code, 'c');
  assert.deepEqual(memory.dump(), {});
});

test('OAuth 콜드 스타트: 취소된 세대의 늦은 응답은 저장하지 않는다', async () => {
  const pending = createPendingOAuthStore(createMemorySecureStore());
  await pending.save({ ...request, createdAt: Date.now() });
  const storage = createAuthStorage({ store: createMemorySecureStore() });
  let current = true;
  const api = createApiClient({ baseUrl: 'https://example.test', fetchImpl: async () => {
    current = false;
    return { ok: true, status: 200, headers: null, text: async () => JSON.stringify({ access_token: 'stale-test-session', token_type: 'Bearer', expires_in: 3600, user: { id: 'stale-test-user', provider: 'kakao', email: null, display_name: null, ad_free: false, created_at: '' } }) };
  } });
  const result = await resumeSocialSignIn(api, storage, pending, 'pinmap://auth/kakao?code=c&state=request-state', { isCurrent: () => current });
  assert.equal(result, null);
  assert.equal(await storage.load(), null);
  assert.equal(api.getAccessToken(), null);
});
