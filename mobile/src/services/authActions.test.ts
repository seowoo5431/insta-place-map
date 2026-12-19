import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type FetchLike, type HttpResponseLike, type RequestInitLike } from '../api/client';
import { AUTH_SESSION_KEY, createAuthStorage, createMemorySecureStore } from './authStorage';
import {
  deleteAccount,
  deletionMessage,
  linkMessage,
  linkWithApple,
  linkWithKakao,
  signInWithApple,
  signInWithGoogle,
  signInWithGuest,
  signInWithKakao,
  signInWithNaver,
  signOut,
} from './authActions';
import {
  AuthFlowError,
  AuthProviderUnavailableError,
  createCallbackGoogleSignIn,
  createExpoAppleSignIn,
  createGoogleOAuthSignIn,
  createOAuthSignIn,
  providerLabel,
  type LinkingLike,
} from './authProviders';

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

function setup(handler: (url: string, init: RequestInitLike) => HttpResponseLike | Promise<HttpResponseLike> = () => jsonResponse(loginBody())) {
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

const appleAdapter = (
  credential: {
    identityToken: string;
    authorizationCode?: string | null;
    displayName: string | null;
    email: string | null;
  } | null,
) => ({
  isAvailable: async () => true,
  signIn: async () => (credential ? { authorizationCode: null, ...credential } : null),
});

test('게스트 로그인: POST /api/auth/guest → 토큰을 클라이언트·키체인에 넣는다', async () => {
  const { api, calls, store, storage } = setup();
  const session = await signInWithGuest(api, storage);

  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/guest');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({ display_name: null, invite_code: null, party_code: null }),
  );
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
    authorization_code: null,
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
  assert.equal(providerLabel('kakao'), '카카오로 로그인');
  assert.equal(providerLabel('naver'), '네이버로 로그인');
  assert.equal(providerLabel('guest'), '로그인 없이 체험 중');
  assert.equal(providerLabel(null), '로그인');
});

// --------------------------------------------------------------------------- #
// 카카오·네이버·구글: 인가 URL → 딥링크(새 네이티브 모듈 없이)
// --------------------------------------------------------------------------- #
interface FakeLinking extends LinkingLike {
  opened: string[];
  listeners: number;
}

function fakeLinking(respond: (url: string) => string | null): FakeLinking {
  const opened: string[] = [];
  const handlers: ((event: { url: string }) => void)[] = [];
  const linking: FakeLinking = {
    opened,
    listeners: 0,
    async openURL(url: string) {
      opened.push(url);
      const redirect = respond(url);
      if (redirect) setTimeout(() => handlers.forEach((handler) => handler({ url: redirect })), 0);
      return true;
    },
    addEventListener(_type, handler) {
      handlers.push(handler);
      linking.listeners += 1;
      return {
        remove: () => {
          linking.listeners -= 1;
        },
      };
    },
  };
  return linking;
}

function stateOf(url: string): string {
  return new URL(url).searchParams.get('state') ?? '';
}

test('카카오 로그인: 인가 코드를 서버로 보낸다(POST /api/auth/kakao)', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'kakao' } }));
  const linking = fakeLinking((url) => `pinmap://auth/kakao?code=kakao-code-1&state=${stateOf(url)}`);
  const kakao = createOAuthSignIn('kakao', {
    clientId: 'kakao-rest-key',
    redirectUri: 'pinmap://auth/kakao',
    linking,
    timeoutMs: 500,
  });

  const session = await signInWithKakao(api, storage, kakao);
  assert.ok(linking.opened[0]?.startsWith('https://kauth.kakao.com/oauth/authorize?'));
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/kakao');
  const body = JSON.parse(calls[0]?.init.body ?? '{}');
  assert.equal(body.code, 'kakao-code-1');
  assert.equal(body.redirect_uri, 'pinmap://auth/kakao');
  assert.equal(body.state, stateOf(linking.opened[0] ?? ''));
  assert.equal(session?.user.provider, 'kakao');
});

