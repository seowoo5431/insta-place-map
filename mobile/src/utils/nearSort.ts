/**
 * 내 위치에서 가까운 순 정렬(피드맵).
 *
 * 서버(`GET /api/places?sort=near`)가 거리와 라벨을 주지만, 위치를 못 받았을 때는
 * 앱이 지도 중심·마지막으로 받은 좌표로 같은 규칙(직선 거리)을 계산해 정렬한다.
 * 두 경로가 같은 숫자를 내도록 `distanceLabel`은 서버(`app/services/geo.py`)와 같은 규칙이다.
 */

import type { Place } from '../api/types';

export interface LatLng {
  lat: number;
  lng: number;
}

export type PlaceSort = 'recent' | 'near';

export const SORT_LABELS: Record<PlaceSort, string> = {
  recent: '최신순',
  near: '가까운 순',
};

const EARTH_RADIUS_M = 6_371_000;

/** 두 좌표의 대권 거리(미터, Haversine). */
export function distanceMeters(from: LatLng, to: LatLng): number {
  const phi1 = (from.lat * Math.PI) / 180;
  const phi2 = (to.lat * Math.PI) / 180;
  const dPhi = phi2 - phi1;
  const dLambda = ((to.lng - from.lng) * Math.PI) / 180;
  const a =
    Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** 사람이 읽는 거리: 1km 미만은 10m 단위, 그 이상은 소수 한 자리 km(서버와 같은 규칙). */
export function distanceLabel(meters: number | null | undefined): string | null {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return null;
  let value = Math.max(0, meters);
  if (value < 1_000) {
    const rounded = Math.max(10, Math.round(value / 10) * 10);
    if (rounded < 1_000) return `${rounded}m`;
    value = rounded;
  }
  const km = value / 1_000;
  return km >= 10 ? `${Math.round(km)}km` : `${km.toFixed(1)}km`;
}

export interface SortedPlace extends Place {
  distance_m: number | null;
  distance_label: string | null;
}

/**
 * 좌표가 있는 장소를 가까운 순으로, 좌표 없는 장소는 맨 뒤로.
 * 이미 서버가 거리를 줬으면 그 값을 쓴다(두 번 계산하지 않는다).
 */
export function sortByDistance(places: Place[], origin: LatLng | null): SortedPlace[] {
  const withDistance = places.map((place) => {
    const measured =
      origin && place.lat !== null && place.lng !== null
        ? Math.round(distanceMeters(origin, { lat: place.lat, lng: place.lng }))
        : null;
    const meters = place.distance_m ?? measured;
    return {
      ...place,
      distance_m: meters,
      distance_label: place.distance_label ?? distanceLabel(meters),
    } as SortedPlace;
  });
  return withDistance.sort((left, right) => {
    const a = left.distance_m;
    const b = right.distance_m;
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  });
}

/** 거리 배지에 쓸 문구. 없으면 null(배지를 숨긴다). */
export function distanceBadge(place: Pick<Place, 'distance_label' | 'distance_m'>): string | null {
  if (place.distance_label) return place.distance_label;
  return distanceLabel(place.distance_m);
}

/** 지도 중심 좌표: 좌표가 있는 장소들의 가운데(위치를 못 받았을 때의 폴백). */
export function mapCenter(places: Place[]): LatLng | null {
  const points = places.filter(
    (place): place is Place & { lat: number; lng: number } =>
      place.lat !== null && place.lng !== null,
  );
  if (points.length === 0) return null;
  const lat = points.reduce((sum, place) => sum + place.lat, 0) / points.length;
  const lng = points.reduce((sum, place) => sum + place.lng, 0) / points.length;
  return { lat, lng };
}
