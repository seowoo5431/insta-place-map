/**
 * 동선(코스) 화면의 순수 계산·문구 유틸. 화면 코드에서 떼어 두어 node 테스트로 고정한다.
 *
 * 추천 순서는 서버가 정한다. 사용자가 순서를 편집하면 직선거리로 구간을 다시 계산한다.
 */

import type { RouteMode, RoutePlan, RoutePlanInput, RouteStartPoint } from '../api/types';
import { routeLegLinks } from './mapLinks';
import { distanceLabel, distanceMeters } from './nearSort';

export function moveRouteItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const moved = [...items];
  const item = moved[from] as T;
  moved.splice(from, 1);
  moved.splice(to, 0, item);
  return moved;
}

type RouteCoordinate = { latitude: number; longitude: number };
export type CourseTravelMode = RouteMode | 'transit';
export type DisplayRoutePlan = Omit<RoutePlan, 'mode'> & { mode: CourseTravelMode };

/** 경로를 방문 순서대로 드러낸다. 마지막 좌표는 현재 보여 줄 구간 안에서 보간한다. */
export function routeLineAtProgress(points: RouteCoordinate[], progress: number): RouteCoordinate[] {
  if (points.length < 2 || progress >= 1) return points;
  if (progress <= 0) return points.slice(0, 1);
  const position = progress * (points.length - 1);
  const index = Math.floor(position);
  const fraction = position - index;
  const visible = points.slice(0, index + 1);
  const from = points[index];
  const to = points[index + 1];
  if (!from || !to || fraction === 0) return visible;
  return [...visible, {
    latitude: from.latitude + (to.latitude - from.latitude) * fraction,
    longitude: from.longitude + (to.longitude - from.longitude) * fraction,
  }];
}

/** 추천 결과의 메타데이터를 유지하며 현재 방문 순서에 맞춘다. */
export function routeInOrder(plan: DisplayRoutePlan, stops: RoutePlan['stops'], appName?: string): DisplayRoutePlan {
  const speed = plan.mode === 'transit' ? null : plan.mode === 'walk' ? 1.25 : 5.5;
  const start = plan.start && { ...plan.start, name: plan.start.label || CURRENT_LOCATION_LABEL };
  const polyline = start ? [[start.lat, start.lng]] : [];
  const legs: RoutePlan['legs'] = [];
  let previous = start;
  let distance = 0;
  let duration = 0;
  const segmentTo = (from: { lat: number; lng: number } | null, to: { lat: number; lng: number }) => {
    const meters = from ? distanceMeters(from, to) : 0;
    const minutes = meters > 0 && speed ? Math.max(1, Math.round(meters / speed / 60)) : 0;
    distance += meters;
    duration += minutes;
    return { distance_m: Math.round(meters), distance_label: from ? distanceLabel(meters) : null, duration_min: minutes };
  };
  const ordered = stops.map((stop, index) => {
    const order = index + 1;
    const segment = segmentTo(previous, stop);
    const routeLinks = previous ? routeLegLinks(previous, stop, plan.mode, appName) : null;
    if (previous) legs.push({ from_order: index || null, to_order: order, to_place_id: stop.place_id, ...segment });
    polyline.push([stop.lat, stop.lng]);
    previous = stop;
    return {
      ...stop, order, segment_from_prev: segment, route_links: routeLinks,
      cumulative_distance_m: Math.round(distance), cumulative_duration_min: duration,
    };
  });
  const returnLeg = plan.total.return_to_start && start && previous ? segmentTo(previous, start) : null;
  if (returnLeg && start) polyline.push([start.lat, start.lng]);
  return {
    ...plan, stops: ordered, legs, polyline,
    total: {
      ...plan.total, distance_m: Math.round(distance), distance_label: distanceLabel(distance) ?? '',
      duration_min: duration, return_leg: returnLeg,
    },
  };
}

/** 코스로 묶으려면 최소 2곳, 한 번에 최대 12곳까지. 서버 제한과 같다. */
export const ROUTE_MIN_STOPS = 2;
export const ROUTE_MAX_STOPS = 12;

export const ROUTE_MODES: { key: CourseTravelMode; label: string; icon: 'walk-outline' | 'car-outline' | 'train-outline' }[] = [
  { key: 'walk', label: '도보', icon: 'walk-outline' },
  { key: 'car', label: '차', icon: 'car-outline' },
  { key: 'transit', label: '대중교통', icon: 'train-outline' },
];

/** `42` → `42분`, `75` → `1시간 15분`. 0이면 `0분`. */
export function formatDuration(minutes: number): string {
  const value = Math.max(0, Math.round(minutes));
  if (value < 60) return `${value}분`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest > 0 ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

/** `2.4km`처럼 사람이 읽는 거리. 1km 미만은 10m 단위(`350m`). */
export function formatDistance(meters: number): string {
  const value = Math.max(0, meters);
  if (value < 1_000) return `${Math.max(10, Math.round(value / 10) * 10)}m`;
  const km = value / 1_000;
  return km >= 10 ? `${Math.round(km)}km` : `${km.toFixed(1)}km`;
}

/** 방문 순서를 바꿨는지에 따라 고른 순서와 비교해 보여 줄 한 줄. */
export function routeHeadline(plan: Pick<RoutePlan, 'total' | 'mode_label'>): string {
  return `${plan.total.stop_count}곳 · ${formatDistance(plan.total.distance_m)} · ${plan.mode_label} ${formatDuration(
    plan.total.duration_min,
  )}`;
}

/** 장소 선택 개수의 안내문. 고를 수 있으면 `null`. */
export function routeSelectionNotice(count: number): string | null {
  if (count === 0) return `동선을 짜려면 장소를 ${ROUTE_MIN_STOPS}곳 이상 골라 주세요.`;
  if (count === 1) return '한 곳 더 고르면 동선을 만들 수 있어요.';
  if (count > ROUTE_MAX_STOPS) return `한 번에 ${ROUTE_MAX_STOPS}곳까지 묶을 수 있어요.`;
  return null;
}

export function canPlanRoute(count: number): boolean {
  return count >= ROUTE_MIN_STOPS && count <= ROUTE_MAX_STOPS;
}

/** 서버 요청 본문. 빈 출발지는 보내지 않는다. */
export function buildRouteInput(
  placeIds: string[],
  options: { start?: RouteStartPoint | null; mode?: RouteMode; returnToStart?: boolean } = {},
): RoutePlanInput {
  const unique = Array.from(new Set(placeIds.filter(Boolean)));
  return {
    placeIds: unique,
    start: options.start ?? null,
    mode: options.mode ?? 'walk',
    returnToStart: options.returnToStart ?? false,
  };
}

/** 지도(Polyline)에 쓰는 좌표 배열. 서버는 `[[lat, lng], …]`로 준다. */
export function polylineCoordinates(plan: Pick<RoutePlan, 'polyline'>): { latitude: number; longitude: number }[] {
  return plan.polyline.flatMap((point) => {
    if (!Array.isArray(point) || point.length < 2) return [];
    const [latitude, longitude] = point;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') return [];
    return [{ latitude, longitude }];
  });
}

/** 구간 한 줄: `1 → 2 · 1.2km · 도보 16분`. */
export function legLabel(
  from: number | null,
  to: number,
  distance: number,
  minutes: number | null,
): string {
  const head = from === null ? `출발 → ${to}` : `${from} → ${to}`;
  return `${head} · ${formatDistance(distance)}${minutes === null ? '' : ` · ${formatDuration(minutes)}`}`;
}

/** 현재 위치를 출발지로 쓸 때의 라벨. */
export const CURRENT_LOCATION_LABEL = '현재 위치';
