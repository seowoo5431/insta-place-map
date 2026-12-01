/**
 * 초대 링크로 앱에 들어왔을 때, 로그인 전에 잡아 둔 초대 정보 (기기에만 저장).
 *
 * - 파티 초대(`pinmap://party/k7m2q9`)·추천코드(`?ref=PN-AB3K`)를 한 덩이로 저장한다.
 * - 로그인(1초 진입)이 끝나면 앱이 읽어 **백그라운드에서** 추천 적용·파티 참여를 시도하고 지운다.
 * - 실패해도 앱은 그대로 열린다(초대 링크가 상해도 지도부터 쓸 수 있게).
 * - 개인정보가 아니라 초대 코드뿐이고, 로그인 전 임시 값이라 성공·실패 뒤에는 지운다.
 */

export const PENDING_INVITE_STORAGE_KEY = 'ttangkong.invite.v1';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface PendingInvite {
  /** 파티 초대 코드(6자, 소문자). */
  partyCode: string | null;
  /** 친구 추천코드(`PN-AB3K`). */
  referralCode: string | null;
  /** 저장한 시각(ISO). 오래된 초대는 7일이 지나면 버린다. */
  savedAt: string;
}

/** 초대 정보를 저장한다. 저장 실패는 조용히 넘어간다(앱 진입을 막지 않는다). */
export async function savePendingInvite(
  store: KeyValueStore,
  invite: { partyCode?: string | null; referralCode?: string | null },
  now: Date = new Date(),
): Promise<void> {
  const partyCode = (invite.partyCode ?? '').trim().toLowerCase() || null;
  const referralCode = (invite.referralCode ?? '').trim().toUpperCase() || null;
  if (!partyCode && !referralCode) return;
  try {
    const value: PendingInvite = { partyCode, referralCode, savedAt: now.toISOString() };
    await store.setItem(PENDING_INVITE_STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* 저장 실패는 무시: 이번 실행에서만 초대를 잊는다. */
  }
}

function parse(raw: string | null): PendingInvite | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingInvite>;
    const partyCode = typeof value.partyCode === 'string' ? value.partyCode : null;
    const referralCode = typeof value.referralCode === 'string' ? value.referralCode : null;
    if (!partyCode && !referralCode) return null;
    return { partyCode, referralCode, savedAt: typeof value.savedAt === 'string' ? value.savedAt : '' };
  } catch {
    return null;
  }
}

/** 저장된 초대를 읽는다. 없거나 깨졌거나 7일이 지났으면 null. */
export async function loadPendingInvite(
  store: KeyValueStore,
  now: Date = new Date(),
): Promise<PendingInvite | null> {
  let raw: string | null = null;
  try {
    raw = await store.getItem(PENDING_INVITE_STORAGE_KEY);
  } catch {
    return null;
  }
  const invite = parse(raw);
  if (!invite) return null;
  if (invite.savedAt) {
    const saved = Date.parse(invite.savedAt);
    if (Number.isFinite(saved) && now.getTime() - saved > 7 * 24 * 60 * 60 * 1000) return null;
  }
  return invite;
}

/** 처리(성공·실패)가 끝난 초대는 지운다. 지우지 못해도 다음 로그인에서 한 번 더 시도할 뿐이다. */
export async function clearPendingInvite(store: KeyValueStore): Promise<void> {
  try {
    if (store.removeItem) await store.removeItem(PENDING_INVITE_STORAGE_KEY);
    else await store.setItem(PENDING_INVITE_STORAGE_KEY, '');
  } catch {
    /* 무시 */
  }
}
