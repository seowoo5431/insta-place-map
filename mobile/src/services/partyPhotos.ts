/**
 * 파티 방 목록의 가게 사진 받기(2026-12-14).
 *
 * 서우 님: "남이 담은 가게도 빈 아이콘이 아니라 실제 맛집 사진으로." 두 길로 채운다.
 *
 * 1. **내 장소(id 있음)** — 이미 받아 둔 `/api/places/venue-bundles` 한 요청으로 사진을 채운다
 *    (`prewarmVenueBundles`). 화면은 한 번에 한 요청만 보내고, 서버가 백그라운드에서 6곳까지
 *    채우면 1.8초 뒤 캐시를 한 번 다시 읽는다(추가 요청 없음).
 * 2. **남의 장소(id 숨김)** — 서버가 다른 사람의 장소 id 를 주지 않으므로 이름+좌표로
 *    `map-symbol`(include_photo)을 물어 네이버 플레이스 사진 경로를 받는다. 이름이 다르면
 *    다른 가게 사진이므로 버린다(`samePlaceName`).
 *
 * 실패·한도·사진 없음은 모두 `null` 로 조용히 끝난다 — 목록은 카테고리 아이콘으로 남는다.
 * 같은 가게를 다시 묻지 않게 실행 중 메모리에 담고(사진 없음은 10분), 동시에 두 곳까지만 물어
 * 서버 한도(`place_search` 분당 20회)를 아낀다.
 */

import { ApiError, type ApiClient } from '../api/client';
import { cachedVenuePhotos, fetchVenuePhotos, samePlaceName, type VenuePhotoSet } from './venueInfo';
import { venuePhotoUri } from '../utils/venuePhotoGallery';
import type { PartyPhotoTarget } from '../utils/partyPhoto';

/** 목록 썸네일 폭(px). 48pt 자리에 레티나 3배까지 감당한다. */
export const PARTY_PHOTO_WIDTH = 160;

/** 한 번에 서버에 묻는 곳 수(이름+좌표 조회). */
const CONCURRENCY = 2;

/** "이 가게는 사진이 없다"를 기억하는 시간(서버 이름표 메모와 같은 10분). */
const EMPTY_TTL_MS = 10 * 60 * 1000;

const resolved = new Map<string, string>();
const emptyUntil = new Map<string, number>();
const inflight = new Map<string, Promise<string | null>>();

let active = 0;
const waiting: (() => void)[] = [];

function firstVenueUri(baseUrl: string, photos: VenuePhotoSet | null): string | null {
  if (!photos) return null;
  const raw = [...(photos.thumbs ?? []), ...photos.urls].find((url) => Boolean(url && url.trim()));
  return raw ? venuePhotoUri(raw, baseUrl, PARTY_PHOTO_WIDTH) : null;
}

/** 이미 아는 사진. `undefined` 면 아직 모른다(요청해 볼 만하다). */
export function cachedPartyPhoto(key: string): string | null | undefined {
  const hit = resolved.get(key);
  if (hit) return hit;
  const until = emptyUntil.get(key);
  if (until === undefined) return undefined;
  if (Date.now() < until) return null;
  emptyUntil.delete(key);
  return undefined;
}

/** 이미 받아 둔 매장 사진(캐시)만으로 만든 썸네일 주소. 없으면 `null`. */
export function cachedPlacePhoto(baseUrl: string, placeId: string): string | null {
  return firstVenueUri(baseUrl, cachedVenuePhotos(placeId));
}

/** 결과를 담는다(테스트·다른 화면에서도 쓸 수 있게 열어 둔다). */
export function rememberPartyPhoto(key: string, uri: string | null): void {
  if (uri) {
    resolved.set(key, uri);
    emptyUntil.delete(key);
    return;
  }
  emptyUntil.set(key, Date.now() + EMPTY_TTL_MS);
}

/** 테스트용: 이 실행에서 담은 값을 모두 비운다. */
export function resetPartyPhotoCache(): void {
  resolved.clear();
  emptyUntil.clear();
  inflight.clear();
  waiting.length = 0;
  active = 0;
}

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    const next = waiting.shift();
    if (next) next();
  }
}

async function lookup(api: ApiClient, target: PartyPhotoTarget): Promise<string | null> {
  if (target.kind === 'place') {
    const cached = cachedVenuePhotos(target.placeId);
    const immediate = firstVenueUri(api.baseUrl, cached);
    if (immediate) return immediate;
    try {
      return firstVenueUri(api.baseUrl, await fetchVenuePhotos(api, target.placeId));
    } catch {
      return null;
    }
  }
  const result = await api.getMapSymbol(
    { caption: target.name, latitude: target.lat, longitude: target.lng },
    { includePhoto: true },
  );
  // 이름이 다르면 같은 자리의 다른 가게다 — 남의 사진을 붙이지 않는다.
  if (!result.place || !samePlaceName(result.place.name, target.name)) return null;
  const direct = venuePhotoUri(result.photo_path, api.baseUrl, PARTY_PHOTO_WIDTH);
  if (direct) return direct;
  // 내가 이미 담아 둔 가게면(남이 올렸어도) 내 장소의 매장 사진을 그대로 쓴다.
  // (지도 이름표 응답은 '저장된 곳'에는 사진 경로를 싣지 않는다.)
  if (result.saved?.id) {
    try {
      return firstVenueUri(api.baseUrl, await fetchVenuePhotos(api, result.saved.id));
    } catch {
      return null;
    }
  }
  return null;
}

/** 사진 하나를 찾는다(같은 열쇠의 요청은 하나로 합친다). 찾지 못하면 `null`. */
export function resolvePartyPhoto(api: ApiClient, target: PartyPhotoTarget): Promise<string | null> {
  const known = cachedPartyPhoto(target.key);
  if (known !== undefined) return Promise.resolve(known);
  const pending = inflight.get(target.key);
  if (pending) return pending;
  const request = withSlot(() => lookup(api, target))
    .then((uri) => {
      rememberPartyPhoto(target.key, uri);
      return uri;
    })
    .catch((error: unknown) => {
      // 한도(429)는 "사진 없음"이 아니다 — 잠시 뒤 다시 물어볼 수 있게 기억하지 않는다.
      if (!(error instanceof ApiError && error.isRateLimited)) rememberPartyPhoto(target.key, null);
      return null;
    })
    .finally(() => inflight.delete(target.key));
  inflight.set(target.key, request);
  return request;
}