test('네이버 로그인: code·state·redirect_uri 를 서버로 보낸다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'naver' } }));
  const linking = fakeLinking((url) => `pinmap://auth/naver?code=naver-code-1&state=${stateOf(url)}`);
  const naver = createOAuthSignIn('naver', {
    clientId: 'naver-client-id',
    redirectUri: 'pinmap://auth/naver',
    linking,
    timeoutMs: 500,
  });

  const session = await signInWithNaver(api, storage, naver);
  assert.ok(linking.opened[0]?.startsWith('https://nid.naver.com/oauth2.0/authorize?'));
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/naver');
  const body = JSON.parse(calls[0]?.init.body ?? '{}');
  assert.equal(body.code, 'naver-code-1');
  assert.equal(body.redirect_uri, 'pinmap://auth/naver');
  assert.ok(body.state);
  assert.equal(session?.user.provider, 'naver');
  assert.equal(linking.listeners, 0); // 구독을 정리한다
});

test('카카오 로그인: 창을 닫으면(딥링크 없음) 요청 없이 null', async () => {
  const { api, calls, storage } = setup();
  const kakao = createOAuthSignIn('kakao', {
    clientId: 'kakao-rest-key',
    linking: fakeLinking(() => null),
    timeoutMs: 20,
  });

  assert.equal(await signInWithKakao(api, storage, kakao), null);
  assert.equal(calls.length, 0);
});

test('카카오 로그인: 돌아온 state 가 다르면 서버로 보내지 않고 실패한다', async () => {
  const { api, calls, storage } = setup();
  const kakao = createOAuthSignIn('kakao', {
    clientId: 'kakao-rest-key',
    linking: fakeLinking(() => 'pinmap://auth/kakao?code=other&state=someone-else'),
    timeoutMs: 500,
  });

  await assert.rejects(
    () => signInWithKakao(api, storage, kakao),
    (error: unknown) => {
      assert.ok(error instanceof AuthFlowError);
      assert.match(error.message, /응답을 확인하지 못했어요/);
      return true;
    },
  );
  assert.equal(calls.length, 0);
});

test('카카오 로그인: 다른 딥링크(공유 지도·근처 알림)는 무시하고 계속 기다린다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'kakao' } }));
  const handlers: ((event: { url: string }) => void)[] = [];
  const linking: LinkingLike = {
    async openURL(url: string) {
      const state = stateOf(url);
      // 로그인과 무관한 딥링크가 먼저 지나가도 응답으로 오해하지 않는다.
      handlers.forEach((handler) => handler({ url: 'pinmap://m/abcd2345' }));
      handlers.forEach((handler) => handler({ url: 'pinmap://p/pl_1234' }));
      handlers.forEach((handler) => handler({ url: `pinmap://auth/kakao?code=c1&state=${state}` }));
      return true;
    },
    addEventListener(_type, handler) {
      handlers.push(handler);
      return { remove: () => undefined };
    },
  };
  const kakao = createOAuthSignIn('kakao', { clientId: 'kakao-rest-key', linking, timeoutMs: 500 });

  const session = await signInWithKakao(api, storage, kakao);
  assert.equal(session?.user.provider, 'kakao');
  assert.equal(JSON.parse(calls[0]?.init.body ?? '{}').code, 'c1');
});

test('구글 딥링크 로그인: id_token 을 기존 /api/auth/google 로 넘긴다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'google' } }));
  const handlers: ((event: { url: string }) => void)[] = [];
  const manual: LinkingLike = {
    async openURL(url: string) {
      const query = new URL(url).searchParams;
      assert.equal(query.get('response_type'), 'code');
      assert.equal(query.get('redirect_uri'), 'https://pinmap-api.onrender.com/api/auth/google/callback');
      handlers.forEach((handler) => handler({ url: `pinmap://auth/google?id_token=g.id.token&state=${stateOf(url)}` }));
      return true;
    },
    addEventListener(_type, handler) {
      handlers.push(handler);
      return { remove: () => undefined };
    },
  };
  const google = createGoogleOAuthSignIn({
    clientId: 'google-ios-client.apps.googleusercontent.com',
    linking: manual,
    timeoutMs: 500,
  });

  const session = await signInWithGoogle(api, storage, google);
  assert.equal(handlers.length, 1);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/auth/google');
  assert.equal(JSON.parse(calls[0]?.init.body ?? '{}').id_token, 'g.id.token');
  assert.equal(session?.user.provider, 'google');
});

