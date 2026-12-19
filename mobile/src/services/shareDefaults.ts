/**
 * 공유 3탭 S1·S2의 기기 상태 — 기본 폴더 기억, 첫 공유 표시, 접수 배너 설정.
 *
 * 서버·화면과 분리된 순수 계산·저장 키만 둔다(단위 테스트로 확인한다).
 * - S1: 마지막으로 담은 폴더를 기억해 다음 공유의 저장 폴더로 미리 고른다.
 * - S2: 확장의 "찾고 있어요" 배너는 기본 켜짐(사용자가 설정에서 끌 수 있다), 첫 공유 뒤에만
 *   맥락 설명과 함께 알림 권한을 묻는다.
 */

export interface TinyStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

export function defaultFolderKey(ownerKey: string): string {
  return `pinmap.share.defaultFolder.v1:${ownerKey}`;
}

export function firstShareKey(ownerKey: string): string {
  return `pinmap.share.firstShareAt.v1:${ownerKey}`;
}

export function shareAlertAskedKey(ownerKey: string): string {
  return `pinmap.share.alertAsked.v1:${ownerKey}`;
}

/** 기억해 둔 기본 폴더 id. 없거나 지워진 폴더면 null. */
export async function readDefaultFolderId(storage: TinyStorage, ownerKey: string): Promise<string | null> {
  try {
    const value = await storage.getItem(defaultFolderKey(ownerKey));
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

/** 마지막으로 담은 폴더를 기억한다. `null`은 "폴더 없이"를 골랐다는 뜻으로 지운다. */
export async function rememberDefaultFolderId(
  storage: TinyStorage,
  ownerKey: string,
  folderId: string | null,
): Promise<void> {
  try {
    if (folderId) await storage.setItem(defaultFolderKey(ownerKey), folderId);
    else await storage.setItem(defaultFolderKey(ownerKey), '');
  } catch {
    // 기억하지 못해도 저장은 그대로 진행한다.
  }
}

/**
 * 저장 화면에서 미리 고를 폴더.
 *
 * 우선순위: 공유 시트/서버가 준 폴더 → 기억해 둔 기본 폴더. 둘 다 지금 폴더 목록에
 * 있어야 고를 수 있다(지워진 폴더를 골라 둔 채로 두지 않는다).
 */
export function preselectedFolderId(
  serverFolderId: string | null | undefined,
  rememberedId: string | null,
  folders: { id: string }[],
): string | null {
  const ids = new Set(folders.map((folder) => folder.id));
  if (serverFolderId && ids.has(serverFolderId)) return serverFolderId;
  if (rememberedId && ids.has(rememberedId)) return rememberedId;
  return null;
}

/** 첫 공유인가(아직 기록이 없으면 true). */
export async function isFirstShare(storage: TinyStorage, ownerKey: string): Promise<boolean> {
  try {
    return !(await storage.getItem(firstShareKey(ownerKey)));
  } catch {
    return false;
  }
}

/** 첫 공유를 기록한다(같은 기기·계정에서 한 번만). */
export async function markFirstShare(storage: TinyStorage, ownerKey: string, at: number = Date.now()): Promise<void> {
  try {
    await storage.setItem(firstShareKey(ownerKey), String(at));
  } catch {
    // 기록하지 못하면 다음에도 한 번 더 물어볼 뿐이다.
  }
}

/**
 * 첫 공유 뒤 알림 권한 카드를 보여야 하는가.
 *
 * - 권한이 아직 `undetermined`이고
 * - 이 계정에서 아직 묻지 않았고
 * - 공유가 한 번은 있었을 때(첫 공유가 방금 끝난 순간)만 보여 준다.
 */
export function shouldAskShareAlerts(input: {
  permission: string | null | undefined;
  asked: boolean;
  hasShared: boolean;
}): boolean {
  return input.permission === 'undetermined' && !input.asked && input.hasShared;
}

export async function wasShareAlertAsked(storage: TinyStorage, ownerKey: string): Promise<boolean> {
  try {
    return Boolean(await storage.getItem(shareAlertAskedKey(ownerKey)));
  } catch {
    return true;
  }
}

export async function markShareAlertAsked(storage: TinyStorage, ownerKey: string): Promise<void> {
  try {
    await storage.setItem(shareAlertAskedKey(ownerKey), '1');
  } catch {
    // 기록하지 못하면 다음 공유에서 한 번 더 물어볼 수 있다.
  }
}

export function acceptedBannerKey(ownerKey: string): string {
  return `pinmap.share.acceptedBanner.v1:${ownerKey}`;
}

/** 확장의 "찾고 있어요" 배너를 보여 줄지(12차 S2, #186부터 기본 켜짐).
 *  사용자가 설정에서 끈 경우에만 '0'이 저장되고, 값이 없거나 저장소를 읽지 못하면 기본 켜짐이다. */
export async function readAcceptedBanner(storage: TinyStorage, ownerKey: string): Promise<boolean> {
  try {
    return (await storage.getItem(acceptedBannerKey(ownerKey))) !== '0';
  } catch {
    return true;
  }
}

export async function writeAcceptedBanner(
  storage: TinyStorage,
  ownerKey: string,
  enabled: boolean,
): Promise<void> {
  try {
    await storage.setItem(acceptedBannerKey(ownerKey), enabled ? '1' : '0');
  } catch {
    // 저장하지 못하면 다음 실행에서 기본값(켜짐)으로 돌아갈 뿐이다.
  }
}
