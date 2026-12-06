/**
 * 최근 검색어·최근 본 장소(기기에만 저장, #5).
 *
 * - 핀터레스트·쏙핀처럼 검색 화면 첫 상태에 "최근 검색 5개"와 "최근 본 장소 5개"를 칩·카드로 보여 준다.
 * - 계정(owner)별로 따로 둔다: 계정을 바꾸면 다른 사람의 검색어가 보이면 안 된다.
 * - 서버로 보내지 않는다. 기기 저장소(AsyncStorage)에만 남고, 지우기 버튼 한 번으로 비운다.
 * - 형식이 바뀌면 `version`을 올려 예전 저장본을 조용히 버린다(깨진 JSON은 빈 배열).
 */

import type { Category } from '../api/types';

export const RECENT_VERSION = 1;
export const RECENT_SEARCH_LIMIT = 5;
export const RECENT_PLACE_LIMIT = 5;

/** AsyncStorage 중 이 모듈이 쓰는 부분(테스트에서 메모리 저장소 주입). */
export interface RecentStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

/** 검색 화면의 최근 본 장소 카드에 필요한 최소 정보. */
export interface RecentPlace {
  id: string;
  name: string;
  region: string | null;
  category: Category;
  lat: number | null;
  lng: number | null;
  /** 마지막으로 본 시각(ISO). 목록은 이 값의 내림차순이다. */
  viewedAt: string;
}

interface StoredList<T> {
  version: number;
  owner: string;
  items: T[];
}

const SEARCH_KEY = 'pinmap.recentSearches';
const PLACE_KEY = 'pinmap.recentPlaces';

function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

export function recentSearchKey(baseUrl: string, owner: string): string {
  return `${SEARCH_KEY}.v${RECENT_VERSION}:${normalizeBase(baseUrl)}:${owner}`;
}

export function recentPlaceKey(baseUrl: string, owner: string): string {
  return `${PLACE_KEY}.v${RECENT_VERSION}:${normalizeBase(baseUrl)}:${owner}`;
}

/** 검색어를 다듬는다. 빈 값·한 글자는 검색 기록으로 남기지 않는다. */
export function normalizeSearchTerm(raw: string): string | null {
  const text = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
  return text.length >= 2 ? text : null;
}

/** 같은 검색어는 맨 앞으로 올리고, 최대 5개만 남긴다. */
export function pushSearchTerm(list: readonly string[], raw: string): string[] {
  const term = normalizeSearchTerm(raw);
  if (!term) return [...list];
  const lower = term.toLowerCase();
  return [term, ...list.filter((item) => item.toLowerCase() !== lower)].slice(0, RECENT_SEARCH_LIMIT);
}

function parseList<T>(raw: string | null, owner: string, valid: (value: unknown) => value is T): T[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const stored = parsed as Partial<StoredList<T>>;
  if (stored.version !== RECENT_VERSION || stored.owner !== owner || !Array.isArray(stored.items)) return [];
  return stored.items.filter(valid);
}

function isTerm(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 2 && value.length <= 40;
}

function isRecentPlace(value: unknown): value is RecentPlace {
  if (!value || typeof value !== 'object') return false;
  const place = value as Partial<RecentPlace>;
  return Boolean(place.id && typeof place.id === 'string' && typeof place.name === 'string' && place.name);
}

export async function readRecentSearches(storage: RecentStorage, baseUrl: string, owner: string): Promise<string[]> {
  try {
    return parseList(await storage.getItem(recentSearchKey(baseUrl, owner)), owner, isTerm).slice(0, RECENT_SEARCH_LIMIT);
  } catch {
    return [];
  }
}

/** 검색어를 기록하고 새 목록을 돌려준다(화면이 바로 그린다). */
export async function rememberSearch(
  storage: RecentStorage,
  baseUrl: string,
  owner: string,
  raw: string,
): Promise<string[]> {
  const current = await readRecentSearches(storage, baseUrl, owner);
  const next = pushSearchTerm(current, raw);
  if (next.length === current.length && next.every((item, index) => item === current[index])) return next;
  try {
    await storage.setItem(recentSearchKey(baseUrl, owner), JSON.stringify({
      version: RECENT_VERSION, owner, items: next,
    } satisfies StoredList<string>));
  } catch {
    // 저장 실패는 검색을 막지 않는다.
  }
  return next;
}

export async function clearRecentSearches(storage: RecentStorage, baseUrl: string, owner: string): Promise<void> {
  try {
    await storage.removeItem?.(recentSearchKey(baseUrl, owner));
  } catch {
    // 무시: 다음에 다시 지우면 된다.
  }
}

export async function readRecentPlaces(storage: RecentStorage, baseUrl: string, owner: string): Promise<RecentPlace[]> {
  try {
    const list = parseList(await storage.getItem(recentPlaceKey(baseUrl, owner)), owner, isRecentPlace);
    return list.slice(0, RECENT_PLACE_LIMIT);
  } catch {
    return [];
  }
}

/** 최근 본 장소를 맨 앞으로 올린다(같은 장소는 한 번만, 최대 5개). */
export async function rememberPlaceViewed(
  storage: RecentStorage,
  baseUrl: string,
  owner: string,
  place: Pick<RecentPlace, 'id' | 'name' | 'region' | 'category' | 'lat' | 'lng'>,
  viewedAt: string = new Date().toISOString(),
): Promise<RecentPlace[]> {
  const current = await readRecentPlaces(storage, baseUrl, owner);
  const next: RecentPlace[] = [
    { ...place, viewedAt },
    ...current.filter((item) => item.id !== place.id),
  ].slice(0, RECENT_PLACE_LIMIT);
  try {
    await storage.setItem(recentPlaceKey(baseUrl, owner), JSON.stringify({
      version: RECENT_VERSION, owner, items: next,
    } satisfies StoredList<RecentPlace>));
  } catch {
    // 저장 실패는 장소 열람을 막지 않는다.
  }
  return next;
}

/** 계정을 바꾸거나 기록을 비울 때. 검색어·최근 본 장소를 함께 지운다. */
export async function clearRecentActivity(storage: RecentStorage, baseUrl: string, owner: string): Promise<void> {
  await clearRecentSearches(storage, baseUrl, owner);
  try {
    await storage.removeItem?.(recentPlaceKey(baseUrl, owner));
  } catch {
    // 무시.
  }
}
