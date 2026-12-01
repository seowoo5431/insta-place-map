/**
 * 동선(코스) 화면의 순수 계산·문구 유틸. 화면 코드에서 떼어 두어 node 테스트로 고정한다.
 *
 * 방문 순서 자체는 서버(`POST /api/route`, 최근접 이웃 + 2-opt)가 정한다. 여기서는
 * 고른 장소 검증, 요청 본문 만들기, 결과를 한 줄로 읽어 주기만 한다.
 */

import type { RouteMode, RoutePlan, RoutePlanInput, RouteStartPoint } from '../api/types';

/** 코스로 묶으려면 최소 2곳, 한 번에 최대 12곳까지. 서버 제한과 같다. */
export const ROUTE_MIN_STOPS = 2;
export const ROUTE_MAX_STOPS = 12;

export const ROUTE_MODES: { key: RouteMode; label: string; icon: 'walk-outline' | 'car-outline' }[] = [
  { key: 'walk', label: '도보', icon: 'walk-outline' },
  { key: 'car', label: '차', icon: 'car-outline' },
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
  minutes: number,
): string {
  const head = from === null ? `출발 → ${to}` : `${from} → ${to}`;
  return `${head} · ${formatDistance(distance)} · ${formatDuration(minutes)}`;
}

/** 현재 위치를 출발지로 쓸 때의 라벨. */
export const CURRENT_LOCATION_LABEL = '현재 위치';
