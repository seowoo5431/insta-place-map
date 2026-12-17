/**
 * 로그인 제공자 어댑터 (issue #4).
 *
 * 화면과 서비스는 Apple/Google/카카오/네이버 SDK 를 직접 부르지 않고 이 인터페이스만 쓴다.
 * - Apple: `expo-apple-authentication`(App Store 4.8: 다른 로그인을 두면 Apple 로그인 필수).
 * - Google: 앱 밖 OAuth 가 돌려주는 **idToken 콜백**을 주입한다. 기본 구현은 아래의
 *   딥링크 로그인(`createGoogleOAuthSignIn`)이다.
 * - 카카오·네이버: `expo-linking` 만으로 인가 URL → 시스템 브라우저 → `pinmap://auth/{provider}`
 *   딥링크를 받는다(`createOAuthSignIn`). 새 네이티브 모듈을 넣지 않아 Expo Go 에서도
 *   코드가 그대로 돌아가고, 실제 로그인은 딥링크를 받을 수 있는 dev-client·배포 빌드에서 된다.
 * - 모든 어댑터가 "사용자가 취소"를 `null` 로 돌려준다(오류로 다루지 않는다).
 */

import type { PendingOAuthStore } from './pendingOAuth';
import {
  buildAuthorizeUrl,
  isAuthCancelled,
  parseAuthRedirect,
  PROVIDER_LABELS,
  randomAuthState,
  stateMatches,
  type AuthRedirect,
  type SocialProvider,
} from './oauthRedirect';

export interface AppleCredential {
  identityToken: string;
  /**
   * Apple 이 준 authorizationCode. 서버가 refresh_token 으로 교환해 계정 삭제 때
   * Apple 연결을 해제(/auth/revoke)하는 데 쓴다. 앱은 쓰지 않고 그대로 넘긴다.
   */
  authorizationCode: string | null;
  /** 최초 로그인에만 Apple 이 준다. 이후에는 null. */
  displayName: string | null;
  email: string | null;
}

export interface AppleSignInAdapter {
  isAvailable(): Promise<boolean>;
  signIn(): Promise<AppleCredential | null>;
}

export interface GoogleCredential {
  idToken: string;
  displayName: string | null;
  email: string | null;
}

export interface GoogleSignInAdapter {
  isAvailable(): boolean | Promise<boolean>;
  signIn(): Promise<GoogleCredential | null>;
}

/** 어댑터가 아직 연결되지 않았을 때. 화면은 이 문장을 그대로 보여 준다. */
export class AuthProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthProviderUnavailableError';
  }
}

export const GOOGLE_UNAVAILABLE_MESSAGE =
  'Google 로그인이 아직 연결되지 않았어요. Apple 로그인이나 체험하기를 이용해 주세요.';

/** 카카오·네이버 로그인 어댑터가 아직 준비되지 않았을 때의 안내. */
export function providerUnavailableMessage(provider: SocialProvider): string {
  return `${PROVIDER_LABELS[provider]} 로그인이 아직 준비되지 않았어요. 다른 방법으로 로그인해 주세요.`;
}

/** 로그인 흐름이 예상과 다르게 끝났을 때(인가 코드 없음·state 불일치 등). */
export class AuthFlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthFlowError';
  }
}

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

/** 사용자가 로그인 창을 닫은 경우(iOS·Android 공통 코드). */
export function isSignInCanceled(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED' || code === 'SIGN_IN_CANCELLED';
}

/** `expo-apple-authentication` 을 쓰는 기본 Apple 어댑터. */
export function createExpoAppleSignIn(): AppleSignInAdapter {
  const load = () => {
    // 네이티브 모듈은 실제로 로그인할 때만 불러온다(Node 테스트에서 안전).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-apple-authentication') as {
      isAvailableAsync(): Promise<boolean>;
      signInAsync(options: {
        requestedScopes: unknown[];
      }): Promise<{
        identityToken: string | null;
        authorizationCode: string | null;
        email: string | null;
        fullName: { givenName: string | null; familyName: string | null; middleName?: string | null } | null;
      }>;
      AppleAuthenticationScope: { FULL_NAME: unknown; EMAIL: unknown };
    };
  };

  return {
    async isAvailable() {
      try {
        return await load().isAvailableAsync();
      } catch {
        return false;
      }
    },
    async signIn() {
      const mod = load();
      try {
        const credential = await mod.signInAsync({
          requestedScopes: [mod.AppleAuthenticationScope.FULL_NAME, mod.AppleAuthenticationScope.EMAIL],
        });
        const identityToken = (credential.identityToken ?? '').trim();
        if (!identityToken) {
          throw new AuthProviderUnavailableError('Apple 로그인에서 로그인 정보를 받지 못했어요. 다시 시도해 주세요.');
        }
        const name = [credential.fullName?.givenName, credential.fullName?.familyName]
          .map((part) => (part ?? '').trim())
          .filter(Boolean)
          .join(' ');
        return {
          identityToken,
          authorizationCode: (credential.authorizationCode ?? '').trim() || null,
          displayName: name || null,
          email: credential.email ?? null,
        };
      } catch (error) {
        if (isSignInCanceled(error)) return null;
        throw error;
      }
    },
  };
}

