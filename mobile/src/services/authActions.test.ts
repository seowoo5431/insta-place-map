import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type FetchLike, type HttpResponseLike, type RequestInitLike } from '../api/client';
import { AUTH_SESSION_KEY, createAuthStorage, createMemorySecureStore } from './authStorage';
import { deleteAccount, deletionMessage, signInWithApple, signInWithGoogle, signInWithGuest, signOut } from './authActions';
import { AuthProviderUnavailableError, createCallbackGoogleSignIn, createExpoAppleSignIn, providerLabel } from './authProviders';

const USER = {
  id: 'u_1',
  provider: 'guest',
  email: null,
  display_name: '게스트',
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

function loginBody() {
  return { access_token: 'jwt.token.value', token_type: 'Bearer', expires_in: 604800, user: USER };
}

function setup(handler: (url: string, init: RequestInitLike) => HttpResponseLike = () => jsonResponse(loginBody())) {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  const api = createApiClient({ baseUrl: 'http://127.0.0.1:8000', fetchImpl });
  const store = createMemorySecureStore();
  const storage = createAuthStorage({ store });
  return { api, calls, store, storage };
}

const appleAdapter = (credential: { identityToken: string; displayName: string | null; email: string | null } | null) => ({
  isAvailable: async () => true,
  signIn: async () => credential,
});

test('게스트 로그인: POST /api/auth/guest → 토큰을 클라이언트·키체인에 넣는다', async () => {
  const { api, calls, store, storage } = setup();
  const session = await signInWithGuest(api, storage);

  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/guest');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(calls[0]?.init.body, JSON.stringify({ display_name: null }));
  assert.equal(session.user.id, 'u_1');
  assert.equal(api.getAccessToken(), 'jwt.token.value');
  assert.ok(store.dump()[AUTH_SESSION_KEY]);

  // 로그인 뒤 요청에는 자동으로 Bearer 가 붙는다.
  await api.getMe().catch(() => undefined);
  assert.equal(calls[1]?.init.headers.Authorization, 'Bearer jwt.token.value');
});

test('Apple 로그인: identity token·이름·이메일을 서버로 보낸다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'apple' } }));
  const session = await signInWithApple(
    api,
    storage,
    appleAdapter({ identityToken: 'apple.identity.token', displayName: '김서우', email: 'me@privaterelay.appleid.com' }),
  );

  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/apple');
  assert.deepEqual(JSON.parse(calls[0]?.init.body ?? '{}'), {
    identity_token: 'apple.identity.token',
    display_name: '김서우',
    email: 'me@privaterelay.appleid.com',
  });
  assert.equal(session?.user.provider, 'apple');
});

test('Apple 로그인: 사용자가 창을 닫으면 요청 없이 null(오류 아님)', async () => {
  const { api, calls, store, storage } = setup();
  assert.equal(await signInWithApple(api, storage, appleAdapter(null)), null);
  assert.equal(calls.length, 0);
  assert.deepEqual(store.dump(), {});
});

test('Google 로그인: 외부 OAuth idToken 을 서버에서 검증한다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'google' } }));
  const google = createCallbackGoogleSignIn(async () => ({ idToken: 'google.id.token', displayName: null, email: 'me@gmail.com' }));
  const session = await signInWithGoogle(api, storage, google);

  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/google');
  assert.deepEqual(JSON.parse(calls[0]?.init.body ?? '{}'), {
    id_token: 'google.id.token',
    display_name: null,
    email: 'me@gmail.com',
  });
  assert.equal(session?.user.provider, 'google');
});

test('Google 로그인: 콜백이 연결되지 않았으면 가짜 로그인 대신 안내 메시지를 던진다', async () => {
  const { api, calls, storage } = setup();
  const google = createCallbackGoogleSignIn(null);
  assert.equal(await google.isAvailable(), false);
  await assert.rejects(
    () => signInWithGoogle(api, storage, google),
    (error: unknown) => {
      assert.ok(error instanceof AuthProviderUnavailableError);
      assert.match(error.message, /아직 연결되지 않았어요/);
      return true;
    },
  );
  assert.equal(calls.length, 0);
});

test('로그아웃: 기기의 토큰만 지운다(서버 호출 없음)', async () => {
  const { api, calls, store, storage } = setup();
  await signInWithGuest(api, storage);
  await signOut(api, storage);

  assert.equal(calls.length, 1); // 로그인 요청 하나뿐
  assert.deepEqual(store.dump(), {});
  assert.equal(api.getAccessToken(), null);
});

test('계정 삭제: DELETE /api/auth/me 성공 후에만 기기 저장본을 지운다', async () => {
  const { api, calls, store, storage } = setup((url, init) =>
    init.method === 'DELETE'
      ? jsonResponse({ deleted: true, user_id: 'u_1', places_deleted: 7, collections_deleted: 2, users_deleted: 1 })
      : jsonResponse(loginBody()),
  );
  await signInWithGuest(api, storage);

  const result = await deleteAccount(api, storage);
  assert.equal(calls[1]?.url, 'http://127.0.0.1:8000/api/auth/me');
  assert.equal(calls[1]?.init.method, 'DELETE');
  assert.equal(calls[1]?.init.headers.Authorization, 'Bearer jwt.token.value');
  assert.equal(result.places_deleted, 7);
  assert.deepEqual(store.dump(), {});
  assert.equal(api.getAccessToken(), null);
  assert.equal(deletionMessage(result), '계정과 함께 저장한 장소 7곳 · 공유 링크 2개를 삭제했어요.');
});

test('계정 삭제: 서버가 실패하면 토큰·저장본을 남겨 다시 시도할 수 있게 한다', async () => {
  const { api, store, storage } = setup((url, init) =>
    init.method === 'DELETE'
      ? jsonResponse({ error: { code: 'http_error', message: '잠시 뒤 다시 시도해 주세요.' } }, 500)
      : jsonResponse(loginBody()),
  );
  await signInWithGuest(api, storage);

  await assert.rejects(() => deleteAccount(api, storage), /다시 시도/);
  assert.ok(store.dump()[AUTH_SESSION_KEY]);
  assert.equal(api.getAccessToken(), 'jwt.token.value');
});

test('providerLabel: 계정 화면의 로그인 방식 표기', () => {
  assert.equal(providerLabel('apple'), 'Apple로 로그인');
  assert.equal(providerLabel('google'), 'Google로 로그인');
  assert.equal(providerLabel('guest'), '로그인 없이 체험 중');
  assert.equal(providerLabel(null), '로그인');
});

test('createExpoAppleSignIn: 네이티브 모듈이 없어도 isAvailable 은 false 로 안전하게 끝난다', async () => {
  // Node 테스트 환경에는 expo-apple-authentication 네이티브 모듈이 없다 → 로그인 버튼을 숨긴다.
  const adapter = createExpoAppleSignIn();
  assert.equal(await adapter.isAvailable(), false);
});
