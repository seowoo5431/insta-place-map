/**
 * 사진·메뉴·영업시간을 **한 번만** 받아 캐시에 담는 함수들(2026-12-13).
 *
 * 훅(`useVenuePhotos`, `useVenueMenu`, `useOpeningHours`)과 백그라운드 프리페치
 * (`services/venueWarmup`)가 같은 함수를 쓴다. 그래서 핀을 누르기 전에 미리 받아 둔 값과
 * 화면이 직접 받은 값이 같은 캐시 줄에 담기고, 같은 요청이 겹치지 않는다(in-flight 공유).
 *
 * 실패는 조용히 넘긴다 — 사진·메뉴는 덤 정보라 저장·길찾기 흐름을 막지 않는다.
 * 다만 한도(429)는 "없음"으로 담지 않는다(잠깐 뒤 다시 받아야 하므로).
 */

import { ApiError, type ApiClient } from '../api/client';
import type { MapSymbolTap, OpeningHours, Place, VenueMenu, VenuePhotoAttribution } from '../api/types';
import { readVenueInfo, writeVenueInfo } from './venueInfoCache';

export interface VenuePhotoSet {
  urls: string[];
  attribution: VenuePhotoAttribution | null;
}

/** 먹는 곳(메뉴가 있는 곳)인가 — 메뉴 조회는 이런 곳만 부른다. */
export function menuEligible(place: { category?: string | null } | null | undefined): boolean {
  return place?.category === '맛집' || place?.category === '카페' || place?.category === '술집';
}

function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.isRateLimited;
}

/**
 * "이 장소는 사진·메뉴가 없다"를 잠깐만 기억한다(10분).
 * 없는 결과를 오래 담으면 사진이 생겨도 못 보고, 아예 안 담으면 목록이 바뀔 때마다 같은
 * 요청을 다시 보낸다. 그래서 메모리에만 10분 둔다(기기 저장소에는 담지 않는다).
 */
const NEGATIVE_TTL_MS = 10 * 60 * 1000;
const negativeUntil = new Map<string, number>();

function recentlyEmpty(requestKey: string): boolean {
  const until = negativeUntil.get(requestKey);
  if (!until) return false;
  if (Date.now() > until) {
    negativeUntil.delete(requestKey);
    return false;
  }
  return true;
}

function rememberEmpty(requestKey: string): void {
  negativeUntil.set(requestKey, Date.now() + NEGATIVE_TTL_MS);
}

// ---------------------------------------------------------------------------
// 사진
// ---------------------------------------------------------------------------

const photoInflight = new Map<string, Promise<VenuePhotoSet>>();

/** 이미 담아 둔 사진 목록(없으면 `null`). 첫 렌더에서 동기적으로 쓴다. */
export function cachedVenuePhotos(placeId: string | null | undefined): VenuePhotoSet | null {
  return readVenueInfo<VenuePhotoSet>('photos', placeId);
}

