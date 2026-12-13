/**
 * 사진·메뉴·영업시간을 **한 번만** 받아 캐시에 담는 함수들(2026-12-13).
 *
 * 훅(`useVenuePhotos`, `useVenueMenu`, `useOpeningHours`)과 백그라운드 프리페치
 * (`services/venueWarmup`)가 같은 함수를 쓴다. 그래서 핀을 누르기 전에 미리 받아 둔 값과
 * 화면이 직접 받은 값이 같은 캐시 줄에 담기고, 같은 요청이 겹치지 않는다(in-flight 공유).
 *
 * 2026-12-13 서우 님: "사진·메뉴가 초스피드로 떠야 해". 예전에는 상세를 열 때 세 요청
 * (`/venue-photos`·`/venue-menu`·`/opening-hours`)이 나가고, 요청마다 서버가 인증·장소 조회로
 * DB(서울)를 왕복해 히트인데도 0.9초가 걸렸다. 이제 **`/venue-bundle` 한 번**으로 세 구역을
 * 받는다. 세 훅이 동시에 불려도 in-flight 공유로 서버 요청은 하나다.
 *
 * 실패는 조용히 넘긴다 — 사진·메뉴는 덤 정보라 저장·길찾기 흐름을 막지 않는다.
 * 다만 한도(429)는 "없음"으로 담지 않는다(잠깐 뒤 다시 받아야 하므로).
 */

import { ApiError, type ApiClient } from '../api/client';
import type {
  MapSymbolTap, OpeningHours, Place, VenueBundle, VenueMenu, VenuePhotoAttribution,
} from '../api/types';
import { readVenueInfo, writeVenueInfo } from './venueInfoCache';

export interface VenuePhotoSet {
  urls: string[];
  /** `urls`와 같은 순서의 카드용 400px 썸네일(네이버). 없는 자리는 비어 있다. */
  thumbs?: string[];
  attribution: VenuePhotoAttribution | null;
}

/** 번들 한 번의 결과(캐시에 이미 담은 값도 같은 모양으로 돌려준다). */
export interface VenueBundleResult {
  photos: VenuePhotoSet | null;
  menu: VenueMenu | null;
  hours: OpeningHours | null;
  /** 서버가 세 구역을 모두 받아 둔 상태인지(false면 곧 한 번 더 물어볼 만하다). */
  ready: boolean;
}

/**
 * 메뉴를 물어볼 만한 곳인가.
 *
 * 2026-12-13: 예전에는 `맛집·카페·술집`일 때만 메뉴를 받았다. 그런데 지도 이름표로 담은 동네
 * 백반집이 `기타`로 저장되거나(업종 문자열이 낯설 때) 공유·붙여넣기로 담은 가게가 `기타`이면
 * 메뉴를 아예 묻지 않아, 사진은 떠도 메뉴가 늘 비어 보였다(서우 님: "한정식 백반 이러면서
 * 안 나오는 곳 겁나 많은데"). 메뉴는 사진과 **같은 `/venue-bundle` 요청**에 실려 오므로
 * 업종과 상관없이 물어도 추가 요청이 없다. 서버가 메뉴를 모르면 `null`로 답한다.
 */
export function menuEligible(place: { category?: string | null } | null | undefined): boolean {
  return Boolean(place);
}

function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.isRateLimited;
}

/** 예전 서버(번들 경로가 없는 배포)면 개별 요청으로 되돌린다. */
function isMissingRoute(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405 || error.status === 501);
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

/** 테스트용: "없음" 기억을 비운다. */
export function resetVenueInfoNegatives(): void {
  negativeUntil.clear();
}

// --------------------------------------------------------------------------- //
// 묶음(사진 + 메뉴 + 영업시간) — 서버 요청 하나
// --------------------------------------------------------------------------- //

const bundleInflight = new Map<string, Promise<VenueBundleResult>>();

