import type { AuthResponse, AuthUser } from '../api/types';

/**
 * 로그인 세션의 기기 저장소 (issue #4).
 *
 * - 액세스 토큰과 사용자 정보를 **expo-secure-store**(iOS 키체인 / Android 암호화 SharedPreferences)에
 *   한 덩어리 JSON 으로 저장한다. 두 값을 나눠 쓰면 한쪽만 남는 반쪽 세션이 생기기 때문이다.
 * - 저장소는 `SecureStoreLike` 인터페이스로 주입할 수 있어, Node 테스트에서는 메모리 어댑터를 쓴다.
 * - 저장본이 깨졌거나 만료됐으면 조용히 지우고 `null` 을 준다. 앱 시작 경로에서 예외를 던지지 않는다.
 */

/** `expo-secure-store` 중 이 앱이 쓰는 부분만. 테스트에서 가짜 구현을 넣는다. */
export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/** 키체인 키. 앱을 지우면 함께 사라진다. */
export const AUTH_SESSION_KEY = 'pinmap.auth.session';
const IOS_SHARE_KEY = 'pinmap.ios.share';
const IOS_SHARE_OPTIONS = { accessGroup: 'group.com.seowoo.pinmap', keychainService: 'pinmap-ios-share' };

/**
 * iOS 공유 확장이 쓰는 30일 토큰을 App Group 키체인에 둔다.
 *
 * `accountId` 는 이 토큰의 주인이다. 확장이 오프라인·실패로 링크를 `share.pending.v1` 에
 * 보관할 때 함께 적어 두고, 앱은 **지금 로그인한 계정과 같은 항목만** 자동으로 다시 보낸다
 * (계정을 바꿔 로그인했을 때 남의 링크가 내 계정으로 들어오지 않게, 4차 점검).
 */
export function storeIosShareCredential(
  credential: string,
  alerts: boolean,
  accountId: string | null = null,
  acceptedBanner = true,
): Promise<void> {
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  // `acceptedBanner`(12차 S2): 확장이 '찾고 있어요' 배너를 띄울지. #186부터 기본 켜짐(설정에서 끈다).
  return store.setItemAsync(
    IOS_SHARE_KEY,
    JSON.stringify({ credential, alerts, accountId, acceptedBanner }),
    IOS_SHARE_OPTIONS,
  );
}

export async function clearIosShareCredential(): Promise<void> {
  const store = require('expo-secure-store') as typeof import('expo-secure-store');
  await store.deleteItemAsync(IOS_SHARE_KEY, IOS_SHARE_OPTIONS);
}

