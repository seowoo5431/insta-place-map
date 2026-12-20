/**
 * 맛집 동선 짜기(2026-12-15).
 *
 * 서버를 부르지 않고 **기기 안 좌표만으로** 방문 순서를 정한다. 장소 6곳이면
 * 최근접 이웃(Nearest Neighbor) + 2-opt 개선을 다 돌려도 0.001초 안에 끝난다(6! = 720가지도
 * 전부 훑을 수 있지만, 목록이 커져도 같은 속도를 유지하도록 O(n²) 두 단계로 둔다).
 *
 * 규칙
 * - 거리는 직선(Haversine)이다. 실제 길 안내는 각 구간의 `길찾기`(카카오·네이버·티맵)가 맡는다.
 * - 출발점은 옮기지 않는다(2-opt 는 첫 칸을 고정한다). 출발점을 바꾸면 `planRoute({ startIndex })`.
 * - 같은 거리는 원래 목록 순서로 깬다 — 같은 입력이면 언제나 같은 동선이 나온다(테스트 가능).
 */

import { distanceLabel, distanceMeters, type LatLng } from './nearSort';
import type { Place } from '../api/types';

/** 좌표가 확실한 저장 장소(동선에 넣을 수 있는 모양). */
export type RoutePlace = Place & { lat: number; lng: number };

/** 저장 장소 목록에서 동선에 넣을 수 있는 곳만(좌표 있는 곳·중복 없이) 꺼낸다. */
export function toRoutePlaces(places: readonly Place[]): RoutePlace[] {
  const withCoords = places.filter(
    (place): place is RoutePlace => typeof place.lat === 'number' && typeof place.lng === 'number',
  );
  return usableStops(withCoords);
}

/** 동선에 담을 수 있는 최소·최대 장소 수. */
export const ROUTE_MIN_STOPS = 2;
export const ROUTE_MAX_STOPS = 6;

export type RouteTravelMode = 'walk' | 'transit' | 'car';

export const ROUTE_MODE_LABELS: Record<RouteTravelMode, string> = { walk: '도보', transit: '대중교통', car: '차' };

/** 이 수 이하(7곳)면 모든 순서를 재 보고 최적을 고른다. 그 위는 최근접 이웃 + 2-opt. */
export const EXACT_SEARCH_LIMIT = 7;

/** 도보 4.2km/h, 도심 차량 20km/h. 실제 길이 아니라 "대략"을 보여 주는 값이다. */
export const WALK_METERS_PER_MINUTE = 70;
export const CAR_METERS_PER_MINUTE = 330;
/** 대중교통은 대기·환승을 넣어 시속 15km 수준으로 잡는다(실제 경로를 못 불러왔을 때의 어림값). */
export const TRANSIT_METERS_PER_MINUTE = 250;
/** 차는 세워 두고 걷는 시간이 늘 있으므로 구간마다 최소 2분을 준다. */
export const CAR_MIN_MINUTES = 2;
/** 대중교통도 정류장까지 걷고 기다리는 시간이 있어 구간마다 최소 3분을 준다. */
export const TRANSIT_MIN_MINUTES = 3;

export interface RouteStopLike extends LatLng {
  id: string;
  name: string;
}

export interface RouteLeg {
  fromId: string;
  toId: string;
  /** 직선 거리(m). */
  meters: number;
  walkMinutes: number;
  carMinutes: number;
}

export interface RoutePlan<T extends RouteStopLike> {
  /** 방문 순서대로 정렬된 장소. */
  stops: T[];
  /** stops[i] → stops[i+1] 구간(길이 = stops.length - 1). */
  legs: RouteLeg[];
  totalMeters: number;
}

/** 좌표가 실제로 쓸 수 있는 장소만 남긴다(위경도 범위 밖·NaN 제외). */
export function usableStops<T extends RouteStopLike>(places: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const place of places) {
    if (!place || typeof place.id !== 'string' || seen.has(place.id)) continue;
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
    if (place.lat < -90 || place.lat > 90 || place.lng < -180 || place.lng > 180) continue;
    seen.add(place.id);
    out.push(place);
  }
  return out;
}

/** 구간 하나의 거리·예상 시간. */
export function legBetween<T extends RouteStopLike>(from: T, to: T): RouteLeg {
  const meters = Math.round(distanceMeters(from, to));
  return {
    fromId: from.id,
    toId: to.id,
    meters,
    walkMinutes: estimateMinutes(meters, 'walk'),
    carMinutes: estimateMinutes(meters, 'car'),
  };
}

/** 직선 거리(m) → 예상 이동 시간(분). 0m 는 0분, 그 밖에는 최소 1분(차는 2분, 대중교통은 3분). */
export function estimateMinutes(meters: number, mode: RouteTravelMode): number {
  if (!Number.isFinite(meters) || meters <= 0) return 0;
  if (mode === 'car') return Math.max(CAR_MIN_MINUTES, Math.round(meters / CAR_METERS_PER_MINUTE));
  if (mode === 'transit') return Math.max(TRANSIT_MIN_MINUTES, Math.round(meters / TRANSIT_METERS_PER_MINUTE));
  return Math.max(1, Math.round(meters / WALK_METERS_PER_MINUTE));
}