function photoSetFrom(bundle: VenueBundle): VenuePhotoSet | null {
  const photos = bundle.venue_photos?.photos ?? [];
  const items = photos.filter((item) => typeof item.url === 'string' && item.url.length > 0);
  const urls = items.map((item) => item.url);
  if (!urls.length) return null;
  // 카드용 작은 썸네일은 같은 순서로 둔다(없는 자리는 빈 문자열 → 원래 주소로 그린다).
  const thumbs = items.map((item) => item.thumb ?? '');
  const set: VenuePhotoSet = { urls, attribution: bundle.venue_photos?.attribution ?? null };
  if (thumbs.some(Boolean)) set.thumbs = thumbs;
  return set;
}

/**
 * 서버가 준 묶음을 캐시에 담는다. 비어 있는 구역은 **서버가 다 받아 둔 상태(`ready`)**일 때만
 * "없음"으로 기억한다(아직 채우는 중이면 다음에 다시 받는다).
 */
export function applyVenueBundle(placeId: string, bundle: VenueBundle, apiBase = ''): VenueBundleResult {
  const requestKey = (section: string) => `${apiBase}|${section}|${placeId}`;
  const photos = photoSetFrom(bundle);
  if (photos) writeVenueInfo('photos', placeId, photos);
  const menu = bundle.venue_menu && (bundle.venue_menu.menus?.length ?? 0) > 0 ? bundle.venue_menu : null;
  if (menu) writeVenueInfo('menu', placeId, menu);
  const hours = bundle.opening_hours ?? null;
  if (hours) writeVenueInfo('hours', placeId, hours);
  if (bundle.ready) {
    if (!photos) rememberEmpty(requestKey('photos'));
    if (!menu) rememberEmpty(requestKey('menu'));
    if (!hours) rememberEmpty(requestKey('hours'));
  }
  return { photos, menu, hours, ready: Boolean(bundle.ready) };
}

/** 캐시에 이미 있는 구역만으로 묶음을 만든다(없으면 null). */
function cachedBundle(placeId: string): VenueBundleResult | null {
  const photos = readVenueInfo<VenuePhotoSet>('photos', placeId);
  const menu = readVenueInfo<VenueMenu>('menu', placeId);
  const hours = readVenueInfo<OpeningHours>('hours', placeId);
  if (!photos && !menu && !hours) return null;
  return { photos: photos ?? null, menu: menu ?? null, hours: hours ?? null, ready: Boolean(photos && hours) };
}

/**
 * 가게 한 곳의 사진·메뉴·영업시간을 **한 요청**으로 받아 캐시에 담는다.
 * 같은 장소를 동시에 여러 훅이 불러도 요청은 하나(in-flight 공유)다.
 *
 * `requireMenu`: 메뉴를 기다리는 호출(메뉴 훅·선반입)은 기기에 사진·영업시간만 담겨 있으면
 * 캐시로 끝내지 않고 한 번 더 받는다. 예전 앱은 `기타` 업종의 메뉴를 묻지 않아 사진·영업시간만
 * 담아 두었으므로, 그대로 두면 앱을 업데이트해도 그 가게들의 메뉴가 7일 동안 비어 보인다
 * (2026-12-13). 서버는 이 요청을 DB 캐시로 답해 네이버를 다시 부르지 않는다.
 */
