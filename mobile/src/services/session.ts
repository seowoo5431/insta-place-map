import { ApiError } from '../api/client';
import type { ApiClient } from '../api/client';
import type { MeResponse } from '../api/types';
import type { AuthStorage, StoredSession } from './authStorage';

/**
 * `/me` 확인이 콜드 스타트·모바일 네트워크 변동에 막혀도 앱 시작을 붙잡지 않는 상한.
 *
 * 2026-12-08 이전에는 2초였다. 당시 실서버 `/api/auth/me`가 4.4초라 **매 실행마다** 2초에
 * 요청을 끊고 "서버 확인이 지연돼…" 안내를 띄웠다(끊은 요청도 서버에서는 계속 돌아
 * 뒤따르는 목록 요청과 자원을 다퉜다). 서버가 빨라졌지만(진단 후 측정 0.2~0.6초대)
 * 지하철·LTE 전환처럼 네트워크가 흔들릴 때 불필요한 안내가 뜨지 않게 8초로 둔다.
 */
export const DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS = 8_000;

/**
 * 복원을 시작한 화면/인증 세대가 아직 유효한지 확인한다.
 *
 * 새 로그인, 시작 폴백, unmount 때 `isCurrent`가 false가 되도록 호출부가 소유한다.
 * false가 된 복원은 토큰·저장소를 더 바꾸지 않고 `cancelled` 결과를 돌려준다.
 */
export interface RestoreSessionOptions {
  isCurrent?: () => boolean;
  /** `/api/auth/me` 확인의 최대 대기 시간. 기본 8초. */
  verificationTimeoutMs?: number;
  /**
   * 저장본을 읽자마자(서버 확인 **전**) 한 번 부른다 — 2026-12-14.
   *
   * 실서버 실측에서 `/api/auth/me` 한 번이 0.5초라, 앱을 켤 때마다 그만큼 흰 화면에서
   * 기다렸다(그 뒤에 지도 목록을 또 0.7초). 저장본의 토큰이 아직 살아 있으면 지도를 먼저
   * 그려 주고, 확인 결과는 뒤이어 도착해 상태를 바로잡는다(401이면 그때 로그인 화면).
   * 만료가 1분 안쪽인 토큰은 부르지 않는다(곧 끊길 로그인으로 지도를 그리지 않게).
   */
  onStoredSession?: (session: StoredSession) => void;
}

/** 앱 시작 시 세션 복원 결과. */
export interface RestoreResult {
  status: 'authenticated' | 'anonymous';
  session: StoredSession | null;
  me: MeResponse | null;
  /** 만료·401 로 저장본을 지웠는지. */
  cleared: boolean;
  /** 서버 확인 없이 저장본으로 복원했는지(네트워크 오류 또는 시간 초과). */
  offline: boolean;
  /** 로그인 화면이나 홈에 한 줄로 보여 줄 안내. */
  message: string | null;
  /** 호출부가 이미 새 인증 상태로 넘어가 이 결과를 무시해야 하는지. */
  cancelled: boolean;
  /** `/me`가 상한 안에 끝나지 않아 캐시 세션을 사용했는지. */
  timedOut: boolean;
}

function cancelledResult(): RestoreResult {
  return {
    status: 'anonymous', session: null, me: null, cleared: false, offline: false, message: null, cancelled: true, timedOut: false,
  };
}

function isCurrent(options: RestoreSessionOptions): boolean {
  try {
    return options.isCurrent?.() !== false;
  } catch {
    return false;
  }
}

function verificationTimeout(options: RestoreSessionOptions): number {
  const value = options.verificationTimeoutMs ?? DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS;
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_SESSION_VERIFICATION_TIMEOUT_MS;
}

type Verification =
  | { kind: 'success'; me: MeResponse }
  | { kind: 'error'; error: unknown }
  | { kind: 'timeout' };

async function verifySession(api: ApiClient, timeoutMs: number): Promise<Verification> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const verification = api.getMe({ signal: controller.signal }).then<Verification, Verification>(
    (me) => ({ kind: 'success', me }),
    (error: unknown) => ({ kind: 'error', error }),
  );
  const timeout = new Promise<Verification>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
  });

  const result = await Promise.race([verification, timeout]);
  if (timer !== null) clearTimeout(timer);
  if (result.kind === 'timeout') controller.abort();
  return result;
}

/**
 * 앱 시작 시 세션 복원.
 *
 * 기존 두 인자 호출은 그대로 지원한다. 복원 화면이 2.5초 폴백하거나 새 로그인이 시작되면
 * `isCurrent`가 false를 반환하게 하고, 그 `cancelled` 결과는 호출부가 상태에 반영하지 않는다.
 */
export async function restoreSession(
  api: ApiClient,
  storage: AuthStorage,
  options: RestoreSessionOptions = {},
): Promise<RestoreResult> {
  const session = await storage.load();
  if (!isCurrent(options)) return cancelledResult();

  if (!session) {
    api.setAccessToken(null);
    return { status: 'anonymous', session: null, me: null, cleared: false, offline: false, message: null, cancelled: false, timedOut: false };
  }

  // 저장본이 아직 살아 있으면 서버 확인을 기다리지 않고 알린다(지도를 먼저 그린다).
  const expiresAt = session.expires_at;
  const stillFresh = expiresAt === null || expiresAt - Date.now() > 60_000;
  if (stillFresh && options.onStoredSession) {
    api.setAccessToken(session.access_token);
    try {
      options.onStoredSession(session);
    } catch {
      // 화면 쪽 콜백이 실패해도 복원은 그대로 이어간다.
    }
  }

  api.setAccessToken(session.access_token);
  const verification = await verifySession(api, verificationTimeout(options));
  if (!isCurrent(options)) return cancelledResult();

  if (verification.kind === 'timeout') {
    return {
      status: 'authenticated', session, me: null, cleared: false, offline: true,
      message: '연결 확인이 지연돼 저장된 로그인으로 계속할게요.', cancelled: false, timedOut: true,
    };
  }

  if (verification.kind === 'success') {
    let stored = session;
    // 이름·광고 제거 상태처럼 서버에서 바뀌는 값은 저장본도 맞춰 둔다.
    // `await` 직전과 직후 모두 현재 세대를 확인해 늦은 응답이 후속 변경을 만들지 않는다.
    if (!isCurrent(options)) return cancelledResult();
    try {
      stored = await storage.save({ ...session, user: verification.me.user });
    } catch {
      stored = session;
    }
    if (!isCurrent(options)) return cancelledResult();
    return { status: 'authenticated', session: stored, me: verification.me, cleared: false, offline: false, message: null, cancelled: false, timedOut: false };
  }

  const error = verification.error;
  if (error instanceof ApiError && error.isUnauthorized) {
    if (!isCurrent(options)) return cancelledResult();
    await storage.clear();
    if (!isCurrent(options)) return cancelledResult();
    api.setAccessToken(null);
    return {
      status: 'anonymous', session: null, me: null, cleared: true, offline: false,
      message: error.message || '로그인이 만료됐어요. 다시 로그인해 주세요.', cancelled: false, timedOut: false,
    };
  }
  return {
    status: 'authenticated', session, me: null, cleared: false, offline: true,
    message: '네트워크에 연결하지 못했어요. 저장된 로그인으로 계속 사용할게요.', cancelled: false, timedOut: false,
  };
}