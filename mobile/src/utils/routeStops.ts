/**
 * 동선에 담는 임시 경유지(2026-12-21).
 *
 * '가게 추가'에서 ① 직접 검색한 미저장 장소 ② 지도를 눌러 고른 위치(빈 곳·이름표)를
 * 동선 경유지(`RoutePlace`)로 바꾼다. 저장 목록에 없는 곳이므로 저장소에는 넣지 않고,
 * 동선 화면 안에서만 쓰는 합성 장소를 만든다(목록·번호 핀·길찾기·이동 콘솔이 모두
 * 같은 `RoutePlace` 모양을 쓰므로 기존 흐름이 그대로 동작한다).
 *
 * 순수 함수만 둔다(react-native 없이 테스트).
 */

import type { MapSymbolTap, PlaceSearchItem } from '../api/types';
import { normalizeForCompare } from './duplicatePlace';
import { distanceMeters } from './nearSort';
import { searchItemToPayload } from './placeSearch';
import type { RoutePlace } from './routePlanner';

/** 지도 빈 곳을 눌렀을 때 붙이는 이름. */
export const ROUTE_MAP_TAP_NAME = '지도에서 고른 곳';
/** 임시 경유지 id 접두사 — 저장소의 진짜 장소 id 와 겹치지 않는다. */
export const ROUTE_TEMP_PREFIX = 'route-temp:';