test('소셜 로그인 어댑터: client id 가 없으면 준비 중 안내로 끝난다', async () => {
  const { api, calls, storage } = setup();
  const kakao = createOAuthSignIn('kakao', { clientId: null, linking: fakeLinking(() => null) });
  assert.equal(kakao.isAvailable(), false);
  await assert.rejects(
    () => signInWithKakao(api, storage, kakao),
    (error: unknown) => {
      assert.ok(error instanceof AuthProviderUnavailableError);
      assert.match(error.message, /카카오 로그인이 아직 준비되지 않았어요/);
      return true;
    },
  );
  assert.equal(calls.length, 0);
});

test('createExpoAppleSignIn: 네이티브 모듈이 없어도 isAvailable 은 false 로 안전하게 끝난다', async () => {
  // Node 테스트 환경에는 expo-apple-authentication 네이티브 모듈이 없다 → 로그인 버튼을 숨긴다.
  const adapter = createExpoAppleSignIn();
  assert.equal(await adapter.isAvailable(), false);
});

test('카카오·네이버: 기본 실서버 HTTPS 콜백과 지정 API 주소', async () => {
  const production = fakeLinking((url) => `pinmap://auth/kakao?code=k1&state=${stateOf(url)}`);
  const custom = fakeLinking((url) => `pinmap://auth/naver?code=n1&state=${stateOf(url)}`);
  const kakao = createOAuthSignIn('kakao', { clientId: 'kakao-rest-key', linking: production, timeoutMs: 500 });
  const naver = createOAuthSignIn('naver', {
    clientId: 'naver-client-id', linking: custom, timeoutMs: 500, apiBaseUrl: 'https://example.com/',
  });
  const kakaoCredential = await kakao.signIn();
  const naverCredential = await naver.signIn();
  const kakaoRedirect = 'https://pinmap-api.onrender.com/api/auth/kakao/callback';
  assert.equal(new URL(production.opened[0]!).searchParams.get('redirect_uri'), kakaoRedirect);
  assert.equal(kakaoCredential?.redirectUri, kakaoRedirect);
  assert.equal(new URL(custom.opened[0]!).searchParams.get('redirect_uri'), 'https://example.com/api/auth/naver/callback');
  assert.equal(naverCredential?.redirectUri, 'https://example.com/api/auth/naver/callback');
});

// --------------------------------------------------------------------------- //
// Apple authorizationCode · 게스트 → 로그인 이어가기
// --------------------------------------------------------------------------- //
test('Apple 로그인: authorizationCode 를 서버로 넘겨 계정 삭제 때 회수하게 한다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({ ...loginBody(), user: { ...USER, provider: 'apple' } }));
  await signInWithApple(
    api,
    storage,
    appleAdapter({
      identityToken: 'apple.identity.token',
      authorizationCode: 'apple.auth.code',
      displayName: null,
      email: null,
    }),
  );
  assert.equal(JSON.parse(calls[0]?.init.body ?? '{}').authorization_code, 'apple.auth.code');
});

