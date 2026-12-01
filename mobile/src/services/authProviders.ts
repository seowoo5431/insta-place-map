/**
 * 로그인 제공자 어댑터 (issue #4).
 *
 * 화면과 서비스는 Apple/Google SDK 를 직접 부르지 않고 이 인터페이스만 쓴다.
 * - Apple: `expo-apple-authentication`(App Store 4.8: 다른 로그인을 두면 Apple 로그인 필수).
 * - Google: 앱 밖 OAuth(expo-auth-session 등)가 돌려주는 **idToken 콜백**을 주입한다.
 *   OAuth 클라이언트 ID 는 저장소에 넣지 않고, 빌드 host 가 어댑터를 넘겨 준다.
 * - 두 어댑터 모두 "사용자가 취소"를 `null` 로 돌려준다(오류로 다루지 않는다).
 */

export interface AppleCredential {
  identityToken: string;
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
          throw new AuthProviderUnavailableError('Apple 로그인에서 토큰을 받지 못했어요. 다시 시도해 주세요.');
        }
        const name = [credential.fullName?.givenName, credential.fullName?.familyName]
          .map((part) => (part ?? '').trim())
          .filter(Boolean)
          .join(' ');
        return {
          identityToken,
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
    case 'guest':
      return '로그인 없이 체험 중';
    default:
      return '로그인';
  }
}
