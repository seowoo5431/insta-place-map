/**
 * iOS 공유 확장이 보관한 링크(`share.pending.v1`)를 **누구 것으로 보낼지** 정하는 순수 함수.
 *
 * 4차 점검: 예전에는 앱이 큐를 그대로 꺼내 지금 로그인한 계정으로 보냈다. 그래서
 * - A 계정으로 공유해 둔 링크를 B 계정으로 로그인한 뒤 자동 전송하면 **B의 지도에 A의 링크**가 들어갔고,
 * - 로그인 전(계정 정보 없음)에 쌓인 링크도 아무 확인 없이 보내졌다.
 *
 * 규칙
 * - `account_id` 가 지금 계정과 같으면 → 자동 전송(`mine`)
 * - 다른 계정 것이면 → 보내지 않고 큐에 그대로 둔다(`others`)
 * - `account_id` 가 없는 예전·로그인 전 항목 → 자동 전송하지 않고 사용자에게 확인(`legacy`)
 */

export interface PendingShareLike {
  url: string;
  text: string;
  idempotency_key: string;
  /** 공유를 보관한 계정 id. 예전 형식·로그인 전 공유에는 없다. */
  account_id?: string | null;
  /** 공유 시트에서 고른 폴더 id(선택). */
  collection_id?: string | null;
  /** 확장이 백그라운드 URLSession 에 넘긴 접수 상태(2026-12-19): `queued` · `uploading` · `failed`. */
  upload_state?: string | null;
  /** 마지막 상태 변경 시각(epoch 초). */
  updated_at?: number | null;
  /** 보관 시각(epoch 초). */
  created_at?: number | null;
}

/** 백그라운드 전송 중으로 볼 최대 시간(초). 지나면 멈춘 것으로 보고 앱이 다시 보낸다. */
export const SHARE_UPLOAD_IN_FLIGHT_TIMEOUT_SECONDS = 120;

/**
 * 공유 확장이 백그라운드 URLSession 에 맡긴 접수가 아직 진행 중인가(2026-12-19, 널 검토).
 *
 * 진행 중(`upload_state === 'uploading'`)인 동안 앱이 곧바로 같은 링크를 다시 보내면
 * 확장 업로드(서버 푸시 예약)와 앱 접수(로컬 알림)가 겹칠 수 있다. 그래서 완료
 * (200/202 + job_id → 큐에서 제거)나 실패(`failed`)가 확인될 때까지, 또는 시간이 너무
 * 지나 멈춘 것으로 보일 때까지 재전송을 미룬다.
 */
export function isShareUploadInFlight(
  item: PendingShareLike,
  nowMs: number = Date.now(),
  timeoutSeconds: number = SHARE_UPLOAD_IN_FLIGHT_TIMEOUT_SECONDS,
): boolean {
  if ((item.upload_state ?? '') !== 'uploading') return false;
  const updated = item.updated_at ?? item.created_at ?? null;
  if (typeof updated !== 'number' || !Number.isFinite(updated) || updated <= 0) return false;
  return nowMs - updated * 1000 < timeoutSeconds * 1000;
}

/** 재전송을 미뤄야 하는(백그라운드 전송 중인) 항목과 지금 보낼 수 있는 항목을 나눈다. */
export function partitionUploadingShares<T extends PendingShareLike>(
  items: readonly T[],
  nowMs: number = Date.now(),
): { ready: T[]; inFlight: T[] } {
  const ready: T[] = [];
  const inFlight: T[] = [];
  for (const item of items) {
    if (isShareUploadInFlight(item, nowMs)) inFlight.push(item);
    else ready.push(item);
  }
  return { ready, inFlight };
}

export interface PendingShareGroups<T extends PendingShareLike> {
  mine: T[];
  others: T[];
  legacy: T[];
}

export function splitPendingShares<T extends PendingShareLike>(
  items: readonly T[],
  accountId: string | null,
): PendingShareGroups<T> {
  const mine: T[] = [];
  const others: T[] = [];
  const legacy: T[] = [];
  for (const item of items) {
    const owner = (item.account_id ?? '').trim();
    if (!owner) legacy.push(item);
    else if (accountId && owner === accountId) mine.push(item);
    else others.push(item);
  }
  return { mine, others, legacy };
}

/**
 * 게스트 → 로그인 '이어가기'가 끝났을 때, 게스트 계정으로 쌓인 대기 링크를 새 계정의 것으로 옮겨 본다(6차 점검 G).
 *
 * 이어가기는 서버에서 게스트 장소를 새 계정으로 통째로 옮긴다. 그런데 큐 항목에는 옛
 * `account_id`(게스트 id)가 그대로 남아, `splitPendingShares` 입장에선 '다른 계정 것'이
 * 되어 영원히 보내지지 않았다. 이어가기 전 계정 id 를 알면 그 항목만 새 계정으로 바꿔
 * 보낼 수 있다(큐를 통째로 지우거나 다른 사람의 항목을 건드리지 않는다).
 */
export function promoteGuestShares<T extends PendingShareLike>(
  items: readonly T[],
  guestAccountId: string | null | undefined,
  newAccountId: string | null | undefined,
): T[] {
  const guest = (guestAccountId ?? '').trim();
  const next = (newAccountId ?? '').trim();
  if (!guest || !next || guest === next) return [];
  return items
    .filter((item) => (item.account_id ?? '').trim() === guest)
    .map((item) => ({ ...item, account_id: next }));
}

/**
 * 저장된 폴더가 아직 그 계정에 있는지 확인한다.
 * 폴더가 사라졌으면 링크를 버리지 않고 **폴더 없이** 담은 뒤, 저장 화면에서 다시 고르게 한다.
 *
 * `folderIds`가 `null`이면 폴더 목록을 **못 읽은** 것이다(오프라인·서버 오류). 이때는
 * "폴더가 없어졌다"고 단정하지 않고 공유할 때 고른 폴더를 그대로 둔다 — 목록을 못 받았다는
 * 이유로 사용자가 고른 폴더를 잃거나 '폴더가 없어졌어요' 묻는 창을 띄우면 안 된다.
 */
export function resolvePendingFolder(
  item: PendingShareLike,
  folderIds: ReadonlySet<string> | null,
): { folderId: string | null; missing: boolean } {
  const stored = (item.collection_id ?? '').trim();
  if (!stored) return { folderId: null, missing: false };
  if (folderIds === null) return { folderId: stored, missing: false };
  return folderIds.has(stored) ? { folderId: stored, missing: false } : { folderId: null, missing: true };
}

/** 폴더를 고르지 않은 항목 — 폴더 목록 조회를 기다리지 않고 바로 보낼 수 있다. */
export function itemsWithoutFolder<T extends PendingShareLike>(items: readonly T[]): T[] {
  return items.filter((item) => !(item.collection_id ?? '').trim());
}

/** 폴더를 고른 항목 — 보낼 때 폴더 목록을 확인해야 한다. */
export function itemsWithFolder<T extends PendingShareLike>(items: readonly T[]): T[] {
  return items.filter((item) => Boolean((item.collection_id ?? '').trim()));
}
