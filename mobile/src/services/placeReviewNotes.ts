/**
 * 저장할 때 서버가 확신하지 못한 이유(`needs_review`)를 기기에 남긴다 (5차 C-1).
 *
 * 서버 스키마(Place)를 바꾸지 않고, 장소 id별로 AsyncStorage 에 한 칸씩 둔다.
 * - 저장 확인 화면이 저장을 마친 순간 `savePlaceReviewNote` 로 남긴다.
 * - 상세 화면은 `readPlaceReviewNote` 로 읽어 "왜 위치가 없는지"를 상단에 보여 준다.
 * - 위치를 정해 좌표가 생기면 `clearPlaceReviewNote` 로 그 칸을 지운다.
 * - 이 기록이 없는 예전 저장분(5차 이전)은 문구 없이 그대로 동작한다(호환).
 */

import type { ExtractResponse } from '../api/types';

export interface PlaceReviewNote {
  /** 서버가 확인하지 못한 항목: `coords`·`name`·`region`·`address`·`menus`. */
  fields: string[];
  /** 상세 상단에 보여 줄 한 줄. 만들 수 없으면 null. */
  message: string | null;
  /** 서버 `signals.location_review_reason`(overseas_signal·multiple_matches 등). */
  reason: string | null;
  /** 서버가 준 경고 문장(중복 제거, 최대 4줄). */
  warnings: string[];
  savedAt: string;
}

/** AsyncStorage 중 이 모듈이 쓰는 부분(테스트에서 메모리 저장소 주입). */
export interface ReviewNoteStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export const REVIEW_NOTE_PREFIX = 'pinmap.reviewNote.v1:';
export const REVIEW_NOTE_WARNING_MAX = 4;

/** 해외 가드가 좌표를 비웠을 때 서버가 주는 문장(그 문장을 그대로 이유로 쓴다). */
const OVERSEAS_WARNING_HINT = '해외 장소로 보여';

export function reviewNoteKey(placeId: string): string {
  return `${REVIEW_NOTE_PREFIX}${placeId.trim()}`;
}

function uniqueWarnings(warnings: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const warning of warnings ?? []) {
    const text = (warning ?? '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= REVIEW_NOTE_WARNING_MAX) break;
  }
  return out;
}

/**
 * 저장 결과에 남길 이유를 만든다. 남길 게 없으면 null.
 *
 * `hasCoords` 는 **저장된 장소**의 좌표 유무다(사용자가 위치를 직접 넣었으면 coords 는 뺀다).
 * 위치가 없는 채로 저장했으면 서버 목록에 없던 `coords` 도 이유에 넣는다.
 */
export function reviewNoteFrom(
  extract: Pick<ExtractResponse, 'needs_review' | 'warnings' | 'signals'> | null | undefined,
  options: { hasCoords: boolean; now?: Date; confirmedFields?: string[] },
): PlaceReviewNote | null {
  // 사용자가 저장 전에 직접 고친 항목(이름 등)은 확인이 끝난 것이라 이유에서 뺀다(6차 B).
  const confirmed = new Set((options.confirmedFields ?? []).filter(Boolean));
  const fields = [...new Set([...(extract?.needs_review ?? []), ...(options.hasCoords ? [] : ['coords'])])]
    .filter((field) => Boolean(field) && !confirmed.has(field));
  const warnings = uniqueWarnings(extract?.warnings);
  const message = reviewNoteMessage(fields, warnings);
  if (fields.length === 0 && !message) return null;
  return {
    fields,
    message,
    reason: (extract?.signals?.location_review_reason as string | undefined) ?? null,
    warnings,
    savedAt: (options.now ?? new Date()).toISOString(),
  };
}

