/**
 * 마지막으로 받은 지도·목록을 기기에 담아 둔다 (오프라인 첫 화면).
 *
 * - 서버(Render 무료)가 잠들어 첫 요청이 17~25초 걸려도, 앱은 저장해 둔 목록을 **즉시** 그린다.
 * - 저장 단위는 계정(owner)별이다. 계정을 바꾸면 다른 사람 지도가 잠깐도 보이면 안 된다.
 * - 형식이 바뀌면 `version` 을 올려 예전 저장본을 조용히 버린다(깨진 JSON 은 null).
 * - 사진·태그·좌표까지 그대로 담아 카드·핀을 캐시에서도 그릴 수 있게 한다. 크기는 200곳으로 묶는다
 *   (AsyncStorage 한 항목이 수 MB 가 되지 않도록).
 */

import type { MetaResponse, Place } from '../api/types';

export const PLACE_CACHE_VERSION = 1;
export const PLACE_CACHE_MAX_PLACES = 200;

/** AsyncStorage 중 이 모듈이 쓰는 부분(테스트에서 메모리 저장소 주입). */
export interface PlaceCacheStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface PlaceCacheSnapshot {
  places: Place[];
  savedAt: string;
}

interface StoredSnapshot extends PlaceCacheSnapshot {
  version: number;
  owner: string;
}

function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

/** 계정·서버별 키. 다른 API(개발 서버)의 캐시와 섞이지 않는다. */
export function placeCacheKey(baseUrl: string, owner: string): string {
  return `pinmap.places.v${PLACE_CACHE_VERSION}:${normalizeBase(baseUrl)}:${owner}`;
}

export function metaCacheKey(baseUrl: string, owner: string): string {
  return `pinmap.meta.v${PLACE_CACHE_VERSION}:${normalizeBase(baseUrl)}:${owner}`;
}

/** 저장된 장소를 화면에 그릴 수 있는 최소 형태인지 확인한다(깨진 값은 버린다). */
function isPlace(value: unknown): value is Place {
  if (!value || typeof value !== 'object') return false;
  const place = value as Partial<Place>;
  return typeof place.id === 'string' && place.id.length > 0 && typeof place.name === 'string';
}

export function parseSnapshot(raw: string | null, owner: string): PlaceCacheSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const stored = parsed as Partial<StoredSnapshot>;
  if (stored.version !== PLACE_CACHE_VERSION || stored.owner !== owner) return null;
  if (!Array.isArray(stored.places)) return null;
  const places = stored.places.filter(isPlace).slice(0, PLACE_CACHE_MAX_PLACES);
  if (!places.length) return null;
  return { places, savedAt: typeof stored.savedAt === 'string' ? stored.savedAt : '' };
}

export async function readPlaceCache(
  storage: PlaceCacheStorage,
  baseUrl: string,
  owner: string,
): Promise<PlaceCacheSnapshot | null> {
  try {
    return parseSnapshot(await storage.getItem(placeCacheKey(baseUrl, owner)), owner);
  } catch {
    // 저장소를 못 읽어도 앱은 계속 켜져야 한다.
    return null;
  }
}

export async function writePlaceCache(
  storage: PlaceCacheStorage,
  baseUrl: string,
  owner: string,
  places: Place[],
  savedAt: string = new Date().toISOString(),
): Promise<void> {
  const trimmed = places.filter(isPlace).slice(0, PLACE_CACHE_MAX_PLACES);
  if (!trimmed.length) return;
  const payload: StoredSnapshot = { version: PLACE_CACHE_VERSION, owner, places: trimmed, savedAt };
  try {
    await storage.setItem(placeCacheKey(baseUrl, owner), JSON.stringify(payload));
  } catch {
    // 용량이 꽉 찼거나 저장에 실패해도 이번 실행은 그대로 둔다.
  }
}

export async function clearPlaceCache(storage: PlaceCacheStorage, baseUrl: string, owner: string): Promise<void> {
  try {
    await storage.removeItem?.(placeCacheKey(baseUrl, owner));
    await storage.removeItem?.(metaCacheKey(baseUrl, owner));
  } catch {
    // 무시: 로그아웃은 캐시 삭제 성공 여부와 무관하게 진행한다.
  }
}

/** `meta`(태그·카테고리·통계)도 담아 둔다. 없으면 화면이 칩 없이 뜬다. */
export async function readMetaCache(
  storage: PlaceCacheStorage,
  baseUrl: string,
  owner: string,
): Promise<MetaResponse | null> {
  try {
    const raw = await storage.getItem(metaCacheKey(baseUrl, owner));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { version?: number; meta?: MetaResponse } | null;
    if (!parsed || parsed.version !== PLACE_CACHE_VERSION || !parsed.meta) return null;
    return parsed.meta;
  } catch {
    return null;
  }
}

export async function writeMetaCache(
  storage: PlaceCacheStorage,
  baseUrl: string,
  owner: string,
  meta: MetaResponse,
): Promise<void> {
  try {
    await storage.setItem(metaCacheKey(baseUrl, owner), JSON.stringify({ version: PLACE_CACHE_VERSION, meta }));
  } catch {
    // 무시: 다음 실행에서 서버에서 다시 받는다.
  }
}
