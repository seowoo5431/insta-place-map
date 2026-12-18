/**
 * 검색 기준 좌표: 지금 검색 요청에 실을 한 점.
 *
 * 규칙(7차 점검 ③의 앞 단계, 서우 님 요청 2026-12-07):
 * - **'가까운 순'에서만** 현재 위치(GPS)를 쓴다.
 * - 다른 정렬에서는 예전에 받아 둔 GPS 좌표를 다시 싣지 않고 **지금 보고 있는 지도 중심**을 쓴다.
 * - 지도 중심 좌표를 아직 모르면 위치 없이 검색한다(엉뚱한 옛 좌표보다 없는 편이 낫다).
 *
 * 정렬을 '가까운 순' → '최신순'으로 바꿨을 때 검색·목록 요청에 A(옛 GPS)가 남아
 * 지도 중심 B를 덮어쓰던 문제를 막는다.
 */

import type { LatLng, PlaceSort } from './nearSort';

export interface MapCameraPoint {
  latitude: number;
  longitude: number;
}

export interface SearchOriginInput {
  sort: PlaceSort;
  /** '가까운 순'을 켜서 받아 둔 현재 위치. */
  location: LatLng | null;
  /** 지금 지도 카메라 중심. */
  camera: MapCameraPoint | null | undefined;
}

/** 유한한 숫자 쌍만 좌표로 인정한다(카메라가 아직 0,0 이거나 NaN 인 경우를 버린다). */
function validPoint(lat: unknown, lng: unknown): LatLng | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export function searchOriginFor({ sort, location, camera }: SearchOriginInput): LatLng | null {
  if (sort === 'near' && location) return validPoint(location.lat, location.lng);
  if (!camera) return null;
  return validPoint(camera.latitude, camera.longitude);
}

/**
 * 목록(`GET /api/places`) 요청에 실을 기준 좌표.
 * 서버는 `sort=near`에서만 좌표를 받으므로, 다른 정렬에서는 아예 보내지 않는다.
 */
export function listOriginFor(sort: PlaceSort, location: LatLng | null): LatLng | null {
  if (sort !== 'near' || !location) return null;
  return validPoint(location.lat, location.lng);
}


/** 좌표를 아직 못 받았으면 가까운 순 서버 요청을 보내지 않는다. */
export function listRequestSort(sort: PlaceSort | undefined, origin: LatLng | null): PlaceSort {
  return sort === 'near' && !listOriginFor(sort, origin) ? 'recent' : sort ?? 'recent';
}