/** 상세 상단에 쓸 한 줄. 위치가 없는 이유를 먼저 말하고, 없으면 이름 근거를 말한다. */
export function reviewNoteMessage(fields: string[], warnings: string[] = []): string | null {
  const overseas = warnings.find((warning) => warning.includes(OVERSEAS_WARNING_HINT));
  if (overseas) return overseas;
  if (fields.includes('coords')) {
    return '지도에서 위치를 확정하지 못했어요. 위치를 정하면 지도에 남아요.';
  }
  if (fields.includes('name')) {
    return '가게명을 확신하기 어려워요. 이름을 확인해 주세요.';
  }
  if (fields.includes('address')) {
    return '주소를 찾지 못했어요. 위치를 정하면 지도에 남아요.';
  }
  return null;
}

/** 저장된 JSON → 노트. 형식이 깨졌거나 비었으면 null(예전 저장분과 같은 취급). */
export function parseReviewNote(raw: string | null): PlaceReviewNote | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const value = parsed as Partial<PlaceReviewNote>;
  const fields = Array.isArray(value.fields) ? value.fields.filter((field) => typeof field === 'string') : [];
  const warnings = Array.isArray(value.warnings) ? value.warnings.filter((w) => typeof w === 'string') : [];
  const message = typeof value.message === 'string' && value.message.trim() ? value.message : null;
  if (fields.length === 0 && !message) return null;
  return {
    fields,
    message,
    reason: typeof value.reason === 'string' ? value.reason : null,
    warnings,
    savedAt: typeof value.savedAt === 'string' ? value.savedAt : '',
  };
}

export async function savePlaceReviewNote(
  storage: ReviewNoteStorage,
  placeId: string,
  note: PlaceReviewNote | null,
): Promise<void> {
  if (!placeId || !note) return;
  try {
    await storage.setItem(reviewNoteKey(placeId), JSON.stringify(note));
  } catch {
    // 저장에 실패해도 이번 실행은 그대로 둔다(다음에 저장하면 다시 남는다).
  }
}

export async function readPlaceReviewNote(
  storage: ReviewNoteStorage,
  placeId: string,
): Promise<PlaceReviewNote | null> {
  if (!placeId) return null;
  try {
    return parseReviewNote(await storage.getItem(reviewNoteKey(placeId)));
  } catch {
    return null;
  }
}

/**
 * 사용자가 이유를 풀었을 때 노트를 줄인다 (6차 B).
 *
 * - 위치를 정해 좌표가 생기면 이유 자체가 필요 없으므로 노트를 통째로 지운다.
 * - 이름을 확정·수정하면 `name` 만 뺀다. 남는 이유가 없으면 노트를 지운다.
 */
export function pruneReviewNote(
  note: PlaceReviewNote,
  fix: { hasCoords?: boolean; nameConfirmed?: boolean },
): PlaceReviewNote | null {
  if (fix.hasCoords) return null;
  if (!fix.nameConfirmed || !note.fields.includes('name')) return note;
  const fields = note.fields.filter((field) => field !== 'name');
  const message = reviewNoteMessage(fields, note.warnings);
  if (fields.length === 0 && !message) return null;
  return { ...note, fields, message };
}

/** 기기에 남은 이유를 실제로 고친 뒤 호출한다. 남은 이유(없으면 null)를 돌려준다. */
export async function applyPlaceReviewFix(
  storage: ReviewNoteStorage,
  placeId: string,
  fix: { hasCoords?: boolean; nameConfirmed?: boolean },
): Promise<PlaceReviewNote | null> {
  const note = await readPlaceReviewNote(storage, placeId);
  if (!note) {
    if (fix.hasCoords) await clearPlaceReviewNote(storage, placeId);
    return null;
  }
  const next = pruneReviewNote(note, fix);
  if (!next) {
    await clearPlaceReviewNote(storage, placeId);
    return null;
  }
  if (next !== note) await savePlaceReviewNote(storage, placeId, next);
  return next;
}

export async function clearPlaceReviewNote(storage: ReviewNoteStorage, placeId: string): Promise<void> {
  if (!placeId) return;
  try {
    await storage.removeItem?.(reviewNoteKey(placeId));
  } catch {
    // 무시: 다음에 읽었을 때 이유가 남아 있어도 화면은 좌표를 먼저 본다.
  }
}