/** 저장 장소의 매장 사진(최대 6장)을 캐시에 담아 돌려준다. */
export function fetchVenuePhotos(api: ApiClient, placeId: string): Promise<VenuePhotoSet> {
  const cached = cachedVenuePhotos(placeId);
  if (cached) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|photos|${placeId}`;
  const pending = photoInflight.get(requestKey);
  if (pending) return pending;
  if (recentlyEmpty(requestKey)) return Promise.resolve({ urls: [], attribution: null });
  const request = api.getVenuePhotos(placeId)
    .then((result) => {
      const photos = result.venue_photos?.photos ?? [];
      const urls = photos
        .map((item) => item.url)
        .filter((url): url is string => typeof url === 'string' && url.length > 0);
      const value: VenuePhotoSet = { urls, attribution: result.venue_photos?.attribution ?? null };
      // 사진이 없으면 담지 않는다 — 없다고 7일 동안 못 보는 일이 없게.
      if (urls.length) writeVenueInfo('photos', placeId, value);
      else rememberEmpty(requestKey);
      return value;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return { urls: [], attribution: null } satisfies VenuePhotoSet;
    })
    .finally(() => photoInflight.delete(requestKey));
  photoInflight.set(requestKey, request);
  return request;
}

// ---------------------------------------------------------------------------
// 메뉴
// ---------------------------------------------------------------------------

const menuInflight = new Map<string, Promise<VenueMenu | null>>();

/** 이미 담아 둔 메뉴(없으면 `null`). */
export function cachedVenueMenu(placeId: string | null | undefined): VenueMenu | null {
  return readVenueInfo<VenueMenu>('menu', placeId);
}

/** 저장 장소의 실시간 메뉴(네이버 플레이스 → 헤이유미)를 캐시에 담아 돌려준다. */
export function fetchPlaceVenueMenu(api: ApiClient, place: Pick<Place, 'id' | 'category' | 'is_sample'>): Promise<VenueMenu | null> {
  if (!place.id || place.is_sample || !menuEligible(place)) return Promise.resolve(null);
  const cached = cachedVenueMenu(place.id);
  if (cached) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|menu|${place.id}`;
  const pending = menuInflight.get(requestKey);
  if (pending) return pending;
  if (recentlyEmpty(requestKey)) return Promise.resolve(null);
  const request = api.getVenueMenu(place.id)
    .then((result) => {
      const menu = result.venue_menu ?? null;
      if (menu && (menu.menus?.length ?? 0) > 0) writeVenueInfo('menu', place.id, menu);
      else rememberEmpty(requestKey);
      return menu;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return null;
    })
    .finally(() => menuInflight.delete(requestKey));
  menuInflight.set(requestKey, request);
  return request;
}

/** 저장 안 된 지도 핀(이름표)의 메뉴. 이름·주소가 같은 곳이면 같은 캐시 줄을 쓴다. */
export function symbolMenuKey(tap: MapSymbolTap, name: string, address: string): string {
  return `symbol:${tap.caption}|${tap.latitude.toFixed(4)}|${tap.longitude.toFixed(4)}|${name}|${address}`;
}

export function cachedSymbolMenu(keyValue: string): VenueMenu | null {
  return readVenueInfo<VenueMenu>('menu', keyValue);
}

export function fetchSymbolVenueMenu(
  api: ApiClient, place: Pick<Place, 'name' | 'address' | 'category'>, tap: MapSymbolTap,
): Promise<VenueMenu | null> {
  if (!place.name || !place.address || !menuEligible(place)) return Promise.resolve(null);
  const cacheKey = symbolMenuKey(tap, place.name, place.address);
  const cached = cachedSymbolMenu(cacheKey);
  if (cached) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|menu|${cacheKey}`;
  const pending = menuInflight.get(requestKey);
  if (pending) return pending;
  const request = api.getMapSymbol(
    { caption: tap.caption, latitude: tap.latitude, longitude: tap.longitude },
    { includeMenu: true },
  )
    .then((result) => {
      const menu = result.place?.name === place.name && result.place.address === place.address
        ? result.venue_menu ?? null
        : null;
      if (menu && (menu.menus?.length ?? 0) > 0) writeVenueInfo('menu', cacheKey, menu);
      return menu;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return null;
    })
    .finally(() => menuInflight.delete(requestKey));
  menuInflight.set(requestKey, request);
  return request;
}

// ---------------------------------------------------------------------------
// 영업시간
// ---------------------------------------------------------------------------

const hoursInflight = new Map<string, Promise<OpeningHours | null>>();

export function cachedOpeningHours(placeId: string | null | undefined): OpeningHours | undefined {
  return readVenueInfo<OpeningHours>('hours', placeId) ?? undefined;
}

export function fetchOpeningHours(api: Pick<ApiClient, 'baseUrl' | 'getOpeningHours'>, placeId: string): Promise<OpeningHours | null> {
  const cached = cachedOpeningHours(placeId);
  if (cached !== undefined) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|hours|${placeId}`;
  const pending = hoursInflight.get(requestKey);
  if (pending) return pending;
  if (recentlyEmpty(requestKey)) return Promise.resolve(null);
  const request = api.getOpeningHours(placeId)
    .then((response) => {
      const hours = response.opening_hours ?? null;
      if (hours) writeVenueInfo('hours', placeId, hours);
      else rememberEmpty(requestKey);
      return hours;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return null;
    })
    .finally(() => hoursInflight.delete(requestKey));
  hoursInflight.set(requestKey, request);
  return request;
}