test('게스트 이어가기: 현재 게스트 토큰을 함께 보내고 새 토큰으로 바꾼다', async () => {
  const linked = {
    places_moved: 3,
    places_merged: 1,
    folders_moved: 2,
    photos_moved: 0,
    comments_moved: 0,
    parties_moved: 0,
    shared_maps_moved: 0,
    likes_moved: 0,
  };
  const { api, calls, store, storage } = setup((url) => {
    if (url.endsWith('/api/auth/link')) {
      return jsonResponse({
        ...loginBody(),
        access_token: 'new.jwt.token',
        user: { ...USER, id: 'u_2', provider: 'apple' },
        linked,
        guest_user_id: 'u_1',
      });
    }
    return jsonResponse(loginBody());
  });
  await signInWithGuest(api, storage);
  assert.equal(api.getAccessToken(), 'jwt.token.value');

  const result = await linkWithApple(
    api,
    storage,
    appleAdapter({
      identityToken: 'apple.identity.token',
      authorizationCode: 'apple.auth.code',
      displayName: '김서우',
      email: null,
    }),
  );
  assert.ok(result);
  const linkCall = calls.find((call) => call.url.endsWith('/api/auth/link'));
  assert.ok(linkCall);
  const body = JSON.parse(linkCall?.init.body ?? '{}');
  assert.equal(body.provider, 'apple');
  assert.equal(body.identity_token, 'apple.identity.token');
  assert.equal(body.authorization_code, 'apple.auth.code');
  assert.equal(body.guest_token, 'jwt.token.value');

  assert.equal(result?.session.access_token, 'new.jwt.token');
  assert.equal(api.getAccessToken(), 'new.jwt.token');
  assert.equal(result?.linked.places_moved, 3);
  assert.match(store.dump()[AUTH_SESSION_KEY] ?? '', /new\.jwt\.token/);
  assert.match(linkMessage(linked), /장소 3곳/);
});

test('게스트 이어가기: 사용자가 창을 닫으면 요청 없이 null', async () => {
  const { api, calls, storage } = setup();
  assert.equal(await linkWithApple(api, storage, appleAdapter(null)), null);
  assert.equal(calls.length, 0);
});

test('게스트 이어가기: 카카오 인가 코드를 그대로 보낸다', async () => {
  const { api, calls, storage } = setup(() => jsonResponse({
    ...loginBody(),
    user: { ...USER, id: 'u_3', provider: 'kakao' },
    linked: {
      places_moved: 0, places_merged: 0, folders_moved: 0, photos_moved: 0,
      comments_moved: 0, parties_moved: 0, shared_maps_moved: 0, likes_moved: 0,
    },
    guest_user_id: 'u_1',
  }));
  const kakao = { isAvailable: () => true, signIn: async () => ({ provider: 'kakao' as const, code: 'kakao-code', state: 'state-1', redirectUri: 'pinmap://auth/kakao' }) };
  const result = await linkWithKakao(api, storage, kakao);
  assert.ok(result);
  const body = JSON.parse(calls[0]?.init.body ?? '{}');
  assert.equal(body.provider, 'kakao');
  assert.equal(body.code, 'kakao-code');
  assert.equal(body.state, 'state-1');
  assert.equal(body.redirect_uri, 'pinmap://auth/kakao');
});

test('계정 삭제 문구: Apple 연결 해제 여부를 알려 준다', () => {
  assert.match(deletionMessage({ deleted: true, user_id: 'u', places_deleted: 0, collections_deleted: 0, users_deleted: 1, apple_revoked: true }), /Apple 로그인 연결 해제/);
  assert.match(deletionMessage({ deleted: true, user_id: 'u', places_deleted: 0, collections_deleted: 0, users_deleted: 1, apple_revoke_skipped: true }), /건너뛰었어요/);
});

for (const replacementApiReady of [true, false]) {
  test(`late delete leaves the replacement session intact (API already updated: ${replacementApiReady})`, async () => {
    let finish!: (result: HttpResponseLike) => void;
    const delayed = new Promise<HttpResponseLike>((resolve) => { finish = resolve; });
    const { api, storage } = setup((_url, init) => init.method === 'DELETE' ? delayed : jsonResponse(loginBody()));
    await signInWithGuest(api, storage);
    const deleting = deleteAccount(api, storage);
    const replacement = {
      ...loginBody(),
      access_token: 'jwt.account-b.value',
      user: { ...USER, id: 'u_2' },
    };
    const saving = storage.save(replacement);
    if (replacementApiReady) api.setAccessToken(replacement.access_token);
    finish(jsonResponse({ deleted: true, user_id: USER.id, places_deleted: 0, collections_deleted: 0, users_deleted: 1 }));
    await Promise.all([deleting, saving]);
    assert.equal((await storage.load())?.access_token, replacement.access_token);
    assert.equal(api.getAccessToken(), replacementApiReady ? replacement.access_token : loginBody().access_token);
  });
}