/** 개발·다른 API의 세션은 운영 키체인 값을 읽거나 지우지 않는다. */
export function authSessionStorageKey(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '');
  if (normalized === 'https://pinmap-api.onrender.com') return AUTH_SESSION_KEY;
  const suffix = normalized.replace(/[^A-Za-z0-9.-]/g, (character) => `_${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `${AUTH_SESSION_KEY}.api.${suffix}`;
}

export interface StoredSession {
  access_token: string;
  token_type: string;
  /** 액세스 토큰 만료 시각(epoch ms). 서버가 `expires_in` 을 주지 않으면 `null`. */
  expires_at: number | null;
  user: AuthUser;
}

export interface AuthStorage {
  /** 저장된 세션. 없거나 깨졌거나 만료됐으면 `null`. */
  load(): Promise<StoredSession | null>;
  /** 로그인 응답을 정규화해 저장하고, 저장한 세션을 돌려준다. */
  save(session: AuthResponse | StoredSession): Promise<StoredSession>;
  /** 로그아웃·계정 삭제 때 토큰과 사용자 정보를 함께 지운다. */
  clear(expectedAccessToken?: string): Promise<boolean | void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeUser(value: unknown): AuthUser | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const provider = typeof value.provider === 'string' ? value.provider.trim() : '';
  if (!id || !provider) return null;
  return {
    id,
    provider,
    email: typeof value.email === 'string' ? value.email : null,
    display_name: typeof value.display_name === 'string' ? value.display_name : null,
    ...(typeof value.nickname === 'string' ? { nickname: value.nickname } : {}),
    ad_free: value.ad_free === true,
    created_at: typeof value.created_at === 'string' ? value.created_at : '',
  };
}

/** 저장된 JSON 문자열을 세션으로 읽는다. 형식이 어긋나면 `null`. */
export function parseStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const accessToken = typeof parsed.access_token === 'string' ? parsed.access_token.trim() : '';
  const user = normalizeUser(parsed.user);
  if (!accessToken || !user) return null;
  const expiresAt = typeof parsed.expires_at === 'number' && Number.isFinite(parsed.expires_at) ? parsed.expires_at : null;
  return {
    access_token: accessToken,
    token_type: typeof parsed.token_type === 'string' && parsed.token_type ? parsed.token_type : 'Bearer',
    expires_at: expiresAt,
    user,
  };
}

/** 만료 시각이 지났는지. 만료 시각을 모르면(`null`) 서버 판정(`401`)에 맡긴다. */
export function isSessionExpired(session: StoredSession, now: number = Date.now()): boolean {
  return session.expires_at !== null && session.expires_at <= now;
}

/** 로그인 응답(`expires_in` 초)을 저장 형태로 바꾼다. */
export function toStoredSession(
  session: AuthResponse | StoredSession,
  now: number = Date.now(),
): StoredSession {
  const accessToken = String(session.access_token ?? '').trim();
  if (!accessToken) throw new Error('로그인 정보가 비어 있어요.');
  const user = normalizeUser(session.user);
  if (!user) throw new Error('로그인 응답에 사용자 정보가 없어요.');
  const explicitExpiry = (session as Partial<StoredSession>).expires_at;
  let expiresAt: number | null = null;
  if (typeof explicitExpiry === 'number' && Number.isFinite(explicitExpiry)) {
    expiresAt = explicitExpiry;
  } else if (typeof (session as Partial<AuthResponse>).expires_in === 'number' && (session as Partial<AuthResponse>).expires_in! > 0) {
    expiresAt = now + (session as Partial<AuthResponse>).expires_in! * 1000;
  }
  return { access_token: accessToken, token_type: session.token_type || 'Bearer', expires_at: expiresAt, user };
}

/**
 * 기본 저장소: `expo-secure-store`.
 *
 * 네이티브 모듈을 **쓰는 순간에만** 불러온다. Node(tsx)에서 도는 단위 테스트는 메모리 어댑터를
 * 주입하므로 react-native 모듈을 건드리지 않는다.
 */
function expoSecureStore(): SecureStoreLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('expo-secure-store') as SecureStoreLike;
  return mod;
}

export interface CreateAuthStorageOptions {
  store?: SecureStoreLike;
  key?: string;
  clearShareCredential?: () => Promise<void>;
  /** 만료 판정에 쓸 현재 시각(테스트용). */
  now?: () => number;
}

export function createAuthStorage(options: CreateAuthStorageOptions = {}): AuthStorage {
  const key = options.key ?? AUTH_SESSION_KEY;
  const now = options.now ?? Date.now;
  let store: SecureStoreLike | null = options.store ?? null;

  const secureStore = (): SecureStoreLike => {
    if (!store) store = expoSecureStore();
    return store;
  };

  // SecureStore 작업을 호출 순서대로 끝내 늦은 삭제/저장이 새 로그인을 덮어쓰지 않게 한다.
  let pending: Promise<void> = Promise.resolve();
  const ordered = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };

  const clearNow = async (): Promise<void> => {
    await options.clearShareCredential?.().catch(() => undefined);
    try {
      await secureStore().deleteItemAsync(key);
    } catch {
      // 저장소가 이미 비었거나 접근할 수 없어도 로그아웃은 끝난 것으로 본다.
    }
  };

  return {
    load: () => ordered(async () => {
      let raw: string | null;
      try {
        raw = await secureStore().getItemAsync(key);
      } catch {
        return null;
      }
      const session = parseStoredSession(raw);
      if (!session) {
        if (raw !== null) await clearNow(); // 깨진 값은 남겨 두지 않는다.
        return null;
      }
      if (isSessionExpired(session, now())) {
        await clearNow();
        return null;
      }
      return session;
    }),
    save: (session) => ordered(async () => {
      const stored = toStoredSession(session, now());
      await secureStore().setItemAsync(key, JSON.stringify(stored));
      return stored;
    }),
    clear: (expectedAccessToken) => ordered(async () => {
      if (expectedAccessToken !== undefined) {
        let raw: string | null;
        try {
          raw = await secureStore().getItemAsync(key);
        } catch {
          return false;
        }
        // A late response must not clear a newer session already saved in this queue.
        if (raw !== null && parseStoredSession(raw)?.access_token !== expectedAccessToken) return false;
      }
      await clearNow();
      return true;
    }),
  };
}

/**
 * 테스트·개발용 메모리 저장소.
 * `failGet`/`failSet` 으로 저장소 오류를 흉내 낼 수 있다(iOS 키체인 잠김 등).
 */
export interface MemorySecureStore extends SecureStoreLike {
  dump(): Record<string, string>;
  failGet: boolean;
  failSet: boolean;
}

export function createMemorySecureStore(initial: Record<string, string> = {}): MemorySecureStore {
  const data: Record<string, string> = { ...initial };
  const memory: MemorySecureStore = {
    failGet: false,
    failSet: false,
    async getItemAsync(key) {
      if (memory.failGet) throw new Error('keychain unavailable');
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] ?? null : null;
    },
    async setItemAsync(key, value) {
      if (memory.failSet) throw new Error('keychain unavailable');
      data[key] = value;
    },
    async deleteItemAsync(key) {
      delete data[key];
    },
    dump: () => ({ ...data }),
  };
  return memory;
}

