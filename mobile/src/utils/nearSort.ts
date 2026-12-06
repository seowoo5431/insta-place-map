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

export type PlaceSort = 'recent' | 'near' | 'rating' | 'name';

export const SORT_LABELS: Record<PlaceSort, string> = {
  recent: '최신순',
  near: '가까운 순',
  rating: '별점 높은 순',
  name: '이름순',
};

/** 정렬 메뉴(#46): 서버가 지원하는 네 가지. `near`만 위치가 필요하다. */
export const SORT_OPTIONS: { key: PlaceSort; label: string; icon: 'time-outline' | 'navigate-outline' | 'star-outline' | 'text-outline' }[] = [
  { key: 'recent', label: '최신순', icon: 'time-outline' },
  { key: 'near', label: '가까운 순', icon: 'navigate-outline' },
  { key: 'rating', label: '별점 높은 순', icon: 'star-outline' },
  { key: 'name', label: '이름순', icon: 'text-outline' },
];

/** 위치 없이도 쓸 수 있는지(가까운 순만 위치가 필요하다). */
export function sortNeedsLocation(sort: PlaceSort): boolean {
  return sort === 'near';
}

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

/** 앱에서 정렬한다(서버 정렬을 못 쓰는 경로: 게스트·폴더 안). 네 가지 정렬을 모두 지원한다. */
export function sortPlaces(places: Place[], sort: PlaceSort, origin: LatLng | null): Place[] {
  if (sort === 'near') return sortByDistance(places, origin);
  if (sort === 'name') {
    return [...places].sort((left, right) => left.name.localeCompare(right.name, 'ko'));
  }
  if (sort === 'rating') {
    return [...places].sort((left, right) => {
      if (right.rating !== left.rating) return right.rating - left.rating;
      return (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0);
    });
  }
  return [...places].sort((left, right) => (Date.parse(right.created_at) || 0) - (Date.parse(left.created_at) || 0));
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