/** 주어진 순서 그대로의 구간 거리·합계(순서는 바꾸지 않는다). */
export function routeMetrics<T extends RouteStopLike>(stops: readonly T[]): { legs: RouteLeg[]; totalMeters: number } {
  const legs: RouteLeg[] = [];
  for (let index = 0; index < stops.length - 1; index += 1) {
    const from = stops[index];
    const to = stops[index + 1];
    if (!from || !to) continue;
    legs.push(legBetween(from, to));
  }
  return { legs, totalMeters: legs.reduce((sum, leg) => sum + leg.meters, 0) };
}

/** 시작점에서 가장 가까운 곳부터 차례로 잇는다(최근접 이웃). 동점은 목록 순서. */
function nearestNeighbor<T extends RouteStopLike>(places: readonly T[], startIndex: number): T[] {
  const remaining = places.map((place, index) => ({ place, index }));
  const start = remaining.splice(startIndex, 1)[0];
  if (!start) return [...places];
  const order: T[] = [start.place];
  let current = start.place;
  while (remaining.length) {
    let bestAt = 0;
    let bestMeters = Number.POSITIVE_INFINITY;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (!candidate) continue;
      const meters = distanceMeters(current, candidate.place);
      // 동점이면 먼저 나온(원래 목록에서 앞선) 곳을 고른다.
      if (meters < bestMeters - 0.001) {
        bestMeters = meters;
        bestAt = index;
      }
    }
    const [next] = remaining.splice(bestAt, 1);
    if (!next) break;
    order.push(next.place);
    current = next.place;
  }
  return order;
}

/**
 * 2-opt: 두 구간을 가위로 잘라 교차를 펴 본다. 좋아지면 받아들이고, 더 없으면 끝.
 * 첫 칸(출발점)은 그대로 둔다.
 */