/** 좌표를 사람이 읽는 한 줄(`36.36712, 127.42521`). */
export function formatRouteCoord(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/** 저장 목록에 없는 동선 전용(검색·지도 탭) 경유지인가. */
export function isTemporaryRouteStop(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(ROUTE_TEMP_PREFIX);
}

function validCoords(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function temporaryRoutePlace(fields: {
  id: string;
  name: string;
  category: RoutePlace['category'];
  region: string | null;
  address: string | null;
  lat: number;
  lng: number;
  coord_accuracy: RoutePlace['coord_accuracy'];
  source_url: string | null;
  source_platform: RoutePlace['source_platform'];
}): RoutePlace {
  const stamp = new Date().toISOString();
  return {
    id: fields.id,
    canonical_place_key: null,
    name: fields.name,
    region: fields.region,
    address: fields.address,
    category: fields.category,
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat: fields.lat,
    lng: fields.lng,
    coord_accuracy: fields.coord_accuracy,
    source_url: fields.source_url,
    source_text: null,
    station: null,
    source_platform: fields.source_platform,
    is_sample: false,
    created_at: stamp,
    updated_at: stamp,
    has_coords: true,
    coord_label: formatRouteCoord(fields.lat, fields.lng),
    photos: [],
  };
}

/**
 * 검색 결과 한 줄(`/api/places/search`) → 동선 경유지.
 *
 * 좌표가 없거나 범위 밖이면 동선에 담을 수 없으므로 `null`.
 * id 는 좌표(+이름)로 고정해 같은 결과를 두 번 담으면 '이미 동선에 있어요' 로 걸린다.
 */
export function routePlaceFromSearchItem(item: PlaceSearchItem): RoutePlace | null {
  const payload = searchItemToPayload(item);
  if (!payload) return null;
  const coords = validCoords(payload.lat, payload.lng);
  if (!coords) return null;
  const name = (payload.name ?? '').trim();
  if (!name) return null;
  const id = `${ROUTE_TEMP_PREFIX}search:${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`;
  return temporaryRoutePlace({
    id,
    name: name.slice(0, 60),
    category: payload.category ?? '기타',
    region: payload.region ? payload.region.slice(0, 40) : null,
    address: payload.address ? payload.address.slice(0, 120) : null,
    lat: coords.lat,
    lng: coords.lng,
    coord_accuracy: payload.coord_accuracy ?? 'exact',
    source_url: payload.source_url ?? null,
    source_platform: payload.source_platform ?? null,
  });
}

/**
 * 지도 탭(빈 곳 `onPressBackground` · 이름표 `onTapSymbol`) → 동선 경유지.
 *
 * 이름표면 그 이름을 쓰고, 빈 곳이면 `지도에서 고른 곳`으로 부른다. 좌표 문자열을
 * `region` 에 넣어 목록에서 위치를 바로 알아볼 수 있게 한다.
 */
export function routePlaceFromMapTap(
  tap: { latitude: number; longitude: number; caption?: string | null } | MapSymbolTap,
): RoutePlace | null {
  const coords = validCoords(tap.latitude, tap.longitude);
  if (!coords) return null;
  const caption = (('caption' in tap ? tap.caption : '') ?? '').trim().slice(0, 60);
  const named = caption.length > 0;
  const label = named ? caption : ROUTE_MAP_TAP_NAME;
  // 이름표는 같은 자리라도 이름이 다르면 다른 곳일 수 있어 이름을 id 에 함께 둔다.
  const id = named
    ? `${ROUTE_TEMP_PREFIX}tap:${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}:${normalizeForCompare(caption)}`
    : `${ROUTE_TEMP_PREFIX}tap:${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}`;
  const coordText = formatRouteCoord(coords.lat, coords.lng);
  return temporaryRoutePlace({
    id,
    name: label,
    category: '기타',
    region: coordText,
    address: coordText,
    lat: coords.lat,
    lng: coords.lng,
    coord_accuracy: named ? 'exact' : 'manual',
    source_url: null,
    source_platform: null,
  });
}

/** 검색어가 장소의 이름·카테고리·동네·주소 중 하나에 들어 있나(공백으로 나눈 말이 모두 들어가야 함). */
export function routePlaceMatchesQuery(
  place: Pick<RoutePlace, 'name' | 'category' | 'region' | 'address' | 'sub_category'>,
  query: string,
): boolean {
  const needle = (query ?? '').normalize('NFC').trim().toLowerCase();
  if (!needle) return true;
  const tokens = needle.split(/\s+/).filter(Boolean);
  const haystack = [place.name, place.category, place.region, place.address, place.sub_category ?? '']
    .filter(Boolean)
    .join(' ')
    .normalize('NFC')
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** 내 저장 장소 중 검색어에 맞는 곳만. */
export function filterSavedByQuery<T extends Pick<RoutePlace, 'name' | 'category' | 'region' | 'address' | 'sub_category'>>(
  places: readonly T[],
  query: string,
): T[] {
  return places.filter((place) => routePlaceMatchesQuery(place, query));
}

/** 같은 가게인가 — 이름이 같고 좌표가 150m 안이거나 주소가 같으면 같은 곳으로 본다. */
export function sameRoutePlace(
  a: Pick<RoutePlace, 'name' | 'lat' | 'lng' | 'address'>,
  b: Pick<RoutePlace, 'name' | 'lat' | 'lng' | 'address'>,
): boolean {
  const sameName = normalizeForCompare(a.name).length > 0 && normalizeForCompare(a.name) === normalizeForCompare(b.name);
  if (!sameName) return false;
  const addressA = normalizeForCompare(a.address);
  const addressB = normalizeForCompare(b.address);
  if (addressA.length > 0 && addressA === addressB) return true;
  return distanceMeters({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }) < 150;
}

/**
 * 검색 결과에서 이미 내 저장 목록에 있는 곳은 뺀다(저장 목록 쪽에 이미 한 줄로 보인다).
 * 같은 검색 결과가 두 번 오면 한 번만 남긴다.
 */
export function excludeSavedSearchResults(
  results: readonly RoutePlace[],
  saved: readonly RoutePlace[],
): RoutePlace[] {
  const seen = new Set<string>();
  const out: RoutePlace[] = [];
  for (const result of results) {
    if (seen.has(result.id)) continue;
    if (saved.some((place) => sameRoutePlace(result, place))) continue;
    seen.add(result.id);
    out.push(result);
  }
  return out;
}

/** 지도 탭 지점 가까이(기본 30m 안)에 이미 동선 경유지가 있으면 그 경유지. 없으면 null. */
export function nearbyRouteStop<T extends { lat: number; lng: number }>(
  stops: readonly T[],
  point: { lat: number; lng: number },
  meters = 30,
): T | null {
  let nearest: T | null = null;
  let best = Number.POSITIVE_INFINITY;
  for (const stop of stops) {
    const distance = distanceMeters({ lat: stop.lat, lng: stop.lng }, point);
    if (distance <= meters && distance < best) {
      best = distance;
      nearest = stop;
    }
  }
  return nearest;
}

/** 거리 한 조각(`+320m` · `+1.2km`) — 가게 추가 목록의 마지막 장소에서 후보까지. */
export function routeAddDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `+${Math.round(meters)}m`;
  return `+${(meters / 1000).toFixed(1)}km`;
}