export function fetchVenueBundle(
  api: Pick<ApiClient, 'baseUrl' | 'getVenueBundle'>, placeId: string, options?: { requireMenu?: boolean },
): Promise<VenueBundleResult> {
  const cached = cachedBundle(placeId);
  if (cached && (!options?.requireMenu || cached.menu)) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|bundle|${placeId}`;
  const pending = bundleInflight.get(requestKey);
  if (pending) return pending;
  const request = api.getVenueBundle(placeId)
    .then((bundle) => applyVenueBundle(placeId, bundle, api.baseUrl))
    .catch((error: unknown) => {
      if (isRateLimited(error) || isMissingRoute(error)) throw error;
      return { photos: null, menu: null, hours: null, ready: false } satisfies VenueBundleResult;
    })
    .finally(() => bundleInflight.delete(requestKey));
  bundleInflight.set(requestKey, request);
  return request;
}

/** 여러 곳을 한 요청으로 미리 받아 캐시에 담는다(지도 선반입). 응답에 아직 없는 곳 id를 돌려준다. */
export async function prewarmVenueBundles(
  api: Pick<ApiClient, 'baseUrl' | 'prewarmVenues'>, placeIds: string[],
): Promise<{ warmed: string[]; pending: string[] }> {
  if (!placeIds.length) return { warmed: [], pending: [] };
  const response = await api.prewarmVenues(placeIds);
  const warmed: string[] = [];
  for (const [placeId, bundle] of Object.entries(response.items ?? {})) {
    if (!bundle || !bundle.place_id) continue;
    applyVenueBundle(placeId, bundle, api.baseUrl);
    warmed.push(placeId);
  }
  return { warmed, pending: response.pending ?? [] };
}

// --------------------------------------------------------------------------- //
// 사진
// --------------------------------------------------------------------------- //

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
  const empty: VenuePhotoSet = { urls: [], attribution: null };
  const request = fetchVenueBundle(api, placeId)
    .then((bundle) => bundle.photos ?? empty)
    .catch((error: unknown) => {
      if (isMissingRoute(error)) return fetchVenuePhotosLegacy(api, placeId);
      if (isRateLimited(error)) throw error;
      return empty;
    })
    .finally(() => photoInflight.delete(requestKey));
  photoInflight.set(requestKey, request);
  return request;
}

/** 예전 서버용 개별 요청(번들 경로가 404일 때만). */
function fetchVenuePhotosLegacy(api: ApiClient, placeId: string): Promise<VenuePhotoSet> {
  return api.getVenuePhotos(placeId)
    .then((result) => {
      const items = (result.venue_photos?.photos ?? []).filter((item) => typeof item.url === 'string' && item.url.length > 0);
      const urls = items.map((item) => item.url);
      const value: VenuePhotoSet = { urls, attribution: result.venue_photos?.attribution ?? null };
      const thumbs = items.map((item) => item.thumb ?? '');
      if (thumbs.some(Boolean)) value.thumbs = thumbs;
      if (urls.length) writeVenueInfo('photos', placeId, value);
      else rememberEmpty(`${api.baseUrl}|photos|${placeId}`);
      return value;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return { urls: [], attribution: null } satisfies VenuePhotoSet;
    });
}

// --------------------------------------------------------------------------- //
// 메뉴
// --------------------------------------------------------------------------- //

const menuInflight = new Map<string, Promise<VenueMenu | null>>();

/** 이미 담아 둔 메뉴(없으면 `null`). */
export function cachedVenueMenu(placeId: string | null | undefined): VenueMenu | null {
  return readVenueInfo<VenueMenu>('menu', placeId);
}

/** 저장 장소의 실시간 메뉴를 캐시에 담아 돌려준다. */
export function fetchPlaceVenueMenu(
  api: ApiClient, place: Pick<Place, 'id' | 'category' | 'is_sample'>,
): Promise<VenueMenu | null> {
  if (!place.id || place.is_sample || !menuEligible(place)) return Promise.resolve(null);
  const cached = cachedVenueMenu(place.id);
  if (cached) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|menu|${place.id}`;
  const pending = menuInflight.get(requestKey);
  if (pending) return pending;
  if (recentlyEmpty(requestKey)) return Promise.resolve(null);
  const request = fetchVenueBundle(api, place.id, { requireMenu: true })
    .then((bundle) => bundle.menu)
    .catch((error: unknown) => {
      if (isMissingRoute(error)) return fetchVenueMenuLegacy(api, place.id as string);
      if (isRateLimited(error)) throw error;
      return null;
    })
    .finally(() => menuInflight.delete(requestKey));
  menuInflight.set(requestKey, request);
  return request;
}

