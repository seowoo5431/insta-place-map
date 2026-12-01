import type { KeyValueStore } from './motionPreference';

/**
 * 직접 붙여넣기 화면의 마지막 입력(링크·캡션) 보관.
 *
 * - 추출이 실패해도, 화면을 닫았다 다시 열어도 입력이 남아 있게 한다.
 * - 저장이 끝난 뒤에만 지운다(새 링크로 시작).
 * - 저장소를 읽지 못하면 빈 값으로 시작하고, 쓰기 실패는 무시한다(화면 동작을 막지 않는다).
 */
export const PASTE_DRAFT_KEY = 'ttangkong.paste-draft.v1';

export interface PasteDraft {
  url: string;
  text: string;
}

export const EMPTY_PASTE_DRAFT: PasteDraft = { url: '', text: '' };

export function parsePasteDraft(raw: string | null | undefined): PasteDraft {
  if (!raw) return { ...EMPTY_PASTE_DRAFT };
  try {
    const data = JSON.parse(raw) as { url?: unknown; text?: unknown };
    return {
      url: typeof data.url === 'string' ? data.url : '',
      text: typeof data.text === 'string' ? data.text : '',
    };
  } catch {
    return { ...EMPTY_PASTE_DRAFT };
  }
}

/** 둘 다 비면 null — 저장소에서 지우라는 뜻. */
export function serializePasteDraft(draft: PasteDraft): string | null {
  const url = draft.url ?? '';
  const text = draft.text ?? '';
  if (!url.trim() && !text.trim()) return null;
  return JSON.stringify({ url, text });
}

export async function loadPasteDraft(store: KeyValueStore): Promise<PasteDraft> {
  try {
    return parsePasteDraft(await store.getItem(PASTE_DRAFT_KEY));
  } catch {
    return { ...EMPTY_PASTE_DRAFT };
  }
}

export async function savePasteDraft(store: KeyValueStore, draft: PasteDraft): Promise<void> {
  try {
    const serialized = serializePasteDraft(draft);
    if (serialized === null) await store.removeItem?.(PASTE_DRAFT_KEY);
    else await store.setItem(PASTE_DRAFT_KEY, serialized);
  } catch {
    /* 이번 실행의 입력은 화면 state 에 그대로 남아 있다. */
  }
}

export async function clearPasteDraft(store: KeyValueStore): Promise<void> {
  try {
    await store.removeItem?.(PASTE_DRAFT_KEY);
  } catch {
    /* 무시 */
  }
}
