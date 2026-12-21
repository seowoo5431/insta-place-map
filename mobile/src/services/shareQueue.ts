/**
 * 공유 확장 대기 큐 — JS ↔ 네이티브(안전한 no-op 포함).
 *
 * iOS 공유 시트에서 보낸 링크를 앱이 아직 받지 못했을 때(오프라인·로그아웃·앱 종료)
 * 네이티브가 보관해 둔 항목을 읽고, 업로드에 성공한 항목만 지운다.
 * 모듈이 없는 Expo Go·웹에서는 `null` 을 돌려주고 조용히 끝난다.
 */

import { requireOptionalNativeModule } from 'expo-modules-core';

interface ShareQueueModule {
  /** 공유 확장이 보관한 링크 큐를 읽고 비운다(JSON 배열 문자열). 예전 버전 호환용. */
  takePendingShares?(): Promise<string> | string;
  /** 큐를 **비우지 않고** 읽는다. */
  peekPendingShares?(): Promise<string> | string;
  /** 성공이 확인된 항목만 큐에서 지운다(`{ idempotency_key, account_id }` JSON 배열). */
  removePendingShares?(keysJson: string): Promise<boolean | void> | boolean | void;
  clearPendingShares?(): Promise<void> | void;
}

export interface PendingShare {
  url: string;
  text: string;
  idempotency_key: string;
  /** 공유를 보관한 계정 id. 로그인 전·예전 형식이면 null. */
  account_id?: string | null;
  /** 공유 시트에서 고른 폴더 id(선택). */
  collection_id?: string | null;
  /** 공유 시트의 '새 폴더 만들기'로 적은 이름(선택, 2026-12-21). 서버가 그 이름의 폴더를 만든다. */
  new_folder_name?: string | null;
  /**
   * 확장이 백그라운드 URLSession 에 넘긴 접수 상태(2026-12-19).
   * `queued`(보관만) · `uploading`(전송 중) · `failed`(전송 실패 — 앱 재전송 대상).
   */
  upload_state?: string | null;
  /** 마지막으로 상태를 바꾼 시각(epoch 초). 진행 중 판정에 쓴다. */
  updated_at?: number | null;
}

/** 성공이 확인되어 큐에서 지울 항목 — 계정과 receipt(idempotency_key)가 둘 다 맞아야 지운다. */
export interface PendingShareTarget {
  idempotency_key: string;
  account_id?: string | null;
}

let cachedModule: ShareQueueModule | null | undefined;

/** 공유 확장 모듈. Expo Go·웹에서는 null. */
export function shareQueueModule(): ShareQueueModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireOptionalNativeModule<ShareQueueModule>('TtangkongWidget');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

/**
 * 공유 확장이 오프라인·로그아웃 때 보관한 링크를 꺼낸다.
 *
 * 네이티브 모듈이 없는 Expo Go·웹에서는 빈 배열. **큐는 비우지 않는다** — 업로드에 성공한
 * 항목만 `removePendingShares` 로 지운다. 예전 모듈만 있으면(takePendingShares)
 * 그쪽으로 물러선다.
 */
export async function peekPendingShares(): Promise<PendingShare[]> {
  const module = shareQueueModule();
  if (!module) return [];
  const read = module.peekPendingShares ?? module.takePendingShares;
  if (!read) return [];
  try {
    const raw = await read.call(module);
    return parsePendingShares(raw);
  } catch {
    return [];
  }
}

/** 업로드에 성공한 항목만 큐에서 지운다. 실패하면 다음에 다시 읽어 다시 보낸다. */
export async function removePendingShares(targets: PendingShareTarget[]): Promise<boolean> {
  const module = shareQueueModule();
  if (!module?.removePendingShares || targets.length === 0) return false;
  try {
    // URL 만으로 지우지 않는다 — 계정과 receipt UUID 가 맞는 항목만 지우도록 둘을 함께 넘긴다.
    const removed = await module.removePendingShares(JSON.stringify(targets.map((target) => ({
      idempotency_key: target.idempotency_key,
      account_id: target.account_id ?? null,
    }))));
    return removed === true;
  } catch {
    return false;
  }
}

/** 큐를 한 번에 읽고 비우는 예전 경로(새 코드는 peek + remove). */
export async function takePendingShares(): Promise<PendingShare[]> {
  const module = shareQueueModule();
  if (!module?.takePendingShares) return [];
  try {
    const raw = await module.takePendingShares();
    return parsePendingShares(raw);
  } catch {
    return [];
  }
}

function parsePendingShares(raw: string): PendingShare[] {
  const parsed = JSON.parse(typeof raw === 'string' ? raw : '[]') as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    const row = item as Partial<PendingShare> | null;
    if (!row || typeof row.url !== 'string' || !row.url) return [];
    return [{
      url: row.url,
      text: typeof row.text === 'string' ? row.text : '',
      idempotency_key: typeof row.idempotency_key === 'string' && row.idempotency_key
        ? row.idempotency_key
        : `queued-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      // 확장이 적어 둔 계정·폴더. 없으면 null(예전 형식·로그인 전 공유).
      account_id: typeof row.account_id === 'string' && row.account_id ? row.account_id : null,
      collection_id: typeof row.collection_id === 'string' && row.collection_id ? row.collection_id : null,
      new_folder_name: typeof row.new_folder_name === 'string' && row.new_folder_name.trim()
        ? row.new_folder_name.trim()
        : null,
      // 2026-12-19: 백그라운드 업로드 상태. 예전 항목은 없음(null).
      upload_state: typeof row.upload_state === 'string' && row.upload_state ? row.upload_state : null,
      updated_at: typeof row.updated_at === 'number' && Number.isFinite(row.updated_at) ? row.updated_at : null,
    }];
  });
}