function fetchVenueMenuLegacy(api: ApiClient, placeId: string): Promise<VenueMenu | null> {
  return api.getVenueMenu(placeId)
    .then((result) => {
      const menu = result.venue_menu ?? null;
      if (menu && (menu.menus?.length ?? 0) > 0) writeVenueInfo('menu', placeId, menu);
      else rememberEmpty(`${api.baseUrl}|menu|${placeId}`);
      return menu;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return null;
    });
}

/** 저장 안 된 지도 핀(이름표)의 메뉴. 이름·주소가 같은 곳이면 같은 캐시 줄을 쓴다. */
export function symbolMenuKey(tap: MapSymbolTap, name: string, address: string): string {
  return `symbol:${tap.caption}|${tap.latitude.toFixed(4)}|${tap.longitude.toFixed(4)}|${name}|${address}`;
}

/** 이름표의 이름이 카드의 이름과 같은지(공백·대소문자만 무시). */
export function samePlaceName(left: string | null | undefined, right: string | null | undefined): boolean {
  const compact = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, '').toLowerCase();
  const a = compact(left);
  return Boolean(a) && a === compact(right);
}

export function cachedSymbolMenu(keyValue: string): VenueMenu | null {
  return readVenueInfo<VenueMenu>('menu', keyValue);
}

export function fetchSymbolVenueMenu(
  api: ApiClient, place: Pick<Place, 'name' | 'address' | 'category'>, tap: MapSymbolTap,
): Promise<VenueMenu | null> {
  // 주소가 비어 있어도(네이버가 주소를 안 준 이름표) 이름·좌표로 서버가 찾아 준다.
  if (!place.name || !menuEligible(place)) return Promise.resolve(null);
  const cacheKey = symbolMenuKey(tap, place.name, place.address ?? '');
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
      // 이름이 같은 이름표면 받아들인다. 주소는 카카오·공공자료·네이버가 표기를 달리 적을 수
      // 있어(예: `마실` ↔ 네이버 `마실`의 도로명주소) 주소까지 같기를 요구하면 사진·메뉴가
      // 조용히 빠진다(2026-12-13 이름표 네이버 폴백).
      const menu = result.place && samePlaceName(result.place.name, place.name)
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

// --------------------------------------------------------------------------- //
// 영업시간
// --------------------------------------------------------------------------- //

const hoursInflight = new Map<string, Promise<OpeningHours | null>>();

export function cachedOpeningHours(placeId: string | null | undefined): OpeningHours | undefined {
  return readVenueInfo<OpeningHours>('hours', placeId) ?? undefined;
}

export function fetchOpeningHours(
  api: Pick<ApiClient, 'baseUrl' | 'getOpeningHours' | 'getVenueBundle'>, placeId: string,
): Promise<OpeningHours | null> {
  const cached = cachedOpeningHours(placeId);
  if (cached !== undefined) return Promise.resolve(cached);
  const requestKey = `${api.baseUrl}|hours|${placeId}`;
  const pending = hoursInflight.get(requestKey);
  if (pending) return pending;
  if (recentlyEmpty(requestKey)) return Promise.resolve(null);
  const request = fetchVenueBundle(api, placeId)
    .then((bundle) => bundle.hours)
    .catch((error: unknown) => {
      if (isMissingRoute(error)) return fetchOpeningHoursLegacy(api, placeId);
      if (isRateLimited(error)) throw error;
      return null;
    })
    .finally(() => hoursInflight.delete(requestKey));
  hoursInflight.set(requestKey, request);
  return request;
}

function fetchOpeningHoursLegacy(
  api: Pick<ApiClient, 'baseUrl' | 'getOpeningHours'>, placeId: string,
): Promise<OpeningHours | null> {
  return api.getOpeningHours(placeId)
    .then((response) => {
      const hours = response.opening_hours ?? null;
      if (hours) writeVenueInfo('hours', placeId, hours);
      else rememberEmpty(`${api.baseUrl}|hours|${placeId}`);
      return hours;
    })
    .catch((error: unknown) => {
      if (isRateLimited(error)) throw error;
      return null;
    });
}
