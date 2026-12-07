/**
 * 여러 장소를 한 번에 담을 때 `핀 저장`과 `폴더 담기`를 나눠서 다룬다.
 *
 * 핀 생성이 끝난 뒤 폴더 담기만 실패하면, 화면은 실패가 아니라 "장소는 저장됐고 폴더만
 * 다시 시도하면 된다"고 알려야 한다. 이미 만든 핀 id 를 기억해 재시도 때는 폴더 담기만
 * 다시 하므로 핀이 중복 생성되지 않는다(7차 점검 · 서우 님 제보).
 */

export interface BatchCreatedPlace {
  id: string;
}

export interface BatchSkippedPlace {
  place_id: string;
}

export interface BatchCreateResult {
  created: BatchCreatedPlace[];
  skipped: BatchSkippedPlace[];
  count: number;
  skipped_count: number;
}

export interface BatchSaveApi {
  createPlacesBatch(
    items: unknown[],
    options?: { skipExisting?: boolean },
  ): Promise<BatchCreateResult>;
  addFolderPlaces(id: string, places: { place_ids: string[] }): Promise<unknown>;
}

export interface BatchSaveState {
  /** 이번 저장으로 확보한 핀 id(이미 있던 곳 포함). */
  placeIds: string[];
  /** 새로 만든 핀 수. */
  createdCount: number;
  /** 이미 있어서 건너뛴 수. */
  skippedCount: number;
  folderId: string | null;
  folderTitle: string | null;
}

export type BatchSaveOutcome =
  | { status: 'saved'; state: BatchSaveState }
  | { status: 'folder-failed'; state: BatchSaveState }
  | { status: 'save-failed'; error: unknown };

export interface BatchSaveOptions {
  folderId: string | null;
  folderTitle: string | null;
  /** 폴더 담기만 실패했을 때 받은 상태. 있으면 핀을 다시 만들지 않는다. */
  previous?: BatchSaveState | null;
}

/** 폴더 담기만 실패했을 때 보여 줄 안내. 같은 폴더에 이미 담겼으면 다시 시도할 필요가 없다. */
export function batchFolderMessage(state: BatchSaveState): string {
  const count = state.placeIds.length;
  const folder = state.folderTitle ? `‘${state.folderTitle}’ 폴더` : '폴더';
  return `장소 ${count}곳은 저장됐어요. ${folder} 담기만 다시 시도해 주세요.`;
}

/** 폴더 담기만 다시 시도할 수 있는 상태인지. */
export function canRetryFolder(state: BatchSaveState | null | undefined, folderId: string | null): boolean {
  return Boolean(state && state.folderId && state.placeIds.length && state.folderId === folderId);
}

export function folderRetryLabel(state: BatchSaveState | null | undefined): string {
  if (!state) return '선택한 곳 담기';
  const folder = state.folderTitle ? `${state.folderTitle}에 ` : '';
  return `${folder}담기 다시 시도`;
}

/**
 * 체크한 장소들을 저장하고 고른 폴더에 담는다.
 *
 * - `previous` 가 같은 폴더의 실패 상태면 핀을 다시 만들지 않고 폴더 담기만 한다.
 * - 폴더 담기만 실패하면 `folder-failed` 와 함께 저장된 핀 id 를 돌려준다.
 * - 핀 저장 자체가 실패하면 `save-failed`(상태 없음)로 돌려준다.
 */
export async function saveBatchToFolder(
  api: BatchSaveApi,
  payloads: unknown[],
  options: BatchSaveOptions,
): Promise<BatchSaveOutcome> {
  const { folderId, folderTitle } = options;
  const previous = options.previous ?? null;

  let state: BatchSaveState;
  if (canRetryFolder(previous, folderId) && previous) {
    state = previous;
  } else {
    let response: BatchCreateResult;
    try {
      response = await api.createPlacesBatch(payloads, { skipExisting: true });
    } catch (error) {
      return { status: 'save-failed', error };
    }
    const placeIds = Array.from(new Set([
      ...(response.created ?? []).map((place) => place.id),
      ...(response.skipped ?? []).map((place) => place.place_id),
    ]));
    state = {
      placeIds,
      createdCount: response.count ?? (response.created ?? []).length,
      skippedCount: response.skipped_count ?? (response.skipped ?? []).length,
      folderId,
      folderTitle,
    };
  }

  if (!folderId || state.placeIds.length === 0) {
    return { status: 'saved', state };
  }
  try {
    await api.addFolderPlaces(folderId, { place_ids: state.placeIds });
  } catch {
    return { status: 'folder-failed', state };
  }
  return { status: 'saved', state };
}
