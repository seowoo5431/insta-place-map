import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AUTHORIZE_ENDPOINTS,
  buildAuthRedirectUri,
  buildAuthorizeUrl,
  isAuthCancelled,
  parseAuthRedirect,
  randomAuthState,
  stateMatches,
} from './oauthRedirect';

const PARAMS = { clientId: 'client-id-123', redirectUri: 'pinmap://auth/kakao', state: 'state-abc' };

function queryOf(url: string): URLSearchParams {
  return new URL(url).searchParams;
}

test('buildAuthRedirectUri: 프로바이더별 앱 딥링크', () => {
  assert.equal(buildAuthRedirectUri('pinmap', 'kakao'), 'pinmap://auth/kakao');
  assert.equal(buildAuthRedirectUri('pinmap', 'naver'), 'pinmap://auth/naver');
  assert.equal(buildAuthRedirectUri('pinmap', 'google'), 'pinmap://auth/google');
});

test('카카오 인가 URL: code 흐름 + client_id·redirect_uri·state', () => {
  const url = buildAuthorizeUrl('kakao', PARAMS);
  assert.ok(url.startsWith(`${AUTHORIZE_ENDPOINTS.kakao}?`));
  const query = queryOf(url);
  assert.equal(query.get('client_id'), 'client-id-123');
  assert.equal(query.get('redirect_uri'), 'pinmap://auth/kakao');
  assert.equal(query.get('response_type'), 'code');
  assert.equal(query.get('state'), 'state-abc');
});

test('네이버 인가 URL: code 흐름 + state(필수)', () => {
  const url = buildAuthorizeUrl('naver', { ...PARAMS, redirectUri: 'pinmap://auth/naver' });
  assert.ok(url.startsWith(`${AUTHORIZE_ENDPOINTS.naver}?`));
  const query = queryOf(url);
  assert.equal(query.get('response_type'), 'code');
  assert.equal(query.get('state'), 'state-abc');
  assert.equal(query.get('redirect_uri'), 'pinmap://auth/naver');
});

test('구글 인가 URL: code 흐름 + openid scope·nonce', () => {
  const url = buildAuthorizeUrl('google', { ...PARAMS, redirectUri: 'pinmap://auth/google' });
  assert.ok(url.startsWith(`${AUTHORIZE_ENDPOINTS.google}?`));
  const query = queryOf(url);
  assert.equal(query.get('response_type'), 'code');
  assert.equal(query.get('state'), 'state-abc');
  assert.equal(query.get('scope'), 'openid email profile');
  assert.equal(query.get('nonce'), 'state-abc');
  // 서버에서 코드를 교환하므로 앱 인가 URL에는 시크릿이 없다.
  assert.equal(query.get('client_secret'), null);
});

test('parseAuthRedirect: 쿼리의 code·state', () => {
  const redirect = parseAuthRedirect('pinmap://auth/kakao?code=abc123&state=state-abc');
  assert.deepEqual(redirect, {
    provider: 'kakao',
    code: 'abc123',
    state: 'state-abc',
    idToken: null,
    error: null,
    errorDescription: null,
  });
});

test('parseAuthRedirect: 프래그먼트의 id_token(구글)', () => {
  const redirect = parseAuthRedirect('pinmap://auth/google#id_token=header.payload.sig&state=state-abc');
  assert.equal(redirect?.provider, 'google');
  assert.equal(redirect?.idToken, 'header.payload.sig');
  assert.equal(redirect?.state, 'state-abc');
  assert.equal(redirect?.code, null);
});

test('parseAuthRedirect: 슬래시 3개·쿼리 앞 경로가 섞여도 읽는다', () => {
  const redirect = parseAuthRedirect('pinmap:///auth/naver/?code=naver-code&state=s1');
  assert.equal(redirect?.provider, 'naver');
  assert.equal(redirect?.code, 'naver-code');
  assert.equal(redirect?.state, 's1');
});

test('parseAuthRedirect: 사용자가 닫은 경우(error=access_denied)', () => {
  const redirect = parseAuthRedirect('pinmap://auth/kakao?error=access_denied&error_description=user%20denied');
  assert.ok(redirect);
  assert.equal(redirect?.error, 'access_denied');
  assert.equal(redirect?.errorDescription, 'user denied');
  assert.equal(isAuthCancelled(redirect), true);
});

test('parseAuthRedirect: 퍼센트 인코딩된 state 를 푼다', () => {
  const redirect = parseAuthRedirect('pinmap://auth/kakao?code=a%2Bb&state=x%20y');
  assert.equal(redirect?.code, 'a+b');
  assert.equal(redirect?.state, 'x y');
});

test('parseAuthRedirect: 다른 프로바이더·다른 딥링크는 null', () => {
  assert.equal(parseAuthRedirect('pinmap://auth/kakao?code=abc', 'naver'), null);
  assert.equal(parseAuthRedirect('pinmap://m/abcd2345'), null);
  assert.equal(parseAuthRedirect('pinmap://p/pl_1234'), null);
  assert.equal(parseAuthRedirect('https://pinmap.app/m/abcd2345'), null);
  assert.equal(parseAuthRedirect(''), null);
  assert.equal(parseAuthRedirect(null), null);
});

test('isAuthCancelled: 취소가 아닌 오류는 false', () => {
  assert.equal(isAuthCancelled(parseAuthRedirect('pinmap://auth/kakao?error=server_error')), false);
  assert.equal(isAuthCancelled(null), false);
});

test('stateMatches: 비어 있으면 통과하지 않는다', () => {
  assert.equal(stateMatches('abc', 'abc'), true);
  assert.equal(stateMatches('abc', 'abd'), false);
  assert.equal(stateMatches('', ''), false);
  assert.equal(stateMatches('abc', null), false);
});

test('randomAuthState: 32자 hex 이고 매번 다르다', () => {
  const first = randomAuthState();
  const second = randomAuthState();
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.notEqual(first, second);
});

test('로그인 state 기본 생성은 Math.random을 사용하지 않는다', () => {
  const previous = Math.random;
  Math.random = () => { throw new Error('보안 상태값에 Math.random 사용 금지'); };
  try { assert.match(randomAuthState(), /^[0-9a-f]{32}$/); }
  finally { Math.random = previous; }
});