/**
 * Google 로그인 어댑터.
 *
 * 외부 OAuth 가 돌려준 idToken 을 `provider` 로 주입한다. 주입하지 않으면 버튼은 보이되
 * "아직 연결되지 않았어요" 안내를 보여 준다(가짜 로그인으로 넘어가지 않게).
 */
export function createCallbackGoogleSignIn(
  provider?: (() => Promise<GoogleCredential | null>) | null,
): GoogleSignInAdapter {
  if (!provider) {
    return {
      isAvailable: () => false,
      async signIn() {
        throw new AuthProviderUnavailableError(GOOGLE_UNAVAILABLE_MESSAGE);
      },
    };
  }
  return {
    isAvailable: () => true,
    async signIn() {
      try {
        return await provider();
      } catch (error) {
        if (isSignInCanceled(error)) return null;
        throw error;
      }
    },
  };
}

/** 계정 화면에 보여 줄 로그인 방식 이름. */
export function providerLabel(provider: string | null | undefined): string {
  switch (provider) {
    case 'apple':
      return 'Apple로 로그인';
    case 'google':
      return 'Google로 로그인';
    case 'kakao':
      return '카카오로 로그인';
    case 'naver':
      return '네이버로 로그인';
    case 'guest':
      return '로그인 없이 체험 중';
    default:
      return '로그인';
  }
}

// --------------------------------------------------------------------------- #
// 카카오·네이버·구글: 인가 URL + 딥링크 (새 네이티브 모듈 없이)
// --------------------------------------------------------------------------- #

/** 로그인 창이 돌려준 인가 코드. 토큰 교환은 서버가 한다(시크릿은 앱에 두지 않는다). */
export interface OAuthCodeCredential {
  provider: SocialProvider;
  code: string;
  state: string | null;
  /** 서버에 그대로 넘기는 redirect_uri(콘솔 등록 값과 같아야 한다). */
  redirectUri: string;
}

export interface OAuthSignInAdapter {
  isAvailable(): boolean;
  signIn(): Promise<OAuthCodeCredential | null>;
}

/** `expo-linking` 중 이 파일이 쓰는 부분만. 테스트에서는 가짜를 넣는다. */
export interface LinkingLike {
  openURL(url: string): Promise<boolean | null> | boolean | null;
  addEventListener(type: 'url', handler: (event: { url: string }) => void): { remove(): void };
}

export interface OAuthFlowOptions {
  /** 콘솔의 클라이언트 id(공개 값). 없으면 버튼은 준비 중 안내만 한다. */
  clientId: string | null;
  /** 기본값은 API 서버의 HTTPS 콜백 주소다. */
  redirectUri?: string;
  apiBaseUrl?: string;
  /** 딥링크가 오지 않을 때 취소로 보는 시간(기본 5분). */
  timeoutMs?: number;
  /** 테스트·호스트용 대체 모듈. 없으면 실제 expo-linking 을 지연 로드한다. */
  linking?: LinkingLike;
  /** 콜드 스타트 복원용. state만 키체인에 보관하고 콜백에서 한 번 소비한다. */
  pendingStore?: PendingOAuthStore;
}

const DEFAULT_AUTH_TIMEOUT_MS = 5 * 60 * 1000;

function loadLinking(): LinkingLike {
  // 네이티브 모듈은 실제로 로그인할 때만 불러온다(node 테스트에서 안전).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-linking') as LinkingLike;
}

function resolveRedirectUri(provider: SocialProvider, options: OAuthFlowOptions): string {
  const base = (options.apiBaseUrl?.trim() || 'https://pinmap-api.onrender.com').replace(/\/+$/, '');
  return options.redirectUri?.trim() || `${base}/api/auth/${provider}/callback`;
}

interface AuthFlowResult {
  /** `null` 이면 사용자가 로그인 창을 닫아 딥링크가 오지 않았다. */
  redirect: AuthRedirect | null;
  /** 요청 때 만든 state(돌아온 값과 대조한다). */
  state: string;
  redirectUri: string;
}

/**
 * 인가 URL 을 시스템 브라우저로 열고 `pinmap://auth/{provider}` 딥링크를 기다린다.
 *
 * - 딥링크를 먼저 듣고(구독) 창을 연다. 앱이 백그라운드에 있다 돌아오면 `url` 이벤트가 온다.
 * - 다른 딥링크(공유 지도 `pinmap://m/…` 등)는 무시한다.
 */
