/**
 * 여러 장소를 한 번에 담을 때 `핀 저장`과 `폴더 담기`를 나눠서 다룬다.
 *
 * - 핀 생성이 끝난 뒤 폴더 담기만 실패하면, 화면은 "장소는 저장됐고 폴더만 다시 시도하면
 *   된다"고 알려야 한다. 이미 만든 핀 id 를 기억해 재시도 때는 폴더 담기만 다시 하므로
 *   핀이 중복 생성되지 않는다.
 * - 서버가 항목별 실패(`failed`)를 돌려주면 저장된 곳과 실패한 곳을 구분해, 실패한 카드만
 *   남겨 다시 시도하게 한다. 전부 실패하면 성공 알림·진동 없이 화면을 유지한다.
 *   (7차 점검 · 서우 님 제보)
 */

export interface BatchCreatedPlace {
  id: string;
}

export interface BatchSkippedPlace {
  index?: number;
  place_id: string;
}

export interface BatchFailedPlace {
  /** 이번 요청 `items` 안에서의 위치. */
  index: number;
  code?: string;
  message?: string;
}

export interface BatchCreateResult {
  created: BatchCreatedPlace[];
  skipped: BatchSkippedPlace[];
  failed?: BatchFailedPlace[];
  count: number;
  skipped_count: number;
  failed_count?: number;
}

export interface BatchSaveApi {
  createPlacesBatch(
    items: unknown[],
    options?: { skipExisting?: boolean },
  ): Promise<BatchCreateResult>;
  addFolderPlaces(id: string, places: { place_ids: string[] }): Promise<unknown>;
}

export interface BatchSaveState {
  /** 지금까지 확보한 핀 id(이미 있던 곳 포함, 재시도해도 늘 같은 목록). */
  savedIds: string[];
  /** 새로 만든 핀 수. */
  createdCount: number;
  /** 이미 있어서 건너뛴 수. */
  skippedCount: number;
  /** 이번 시도에서 저장하지 못한 수. */
  failedCount: number;
  /** 이번 시도에 넘긴 목록 안에서 실패한 항목 위치. */
  failedIndexes: number[];
  folderId: string | null;
  folderTitle: string | null;
  /** 저장된 핀이 모두 고른 폴더에 들어갔는지(폴더를 고르지 않았으면 true). */
  folderSaved: boolean;
}

export type BatchSaveOutcome =
  /** 넘긴 항목이 모두 저장됐고(폴더도) 끝났다. */
  | { status: 'saved'; state: BatchSaveState }
  /** 항목은 모두 저장됐는데 폴더 담기만 실패했다. */
  | { status: 'folder-failed'; state: BatchSaveState }
  /** 일부만 저장됐다. 실패한 카드만 남겨 다시 시도해야 한다. */
  | { status: 'partial'; state: BatchSaveState }
  /** 이번 시도에서 하나도 저장하지 못했다. 성공 알림을 내지 않는다. */
  | { status: 'failed'; state: BatchSaveState }
  /** 저장 요청 자체가 실패했다(네트워크 등). 저장된 핀은 없다. */
  | { status: 'save-failed'; state: BatchSaveState | null; error: unknown };

export interface BatchSaveOptions {
  folderId: string | null;
  folderTitle: string | null;
  /** 직전 시도 상태. 있으면 저장된 핀을 다시 만들지 않는다. */
  previous?: BatchSaveState | null;
}

function folderLabel(state: BatchSaveState): string {
  return state.folderTitle ? `‘${state.folderTitle}’ 폴더` : '폴더';
}

/** 항목은 모두 저장됐는데 폴더 담기만 실패했을 때. */
export function batchFolderMessage(state: BatchSaveState): string {
  return `장소 ${state.savedIds.length}곳은 저장됐어요. ${folderLabel(state)} 담기만 다시 시도해 주세요.`;
}

/** 일부만 저장됐을 때. 실패한 카드만 남겼다는 사실과 폴더 상태를 함께 알린다. */
export function batchPartialMessage(state: BatchSaveState): string {
  const folder = !state.folderSaved && state.folderId ? ` ${folderLabel(state)} 담기도 다시 시도해 주세요.` : '';
  return `장소 ${state.savedIds.length}곳은 저장됐어요. ${state.failedCount}곳은 저장하지 못했어요. 실패한 곳만 다시 시도해 주세요.${folder}`;
}

/** 이번 시도에서 하나도 저장하지 못했을 때(성공 문구·진동 없음). */
export function batchFailedMessage(state: BatchSaveState): string {
  return `장소 ${state.failedCount}곳을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.`;
}

/** 실패한 카드가 남아 있으면 그 수, 아니면 0. */
export function remainingFailedCount(state: BatchSaveState | null | undefined): number {
  return state?.failedCount ?? 0;
}

