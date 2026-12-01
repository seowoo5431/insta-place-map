/**
 * 소셜 로그인 인가 URL·딥링크 해석 (카카오·네이버·구글).
 *
 * 새 네이티브 모듈(expo-auth-session·expo-web-browser)을 넣지 않고 `expo-linking` 만으로
 * OAuth 를 끝내기 위한 **순수 함수**들이다. 화면·어댑터는 여기서 만든 URL 을 시스템 브라우저로
 * 열고, 프로바이더가 `pinmap://auth/{provider}` 로 돌려준 인가 코드(또는 id_token)를
 * 서버(`POST /api/auth/{provider}`)에 넘긴다.
 *
 * - `URL`·`URLSearchParams` 는 React Native 구현이 불완전해 쓰지 않고 문자열로 직접 다룬다.
 *   그래서 이 파일은 react-native import 없이 node:test 에서 그대로 검사할 수 있다.
 * - React Native 딥링크는 iOS·Android 모두 `pinmap://auth/kakao?code=…` 형태로 온다.
 *   구글은 암시적 흐름이라 토큰이 프래그먼트(`#id_token=…`)로 온다.
 */

export type SocialProvider = 'kakao' | 'naver' | 'google';

export const SOCIAL_PROVIDERS: SocialProvider[] = ['kakao', 'naver', 'google'];

/** 사람이 읽는 이름. 로그인 버튼·계정 화면에서 쓴다. */
export const PROVIDER_LABELS: Record<SocialProvider, string> = {
  kakao: '카카오',
  naver: '네이버',
  google: '구글',
};

/** 각 사의 인가(authorize) 주소. */
export const AUTHORIZE_ENDPOINTS: Record<SocialProvider, string> = {
  kakao: 'https://kauth.kakao.com/oauth/authorize',
  naver: 'https://nid.naver.com/oauth2.0/authorize',
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
};

/** 앱이 돌려받을 딥링크 주소. 카카오·네이버 콘솔의 Redirect URI 에 그대로 등록한다. */
export function buildAuthRedirectUri(scheme: string, provider: SocialProvider): string {
  return `${(scheme || 'pinmap').trim()}://auth/${provider}`;
}

function encodeQuery(params: Record<string, string | null | undefined>): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return pairs.join('&');
}

export interface AuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  /** CSRF 대조용 값. 돌아온 딥링크의 state 와 같아야 한다. */
  state: string;
  /** 구글 id_token 흐름에서 한 번만 쓰는 값. */
  nonce?: string;
}

/**
 * 인가 URL.
 *
 * - 카카오·네이버: `response_type=code` → 앱이 code 를 받아 서버가 토큰 교환.
 *   (REST 키·클라이언트 시크릿은 앱에 두지 않는다.)
 * - 구글: `response_type=id_token` → 앱이 id_token 을 받아 기존 `/api/auth/google` 로 검증.
 */
export function buildAuthorizeUrl(provider: SocialProvider, params: AuthorizeUrlParams): string {
  const common = {
    client_id: params.clientId.trim(),
    redirect_uri: params.redirectUri.trim(),
  };
  if (provider === 'google') {
    const query = encodeQuery({
      ...common,
      response_type: 'id_token',
      scope: 'openid email profile',
      state: params.state,
      nonce: params.nonce ?? params.state,
    });
    return `${AUTHORIZE_ENDPOINTS.google}?${query}`;
  }
  const query = encodeQuery({ ...common, response_type: 'code', state: params.state });
  return `${AUTHORIZE_ENDPOINTS[provider]}?${query}`;
}

export interface AuthRedirect {
  provider: SocialProvider;
  /** 카카오·네이버 인가 코드 */
  code: string | null;
  /** 돌아온 state(요청 때와 같아야 한다) */
  state: string | null;
  /** 구글 id_token(프래그먼트로 온다) */
  idToken: string | null;
  /** 사용자가 로그인 창을 닫으면 `access_denied` 가 온다(취소로 다룬다). */
  error: string | null;
  errorDescription: string | null;
}

function readParams(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of (raw || '').split('&')) {
    if (!part) continue;
    const index = part.indexOf('=');
    const key = index === -1 ? part : part.slice(0, index);
    const value = index === -1 ? '' : part.slice(index + 1).replace(/\+/g, ' ');
    let decoded: string;
    let decodedValue: string;
    try {
      decoded = decodeURIComponent(key);
      decodedValue = decodeURIComponent(value);
    } catch {
      continue; // 깨진 퍼센트 인코딩은 버린다
    }
    if (decoded && !(decoded in result)) result[decoded] = decodedValue;
  }
  return result;
}

/** `pinmap://auth/kakao?code=…` · `pinmap:///auth/naver#id_token=…` 같은 주소를 나눈다. */
export function parseAuthRedirect(raw: string | null | undefined, expected?: SocialProvider): AuthRedirect | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const match = /^pinmap:\/{0,3}auth\/(kakao|naver|google)(?=[/?#]|$)/i.exec(value);
  if (!match) return null;
  const provider = (match[1] ?? '').toLowerCase() as SocialProvider;
  if (expected && provider !== expected) return null;

  const rest = value.slice(match[0].length);
  const hashIndex = rest.indexOf('#');
  const beforeHash = hashIndex === -1 ? rest : rest.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? '' : rest.slice(hashIndex + 1);
  const queryIndex = beforeHash.indexOf('?');
  const query = queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1);

  // 쿼리보다 프래그먼트(구글 id_token)를 우선한다.
  const params = { ...readParams(query), ...readParams(fragment) };
  const text = (key: string): string | null => {
    const found = (params[key] ?? '').trim();
    return found ? found : null;
  };

  return {
    provider,
    code: text('code'),
    state: text('state'),
    idToken: text('id_token'),
    error: text('error'),
    errorDescription: text('error_description'),
  };
}

/** 사용자가 로그인 창을 그냥 닫은 경우(오류가 아니다). */
export function isAuthCancelled(redirect: AuthRedirect | null | undefined): boolean {
  const error = (redirect?.error ?? '').toLowerCase();
  return error === 'access_denied' || error === 'user_cancelled' || error === 'user_canceled';
}

/** 요청 때 만든 state 와 돌아온 state 대조. 비어 있으면 통과시키지 않는다. */
export function stateMatches(expected: string, received: string | null): boolean {
  return Boolean(expected) && Boolean(received) && expected === received;
}

/**
 * state·nonce 값. 외부 난수 라이브러리 없이 만든다.
 *
 * 암호학적 난수는 아니지만, 이 값은 서버 세션이 아니라 **앱이 방금 연 로그인 창의 응답인지**
 * 대조하는 용도다(다른 앱이 우리 스킴으로 코드를 밀어 넣는 경우를 줄인다). 더 강한 값이
 * 필요하면 expo-crypto 를 붙인다.
 */
export function randomAuthState(seed: () => number = Math.random): string {
  let value = '';
  for (let index = 0; index < 4; index += 1) {
    value += Math.floor(seed() * 0xffffffff)
      .toString(16)
      .padStart(8, '0');
  }
  return value;
}