function beginAuthFlow(provider: SocialProvider, options: OAuthFlowOptions): Promise<AuthFlowResult> {
  const clientId = (options.clientId ?? '').trim();
  if (!clientId) {
    return Promise.reject(new AuthProviderUnavailableError(providerUnavailableMessage(provider)));
  }
  const linking = options.linking ?? loadLinking();
  const redirectUri = resolveRedirectUri(provider, options);
  const state = randomAuthState();
  const authorizeUrl = buildAuthorizeUrl(provider, { clientId, redirectUri, state });
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;

  return new Promise<AuthFlowResult>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (redirect: AuthRedirect | null): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      subscription.remove();
      void Promise.resolve(options.pendingStore?.clear()).then(
        () => resolve({ redirect, state, redirectUri }),
        () => reject(new AuthFlowError('로그인 요청 정리에 실패했어요. 다시 시도해 주세요.')),
      );
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      subscription.remove();
      void options.pendingStore?.clear().catch(() => undefined);
      reject(
        error instanceof Error
          ? error
          : new AuthFlowError(`${PROVIDER_LABELS[provider]} 로그인 창을 열지 못했어요. 다시 시도해 주세요.`),
      );
    };
    const subscription = linking.addEventListener('url', (event) => {
      const redirect = parseAuthRedirect(event.url, provider);
      if (!redirect) return; // 다른 딥링크는 무시
      if (!redirect.code && !redirect.idToken && !redirect.error) return;
      finish(redirect);
    });
    timer = setTimeout(() => finish(null), timeoutMs);

    void Promise.resolve()
      .then(async () => {
        await options.pendingStore?.save({ provider, state, redirectUri, createdAt: Date.now() });
        if (!settled) return linking.openURL(authorizeUrl);
        return null;
      })
      .catch(fail);
  });
}

function redirectFailure(provider: SocialProvider, redirect: AuthRedirect): AuthFlowError {
  const detail = (redirect.errorDescription ?? redirect.error ?? '').trim();
  const reason = detail ? ` (${detail})` : '';
  return new AuthFlowError(`${PROVIDER_LABELS[provider]} 로그인에 실패했어요${reason}. 다시 시도해 주세요.`);
}

/**
 * 카카오·네이버 로그인 어댑터.
 *
 * 인가 URL → 시스템 브라우저 → `pinmap://auth/{provider}?code=…` → `{ code, state, redirectUri }`.
 * 사용자가 창을 그냥 닫으면 `null`(취소)을 돌려준다.
 */
export function createOAuthSignIn(provider: SocialProvider, options: OAuthFlowOptions): OAuthSignInAdapter {
  return {
    isAvailable: () => Boolean((options.clientId ?? '').trim()),
    async signIn() {
      const { redirect, state, redirectUri } = await beginAuthFlow(provider, options);
      if (!redirect) return null;
      if (redirect.error) {
        if (isAuthCancelled(redirect)) return null;
        throw redirectFailure(provider, redirect);
      }
      if (!stateMatches(state, redirect.state)) {
        throw new AuthFlowError(`${PROVIDER_LABELS[provider]} 로그인 응답을 확인하지 못했어요. 다시 시도해 주세요.`);
      }
      const code = (redirect.code ?? '').trim();
      if (!code) {
        throw new AuthFlowError(`${PROVIDER_LABELS[provider]} 로그인에서 인가 코드를 받지 못했어요. 다시 시도해 주세요.`);
      }
      return { provider, code, state: redirect.state, redirectUri };
    },
  };
}

/**
 * 구글 로그인 어댑터(HTTPS 인가 코드 콜백).
 *
 * 콜백 서버가 인가 코드를 교환해 앱으로 보낸 ID 토큰을 `POST /api/auth/google` 에 넘긴다.
 * 서버가 JWKS 로 서명·`iss`·`exp`·(설정 시)`aud` 를 검증한다.
 */
export function createGoogleOAuthSignIn(options: OAuthFlowOptions): GoogleSignInAdapter {
  return {
    isAvailable: () => Boolean((options.clientId ?? '').trim()),
    async signIn() {
      const { redirect, state } = await beginAuthFlow('google', options);
      if (!redirect) return null;
      if (redirect.error) {
        if (isAuthCancelled(redirect)) return null;
        throw redirectFailure('google', redirect);
      }
      if (!stateMatches(state, redirect.state)) {
        throw new AuthFlowError('Google 로그인 응답을 확인하지 못했어요. 다시 시도해 주세요.');
      }
      const idToken = (redirect.idToken ?? '').trim();
      if (!idToken) {
        throw new AuthFlowError('Google 로그인에서 로그인 정보를 받지 못했어요. 다시 시도해 주세요.');
      }
      return { idToken, displayName: null, email: null };
    },
  };
}
