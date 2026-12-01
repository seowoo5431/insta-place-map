import type { ApiClient } from '../api/client';
import type { DeleteAccountResponse } from '../api/types';
import type { GoogleSignInAdapter, AppleSignInAdapter, OAuthSignInAdapter } from './authProviders';
import type { AuthStorage, StoredSession } from './authStorage';

/**
 * 로그인·로그아웃·계정 삭제의 한 흐름 (issue #4).
 *
 * 화면은 이 함수들만 부르고, 토큰 보관·클라이언트 주입·저장소 정리는 여기서 한 번에 처리한다.
 * - 로그인 성공: 응답 토큰을 클라이언트에 꽂고 키체인에 저장한 뒤 세션을 돌려준다.
 * - 사용자가 취소: `null`(오류 아님).
 * - 로그아웃: 메모리 토큰과 키체인 저장본을 함께 지운다(서버 호출 없음 — 토큰은 무상태 JWT).
 * - 계정 삭제: 서버가 계정·저장 장소·공유 링크를 지운 뒤에만 기기를 비운다.
 *   서버 삭제가 실패하면 저장본을 남겨 재시도를 가능하게 한다.
 */

async function finishLogin(
  api: ApiClient,
  storage: AuthStorage,
  response: Parameters<AuthStorage['save']>[0],
): Promise<StoredSession> {
  const session = await storage.save(response);
  api.setAccessToken(session.access_token);
  return session;
}

export async function signInWithGuest(
  api: ApiClient,
  storage: AuthStorage,
  displayName: string | null = null,
): Promise<StoredSession> {
  const response = await api.loginGuest(displayName);
  return finishLogin(api, storage, response);
}

export async function signInWithApple(
  api: ApiClient,
  storage: AuthStorage,
  adapter: AppleSignInAdapter,
): Promise<StoredSession | null> {
  const credential = await adapter.signIn();
  if (!credential) return null;
  const response = await api.loginApple(credential.identityToken, {
    displayName: credential.displayName,
    email: credential.email,
  });
  return finishLogin(api, storage, response);
}

export async function signInWithGoogle(
  api: ApiClient,
  storage: AuthStorage,
  adapter: GoogleSignInAdapter,
): Promise<StoredSession | null> {
  const credential = await adapter.signIn();
  if (!credential) return null;
  const response = await api.loginGoogle(credential.idToken, {
    displayName: credential.displayName,
    email: credential.email,
  });
  return finishLogin(api, storage, response);
}

/**
 * 카카오 로그인: 인가 코드를 받아 서버에 넘긴다(토큰 교환·사용자 확인은 서버가 카카오 API 로).
 * 사용자가 로그인 창을 닫으면 `null`.
 */
export async function signInWithKakao(
  api: ApiClient,
  storage: AuthStorage,
  adapter: OAuthSignInAdapter,
): Promise<StoredSession | null> {
  const credential = await adapter.signIn();
  if (!credential) return null;
  const response = await api.loginKakao({
    code: credential.code,
    redirectUri: credential.redirectUri,
    state: credential.state,
  });
  return finishLogin(api, storage, response);
}

/** 네이버 로그인: 인가 코드+state 를 서버에 넘긴다. 취소면 `null`. */
export async function signInWithNaver(
  api: ApiClient,
  storage: AuthStorage,
  adapter: OAuthSignInAdapter,
): Promise<StoredSession | null> {
  const credential = await adapter.signIn();
  if (!credential) return null;
  const response = await api.loginNaver({
    code: credential.code,
    redirectUri: credential.redirectUri,
    state: credential.state,
  });
  return finishLogin(api, storage, response);
}

/** 로그아웃: 기기에서 토큰을 지운다. 서버에 남는 개인정보는 없다(토큰은 서명된 JWT). */
export async function signOut(api: ApiClient, storage: AuthStorage): Promise<void> {
  api.setAccessToken(null);
  await storage.clear();
}

/**
 * 계정 및 모든 데이터 삭제(App Store 5.1.1(v)).
 *
 * `DELETE /api/auth/me` 가 계정·저장 장소·공유 링크를 지운 뒤, 기기의 토큰을 지운다.
 * 서버 호출이 실패하면 예외를 그대로 올려 화면이 안내하고, 저장본은 그대로 둔다.
 */
export async function deleteAccount(api: ApiClient, storage: AuthStorage): Promise<DeleteAccountResponse> {
  const result = await api.deleteAccount();
  api.setAccessToken(null);
  await storage.clear();
  return result;
}

/** 삭제 결과를 로그인 화면에 한 줄로 보여 주기 위한 문장. */
export function deletionMessage(result: DeleteAccountResponse): string {
  const parts: string[] = [];
  if (result.places_deleted > 0) parts.push(`저장한 장소 ${result.places_deleted}곳`);
  if (result.collections_deleted > 0) parts.push(`공유 링크 ${result.collections_deleted}개`);
  if (parts.length === 0) return '계정을 삭제했어요.';
  return `계정과 함께 ${parts.join(' · ')}를 삭제했어요.`;
}