function twoOpt<T extends RouteStopLike>(stops: readonly T[], maxPasses = 8): T[] {
  const order = [...stops];
  if (order.length < 4) return order;
  const dist = (a: T | undefined, b: T | undefined) => (a && b ? distanceMeters(a, b) : 0);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;
    for (let i = 1; i < order.length - 1; i += 1) {
      for (let k = i + 1; k < order.length; k += 1) {
        const before = dist(order[i - 1], order[i]) + dist(order[k], order[k + 1]);
        const after = dist(order[i - 1], order[k]) + dist(order[i], order[k + 1]);
        // 1m 넘게 줄어들 때만 바꾼다(부동소수 오차로 같은 길이를 계속 뒤집지 않게).
        if (after < before - 1) {
          const reversed = order.slice(i, k + 1).reverse();
          order.splice(i, k - i + 1, ...reversed);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

/**
 * 7곳 이하면 **모든 순서를 재 보고** 진짜 가장 짧은 순서를 고른다(출발점 고정).
 * 7곳 = 720가지뿐이라 기기에서도 1ms 안이다 — 6곳짜리 동선이 "거의 최적"이 아니라
 * "최적"이 되게 한다. 누적 거리가 지금 최선보다 길어지면 그 가지는 더 보지 않는다.
 */
function exactOrder<T extends RouteStopLike>(stops: readonly T[]): T[] {
  if (stops.length < 3) return [...stops];
  const first = stops[0] as T;
  const rest = stops.slice(1);
  let best: T[] = [...stops];
  let bestMeters = routeMetrics(best).totalMeters;
  const walk = (left: T[], acc: T[], accMeters: number) => {
    if (accMeters >= bestMeters) return;
    if (!left.length) {
      bestMeters = accMeters;
      best = [first, ...acc];
      return;
    }
    const previous = acc.length ? (acc[acc.length - 1] as T) : first;
    for (let index = 0; index < left.length; index += 1) {
      const next = left[index] as T;
      walk(
        [...left.slice(0, index), ...left.slice(index + 1)],
        [...acc, next],
        accMeters + distanceMeters(previous, next),
      );
    }
  };
  walk(rest, [], 0);
  return best;
}

export interface PlanRouteOptions {
  /** 출발점으로 쓸 장소의 id. 없으면 목록의 첫 장소. */
  startId?: string | null;
  /** false 면 주어진 순서를 그대로 쓴다(사용자가 손으로 정한 순서). 기본은 최적화. */
  optimize?: boolean;
  /** 두 곳 사이를 다시 출발점으로 돌아오는 왕복 동선인가. */
  roundTrip?: boolean;
}

/**
 * 동선 계획. 좌표 없는 장소는 빼고, 출발점에서 최근접 이웃 + 2-opt 로 순서를 정한다.
 * 장소가 1곳 이하면 그대로 돌려준다(화면이 알아서 안내한다).
 */
export function planRoute<T extends RouteStopLike>(places: readonly T[], options: PlanRouteOptions = {}): RoutePlan<T> {
  const usable = usableStops(places);
  if (usable.length <= 1) return { stops: usable, legs: [], totalMeters: 0 };

  const startAt = options.startId ? usable.findIndex((place) => place.id === options.startId) : 0;
  const startIndex = startAt >= 0 ? startAt : 0;
  let order = nearestNeighbor(usable, startIndex);
  if (options.optimize !== false) {
    order = order.length <= EXACT_SEARCH_LIMIT ? exactOrder(order) : twoOpt(order);
  }
  if (options.roundTrip && order.length > 2) {
    // 왕복은 마지막 구간(마지막 → 출발점)까지 더한다.
    const back = legBetween(order[order.length - 1] as T, order[0] as T);
    const forward = routeMetrics(order);
    return { stops: order, legs: [...forward.legs, back], totalMeters: forward.totalMeters + back.meters };
  }
  const { legs, totalMeters } = routeMetrics(order);
  return { stops: order, legs, totalMeters };
}

/**
 * 폴더·지도 목록처럼 후보가 많을 때 **동선 한 줄기로 묶기 좋은 곳**을 고른다.
 * 목록 전체의 한가운데에서 가장 가까운 곳을 씨앗으로 삼고, 거기서 가까운 순으로 `max` 곳.
 * (지도 밖으로 흩어진 장소까지 동선에 넣으면 이동만 길어져 한눈에 안 들어온다.)
 */
export function pickRouteSeed<T extends RouteStopLike>(places: readonly T[], max = ROUTE_MAX_STOPS): T[] {
  const usable = usableStops(places);
  const limit = Math.max(ROUTE_MIN_STOPS, Math.min(ROUTE_MAX_STOPS, Math.floor(max)));
  if (usable.length <= limit) return planRoute(usable).stops;

  const center: LatLng = {
    lat: usable.reduce((sum, place) => sum + place.lat, 0) / usable.length,
    lng: usable.reduce((sum, place) => sum + place.lng, 0) / usable.length,
  };
  let seed = usable[0] as T;
  let seedMeters = Number.POSITIVE_INFINITY;
  for (const place of usable) {
    const meters = distanceMeters(center, place);
    if (meters < seedMeters - 0.001) {
      seedMeters = meters;
      seed = place;
    }
  }
  const near = usable
    .filter((place) => place.id !== seed.id)
    .map((place) => ({ place, meters: distanceMeters(seed, place) }))
    .sort((a, b) => (Math.abs(a.meters - b.meters) < 0.001 ? 0 : a.meters - b.meters))
    .slice(0, limit - 1)
    .map((item) => item.place);
  return planRoute([seed, ...near], { startId: seed.id }).stops;
}

/** 이 장소를 어디에 끼워 넣으면 추가 이동이 가장 짧은가(0~stops.length). */
export function bestInsertIndex<T extends RouteStopLike>(stops: readonly T[], place: T): number {
  if (stops.length === 0) return 0;
  if (stops.length === 1) return 1;
  let bestIndex = 0;
  let bestAdded = Number.POSITIVE_INFINITY;
  for (let index = 0; index <= stops.length; index += 1) {
    const before = stops[index - 1];
    const after = stops[index];
    const added =
      before && after
        ? distanceMeters(before, place) + distanceMeters(place, after) - distanceMeters(before, after)
        : before
          ? distanceMeters(before, place)
          : after
            ? distanceMeters(place, after)
            : 0;
    if (added < bestAdded - 0.001) {
      bestAdded = added;
      bestIndex = index;
    }
  }
  return bestIndex;
}

/** 지도에 그을 선 좌표(순서대로). 2곳 미만이면 빈 배열(선을 그리지 않는다). */
export function routePolyline<T extends RouteStopLike>(stops: readonly T[]): { latitude: number; longitude: number }[] {
  if (stops.length < 2) return [];
  return stops.map((place) => ({ latitude: place.lat, longitude: place.lng }));
}

/** `850m` · `1.2km` — 목록·카드에 쓰는 거리 한 조각. */
export function routeDistanceLabel(meters: number): string {
  return distanceLabel(meters) ?? '0m';
}

/** 구간 한 줄: `850m · 차 3분`. */
export function routeLegLabel(meters: number, mode: RouteTravelMode): string {
  return `${routeDistanceLabel(meters)} · ${ROUTE_MODE_LABELS[mode]} ${estimateMinutes(meters, mode)}분`;
}

/** 합계 한 줄: `총 2.4km · 도보 34분`. */
export function routeTotalLabel(totalMeters: number, mode: RouteTravelMode): string {
  return `총 ${routeDistanceLabel(totalMeters)} · ${ROUTE_MODE_LABELS[mode]} ${estimateMinutes(totalMeters, mode)}분`;
}

/** 동선이 그려지려면 최소 몇 곳이 필요한지 안내하는 문장(모자랄 때만). */
export function routeShortfallNotice(count: number): string | null {
  return count < ROUTE_MIN_STOPS ? `동선을 그리려면 두 곳 이상이 필요해요.` : null;
}
