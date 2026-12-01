import { ApiError } from '../api/client';
import type { ApiClient } from '../api/client';
import type { MeResponse } from '../api/types';
import type { AuthStorage, StoredSession } from './authStorage';

/**
 * 앱 시작 시 세션 복원 (issue #4).
 *
 * 1. 키체인에서 토큰·사용자 정보를 읽는다(없거나 만료면 로그인 화면).
 * 2. 클라이언트에 토큰을 꽂고 `GET /api/auth/me` 로 **서버 기준** 유효성을 확인한다.
 * 3. 401(만료·삭제된 계정)이면 저장본을 지우고 로그인 화면으로 돌린다.
 * 4. 네트워크 오류면 로그아웃시키지 않는다. 저장된 세션으로 계속 쓰고 `offline` 으로 알린다
 *    (잠깐 지하철에 들어갔다고 로그인이 풀리면 안 된다).
 */
export interface RestoreResult {
  status: 'authenticated' | 'anonymous';
  session: StoredSession | null;
  me: MeResponse | null;
  /** 만료·401 로 저장본을 지웠는지. */
  cleared: boolean;
  /** 서버 확인 없이 저장본으로 복원했는지(네트워크 오류). */
  offline: boolean;
  /** 로그인 화면이나 홈에 한 줄로 보여 줄 안내. */
  message: string | null;
}

export async function restoreSession(api: ApiClient, storage: AuthStorage): Promise<RestoreResult> {
  const session = await storage.load();
  if (!session) {
    api.setAccessToken(null);
    return { status: 'anonymous', session: null, me: null, cleared: false, offline: false, message: null };
  }

  api.setAccessToken(session.access_token);
  try {
    const me = await api.getMe();
    let stored = session;
    try {
      // 이름·광고 제거 상태처럼 서버에서 바뀌는 값은 저장본도 맞춰 둔다.
      stored = await storage.save({ ...session, user: me.user });
    } catch {
      stored = session;
    }
    return { status: 'authenticated', session: stored, me, cleared: false, offline: false, message: null };
  } catch (error) {
    if (error instanceof ApiError && error.isUnauthorized) {
      await storage.clear();
      api.setAccessToken(null);
      return {
        status: 'anonymous',
        session: null,
        me: null,
        cleared: true,
        offline: false,
        message: error.message || '로그인이 만료됐어요. 다시 로그인해 주세요.',
      };
    }
    return {
      status: 'authenticated',
      session,
      me: null,
      cleared: false,
      offline: true,
      message: '네트워크에 연결하지 못했어요. 저장된 로그인으로 계속 사용할게요.',
    };
  }
}