export function folderRetryLabel(state: BatchSaveState | null | undefined): string {
  if (!state) return '선택한 곳 담기';
  if (state.failedCount > 0) return `실패한 ${state.failedCount}곳 다시 시도`;
  const folder = state.folderTitle ? `${state.folderTitle}에 ` : '';
  return `${folder}담기 다시 시도`;
}

/** 이번 요청에서 실패한 항목만 원래 카드 목록에서 골라 낸다(재시도 화면에 남길 카드)。
 *
 * `pickedIndexes` 는 체크해서 요청에 넣은 카드 위치, `failedIndexes` 는 그 요청 안에서의
 * 위치다. 두 단계를 되돌려 원래 카드 목록의 항목을 돌려준다.
 */
export function pickFailedItems<T>(items: T[], pickedIndexes: number[], failedIndexes: number[]): T[] {
  return failedIndexes
    .map((payloadIndex) => pickedIndexes[payloadIndex])
    .filter((index): index is number => typeof index === 'number' && index >= 0)
    .map((index) => items[index])
    .filter((item): item is T => item !== undefined);
}

/**
 * 체크한 장소들을 저장하고 고른 폴더에 담는다.
 *
 * - `previous` 가 같은 폴더에서 폴더 담기만 실패한 상태면 핀을 다시 만들지 않고 폴더만 담는다.
 * - 항목별 실패는 `failedIndexes` 로 돌려주고, 하나도 저장하지 못하면 `failed`가 된다.
 * - 이미 저장된 핀 id 는 재시도해도 Set 으로 합쳐져 중복되지 않는다.
 */
export async function saveBatchToFolder(
  api: BatchSaveApi,
  payloads: unknown[],
  options: BatchSaveOptions,
): Promise<BatchSaveOutcome> {
  const { folderId, folderTitle } = options;
  const previous = options.previous ?? null;
  const sameFolder = !previous || previous.folderId === folderId;

  const saved = new Set<string>(previous?.savedIds ?? []);
  let createdCount = previous?.createdCount ?? 0;
  let skippedCount = previous?.skippedCount ?? 0;
  let folderSaved = sameFolder ? (previous?.folderSaved ?? !folderId) : !folderId;

  const buildState = (failedIndexes: number[]): BatchSaveState => ({
    savedIds: [...saved],
    createdCount,
    skippedCount,
    failedCount: failedIndexes.length,
    failedIndexes,
    folderId,
    folderTitle,
    folderSaved,
  });

  const addFolder = async (state: BatchSaveState): Promise<boolean> => {
    if (!folderId || state.savedIds.length === 0 || state.folderSaved) return true;
    try {
      await api.addFolderPlaces(folderId, { place_ids: state.savedIds });
      folderSaved = true;
      state.folderSaved = true;
      return true;
    } catch {
      return false;
    }
  };

  // 폴더 담기만 실패한 상태에서의 재시도: 핀을 다시 만들지 않고 폴더만 담는다.
  if (previous && previous.failedCount === 0 && sameFolder && folderId && !folderSaved && saved.size > 0) {
    const state = buildState([]);
    return (await addFolder(state)) ? { status: 'saved', state } : { status: 'folder-failed', state };
  }

  let failedIndexes: number[] = [];
  if (payloads.length > 0) {
    let response: BatchCreateResult;
    try {
      response = await api.createPlacesBatch(payloads, { skipExisting: true });
    } catch (error) {
      return { status: 'save-failed', state: previous, error };
    }
    for (const place of response.created ?? []) saved.add(place.id);
    for (const place of response.skipped ?? []) saved.add(place.place_id);
    createdCount += (response.created ?? []).length;
    skippedCount += (response.skipped ?? []).length;
    // 이번에 새 핀이 늘었으면, 폴더에는 그 핀까지 다시 담아야 한다(담기는 멱등).
    if (folderId && (response.created ?? []).length + (response.skipped ?? []).length > 0) {
      folderSaved = false;
    }
    failedIndexes = Array.from(new Set(
      (response.failed ?? [])
        .map((item) => item.index)
        .filter((index) => Number.isInteger(index) && index >= 0 && index < payloads.length),
    )).sort((left, right) => left - right);
  }

  const state = buildState(failedIndexes);

  // 이번 시도에서 하나도 저장하지 못했다: 성공 알림 없이 카드를 그대로 둔다.
  if (payloads.length > 0 && failedIndexes.length >= payloads.length && saved.size === 0) {
    return { status: 'failed', state };
  }

  if (failedIndexes.length > 0) {
    // 일부 성공: 저장된 곳은 (가능하면) 폴더에도 담아 두고, 실패한 곳만 다시 시도하게 한다.
    await addFolder(state);
    return { status: 'partial', state };
  }

  return (await addFolder(state)) ? { status: 'saved', state } : { status: 'folder-failed', state };
}
