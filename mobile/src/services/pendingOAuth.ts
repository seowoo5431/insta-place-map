import type { SecureStoreLike } from './authStorage';
import { parseAuthRedirect, stateMatches, type AuthRedirect, type SocialProvider } from './oauthRedirect';

const KEY = 'pinmap.auth.pending.v1';
export const PENDING_OAUTH_MAX_AGE_MS = 5 * 60 * 1000;
export interface PendingOAuth {
  provider: SocialProvider;
  state: string;
  redirectUri: string;
  createdAt: number;
}
export interface PendingOAuthStore {
  save(value: PendingOAuth): Promise<void>;
  take(): Promise<PendingOAuth | null>;
  clear(): Promise<void>;
}

/** 토큰·인가 코드는 저장하지 않는다. 요청 state만 키체인에 한 번 보관한다. */
export function createPendingOAuthStore(store?: SecureStoreLike): PendingOAuthStore {
  const native = (): SecureStoreLike => store ?? require('expo-secure-store') as SecureStoreLike;
  const clear = async () => { await native().deleteItemAsync(KEY); };
  let pending = Promise.resolve();
  const ordered = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };
  return {
    save: (value) => ordered(async () => { await native().setItemAsync(KEY, JSON.stringify(value)); }),
    take: () => ordered(async () => {
      const raw = await native().getItemAsync(KEY);
      await clear(); // 소비 후 재사용·재시도하지 않는다.
      if (!raw) return null;
      try {
        const value = JSON.parse(raw) as Partial<PendingOAuth>;
        if (!['kakao', 'naver', 'google'].includes(value.provider ?? '') || typeof value.state !== 'string' || !value.state ||
            typeof value.redirectUri !== 'string' || !value.redirectUri || typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return null;
        return value as PendingOAuth;
      } catch { return null; }
    }),
    clear: () => ordered(clear),
  };
}

/** 콜드 스타트 콜백은 이 기기에서 시작한 미만료 요청에만 연결한다. */
export async function recoverPendingOAuth(
  store: PendingOAuthStore,
  url: string,
  now = Date.now(),
): Promise<{ pending: PendingOAuth; redirect: AuthRedirect } | null> {
  const redirect = parseAuthRedirect(url);
  if (!redirect) return null;
  const pending = await store.take();
  if (!pending || pending.provider !== redirect.provider || !stateMatches(pending.state, redirect.state) ||
      now < pending.createdAt || now - pending.createdAt >= PENDING_OAUTH_MAX_AGE_MS) {
    throw new Error('로그인 요청이 만료됐거나 응답을 확인하지 못했어요. 다시 로그인해 주세요.');
  }
  return { pending, redirect };
}
