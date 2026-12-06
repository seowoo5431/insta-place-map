/**
 * 공유 지도에서 "이 작성자 코멘트 숨기기"를 기기에 기억한다(App Store 1.2 사용자 차단).
 *
 * 서버는 코멘트마다 `author_key`(계정·닉네임을 그대로 노출하지 않는 해시)를 준다.
 * 앱은 그 키 목록만 AsyncStorage 에 두고, 목록에 있는 작성자의 코멘트를 화면에서 뺀다.
 * 계정을 바꿔도 같은 사람의 글은 계속 숨겨지도록 기기 단위로 저장한다(최대 200명).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const BLOCKED_AUTHORS_KEY = 'ttangkong.blockedCommentAuthors.v1';
export const BLOCKED_AUTHORS_MAX = 200;

/** AsyncStorage 와 같은 모양의 최소 저장소(테스트에서 메모리 구현을 넣는다). */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** 저장된 JSON을 키 배열로 읽는다. 깨진 값·중복은 조용히 버린다. */
export function parseBlockedAuthors(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0))]
      .slice(0, BLOCKED_AUTHORS_MAX);
  } catch {
    return [];
  }
}

/** 목록에 키를 더한다(맨 앞이 최근, 한도 넘으면 오래된 것부터 버린다). */
export function addBlockedAuthor(list: readonly string[], key: string | null | undefined): string[] {
  const value = (key ?? '').trim();
  if (!value) return [...list];
  return [value, ...list.filter((item) => item !== value)].slice(0, BLOCKED_AUTHORS_MAX);
}

export function removeBlockedAuthor(list: readonly string[], key: string): string[] {
  return list.filter((item) => item !== key);
}

export async function loadBlockedAuthors(store: KeyValueStore = AsyncStorage): Promise<string[]> {
  try {
    return parseBlockedAuthors(await store.getItem(BLOCKED_AUTHORS_KEY));
  } catch {
    return [];
  }
}

export async function saveBlockedAuthors(
  list: readonly string[],
  store: KeyValueStore = AsyncStorage,
): Promise<void> {
  try {
    await store.setItem(BLOCKED_AUTHORS_KEY, JSON.stringify([...list].slice(0, BLOCKED_AUTHORS_MAX)));
  } catch {
    // 저장 실패는 화면 동작을 막지 않는다(이번 화면에서는 숨김 상태를 유지).
  }
}

/** 작성자를 차단하고 갱신된 목록을 돌려준다. */
export async function blockAuthor(key: string, store: KeyValueStore = AsyncStorage): Promise<string[]> {
  const current = await loadBlockedAuthors(store);
  const next = addBlockedAuthor(current, key);
  await saveBlockedAuthors(next, store);
  return next;
}

/** 차단을 풀고 갱신된 목록을 돌려준다. */
export async function unblockAuthor(key: string, store: KeyValueStore = AsyncStorage): Promise<string[]> {
  const current = await loadBlockedAuthors(store);
  const next = removeBlockedAuthor(current, key);
  await saveBlockedAuthors(next, store);
  return next;
}

/** 숨긴 작성자를 모두 다시 보이게 한다. */
export async function clearBlockedAuthors(store: KeyValueStore = AsyncStorage): Promise<void> {
  await saveBlockedAuthors([], store);
}

/** 차단 목록에 없는 작성자의 코멘트만 남긴다(내 글은 항상 보인다). */
export function visibleComments<T extends { author_key?: string | null; mine?: boolean }>(
  comments: readonly T[],
  blocked: ReadonlySet<string>,
): T[] {
  if (blocked.size === 0) return [...comments];
  return comments.filter((comment) => comment.mine || !comment.author_key || !blocked.has(comment.author_key));
}
