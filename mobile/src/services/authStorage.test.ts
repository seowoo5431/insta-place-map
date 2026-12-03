import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTH_SESSION_KEY,
  authSessionStorageKey,
  createAuthStorage,
  createMemorySecureStore,
  isSessionExpired,
  parseStoredSession,
  toStoredSession,
  type StoredSession,
} from './authStorage';
import type { AuthResponse } from '../api/types';

const USER = {
  id: 'u_1',
  provider: 'apple',
  email: 'me@privaterelay.appleid.com',
  display_name: '서우',
  ad_free: false,
  created_at: '2026-12-01T10:00:00+09:00',
};

function loginResponse(overrides: Partial<AuthResponse> = {}): AuthResponse {
  return {
    access_token: 'header.payload.signature',
    token_type: 'Bearer',
    expires_in: 604800,
    user: USER,
    ...overrides,
  };
}

test('save → load: 토큰·사용자 정보를 키체인 한 칸에 저장하고 그대로 복원한다', async () => {
  const store = createMemorySecureStore();
  const storage = createAuthStorage({ store, now: () => 1_000_000 });

  const saved = await storage.save(loginResponse());
  assert.equal(saved.expires_at, 1_000_000 + 604800 * 1000);
  // 저장은 사람이 읽을 수 있는 JSON 한 덩어리(반쪽 세션이 생기지 않는다).
  const raw = store.dump()[AUTH_SESSION_KEY];
  assert.ok(raw);
  assert.equal(JSON.parse(raw ?? '{}').user.id, 'u_1');

  const loaded = await storage.load();
  assert.equal(loaded?.access_token, 'header.payload.signature');
  assert.equal(loaded?.user.display_name, '서우');
});

test('load: 만료된 세션은 지우고 null 을 준다(서버 왕복 없이 로그인 화면으로)', async () => {
  const store = createMemorySecureStore();
  const storage = createAuthStorage({ store, now: () => 1_000 });
  await storage.save(loginResponse());

  const later = createAuthStorage({ store, now: () => 1_000 + 604800 * 1000 + 1 });
  assert.equal(await later.load(), null);
  assert.deepEqual(store.dump(), {});
});

test('load: 깨진 JSON·형식 오류는 조용히 지우고 null(앱 시작 경로에서 던지지 않는다)', async () => {
  for (const broken of ['{not json', 'null', '{"access_token":"","user":{}}', '{"access_token":"t"}']) {
    const store = createMemorySecureStore({ [AUTH_SESSION_KEY]: broken });
    const storage = createAuthStorage({ store });
    assert.equal(await storage.load(), null, broken);
    assert.deepEqual(store.dump(), {}, broken);
  }
});

test('load: 키체인을 읽지 못해도 예외 없이 null', async () => {
  const store = createMemorySecureStore();
  await createAuthStorage({ store }).save(loginResponse());
  store.failGet = true;
  assert.equal(await createAuthStorage({ store }).load(), null);
});

test('clear: 저장본을 지운다. 두 번 불러도 안전하다', async () => {
  const store = createMemorySecureStore();
  const storage = createAuthStorage({ store });
  await storage.save(loginResponse());
  await storage.clear();
  await storage.clear();
  assert.deepEqual(store.dump(), {});
});

test('save: 이미 저장 형태인 세션은 만료 시각을 그대로 유지한다(사용자 정보만 갱신)', async () => {
  const store = createMemorySecureStore();
  const storage = createAuthStorage({ store, now: () => 5_000 });
  const previous: StoredSession = {
    access_token: 'token',
    token_type: 'Bearer',
    expires_at: 9_000,
    user: { ...USER, display_name: '예전 이름' },
  };
  const saved = await storage.save({ ...previous, user: { ...USER, display_name: '새 이름', ad_free: true } });
  assert.equal(saved.expires_at, 9_000);
  assert.equal(saved.user.display_name, '새 이름');
  assert.equal((await storage.load())?.user.ad_free, true);
});

test('toStoredSession: 빈 토큰·사용자 정보 없는 응답은 저장하지 않는다', () => {
  assert.throws(() => toStoredSession(loginResponse({ access_token: '  ' })));
  assert.throws(() => toStoredSession({ ...loginResponse(), user: null as unknown as AuthResponse['user'] }));
});

test('parseStoredSession/isSessionExpired: 만료 시각이 없으면 서버 판정에 맡긴다', () => {
  const session = parseStoredSession(
    JSON.stringify({ access_token: 't', token_type: 'Bearer', expires_at: null, user: USER }),
  );
  assert.ok(session);
  assert.equal(session?.expires_at, null);
  assert.equal(isSessionExpired(session as StoredSession, 9_999_999_999), false);
});

test('늦은 로그아웃 삭제가 새 로그인 저장을 지우지 않도록 쓰기 순서를 보장한다', async () => {
  let value: string | null = null;
  let releaseDelete!: () => void;
  const deleting = new Promise<void>((resolve) => { releaseDelete = resolve; });
  const storage = createAuthStorage({ store: {
    getItemAsync: async () => value,
    setItemAsync: async (_key, next) => { value = next; },
    deleteItemAsync: async () => { await deleting; value = null; },
  } });
  const clear = storage.clear();
  await Promise.resolve();
  const save = storage.save({ access_token: 'new-test-session', token_type: 'Bearer', expires_at: null, user: {
    id: 'new-user', provider: 'guest', email: null, display_name: null, ad_free: false, created_at: '',
  } });
  await Promise.resolve();
  releaseDelete();
  await Promise.all([clear, save]);
  assert.equal((await storage.load())?.access_token, 'new-test-session');
});

test('개발 API의 세션은 기존 운영 세션을 읽거나 지우지 않는다', async () => {
  assert.equal(authSessionStorageKey('https://pinmap-api.onrender.com'), AUTH_SESSION_KEY);
  const localKey = authSessionStorageKey('http://127.0.0.1:8767');
  assert.notEqual(localKey, AUTH_SESSION_KEY);
  assert.match(localKey, /^[A-Za-z0-9._-]+$/);
  assert.notEqual(localKey, authSessionStorageKey('http://127.0.0.1:8768'));
  const store = createMemorySecureStore();
  const production = createAuthStorage({ store });
  const local = createAuthStorage({ store, key: localKey });
  await production.save(loginResponse());
  assert.equal(await local.load(), null);
  await local.save(loginResponse({ user: { ...USER, id: 'local_guest' } }));
  await local.clear();
  assert.equal((await production.load())?.user.id, USER.id);
});
