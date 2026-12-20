/**
 * 동선 실제 길찾기 결과 해석(2026-12-21).
 *
 * 서버 `POST /api/routes/directions`가 돌려준 구간(카카오 도보·대중교통·차)을 화면이 쓰는 모양으로
 * 맞춘다. 아직 불러오는 중이거나 실패했거나 일부 구간만 왔을 때는 **기존 직선 거리 추정치**로
 * 안전하게 채우고, 어느 구간이 실제 경로인지(`source: 'api' | 'estimate'`)를 남긴다.
 *
 * 서버 `path`는 `[[위도, 경도], …]`. 지도(PolylineOverlay)에 넘길 때만 `{latitude, longitude}`로
 * 바꾼다. 값이 이상한 좌표는 버려서 지도가 깨지지 않게 한다.
 */

import type { RouteDirectionsLeg, RouteDirectionsResponse, RouteDirectionsStep } from '../api/types';
import {
  ROUTE_MODE_LABELS,
  estimateMinutes,
  routeDistanceLabel,
  routeLegLabel,
  routeTotalLabel,
  type RouteLeg,
  type RouteTravelMode,
} from './routePlanner';

export interface RouteDirectionPoint {
  latitude: number;
  longitude: number;
}

export interface ResolvedDirectionLeg {
  /** 구간 번호(0 = stops[0] → stops[1]). */
  index: number;
  meters: number;
  /** 실제 길찾기 소요 시간(초). 직선 추정이면 null. */
  seconds: number | null;
  minutes: number;
  source: 'api' | 'estimate';
  /** 대중교통(타입·환승·요금)·자동차(택시·통행료) 요약. 도보·추정은 null. */
  summary: string | null;
  steps: RouteDirectionsStep[];
  /** 지도에 그릴 실제 경로. 비어 있으면 지도가 그 구간만 직선으로 잇는다. */
  path: RouteDirectionPoint[];
}

export type RouteDirectionsStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'limited' | 'error';

/** 초 → 사람이 읽는 분(0초는 0분, 그 밖에는 최소 1분). */
export function directionMinutes(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(1, Math.round(seconds / 60));
}

function validCoord(lat: unknown, lng: unknown): { latitude: number; longitude: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { latitude: lat, longitude: lng };
}

/** 서버 `[[lat, lng], …]` → 지도 좌표 목록. 2점 미만이면 빈 배열(직선 폴백). */
export function parseDirectionPath(raw: unknown): RouteDirectionPoint[] {
  if (!Array.isArray(raw)) return [];
  const points: RouteDirectionPoint[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const point = validCoord(item[0], item[1]);
    if (!point) continue;
    points.push(point);
  }
  return points.length >= 2 ? points : [];
}

function apiLegAt(response: RouteDirectionsResponse | null, index: number): RouteDirectionsLeg | null {
  if (!response || !Array.isArray(response.legs)) return null;
  const leg = response.legs.find(
    (candidate) =>
      candidate &&
      candidate.from_index === index &&
      candidate.to_index === index + 1 &&
      Number.isFinite(candidate.distance_m) &&
      Number.isFinite(candidate.duration_sec),
  );
  return leg ?? null;
}

/**
 * 구간별로 실제 길찾기 결과와 직선 추정치를 합친다.
 * 응답이 없거나(로딩·실패) 그 구간이 실패(`failed_legs`)면 직선 추정치로 채운다.
 */
export function resolveDirectionLegs(
  stops: readonly { lat: number; lng: number }[],
  estimates: readonly RouteLeg[],
  mode: RouteTravelMode,
  response: RouteDirectionsResponse | null,
): ResolvedDirectionLeg[] {
  const count = Math.max(0, stops.length - 1);
  const out: ResolvedDirectionLeg[] = [];
  for (let index = 0; index < count; index += 1) {
    const estimate = estimates[index];
    const api = apiLegAt(response, index);
    if (api) {
      const meters = Math.max(0, Math.round(api.distance_m));
      const seconds = Math.max(0, Math.round(api.duration_sec));
      const path = parseDirectionPath(api.path);
      out.push({
        index,
        meters,
        seconds,
        minutes: directionMinutes(seconds),
        source: 'api',
        summary: mode === 'walk' ? null : (api.summary || '').trim() || null,
        steps: Array.isArray(api.steps) ? api.steps.filter(Boolean) : [],
        path,
      });
      continue;
    }
    const meters = Math.max(0, estimate?.meters ?? 0);
    out.push({
      index,
      meters,
      seconds: null,
      minutes: estimateMinutes(meters, mode),
      source: 'estimate',
      summary: null,
      steps: [],
      path: [],
    });
  }
  return out;
}

/** 지도(`PlaceMap` route.paths)에 넘길 구간별 실제 경로. 없으면 빈 배열. */
export function routeDirectionPaths(legs: readonly ResolvedDirectionLeg[]): RouteDirectionPoint[][] {
  return legs.map((leg) => leg.path);
}

/** 구간 한 줄: `850m · 대중교통 4분`(실제든 추정이든 같은 모양). */
export function routeDirectionLegLabel(leg: ResolvedDirectionLeg, mode: RouteTravelMode): string {
  if (leg.source === 'estimate') return routeLegLabel(leg.meters, mode);
  return `${routeDistanceLabel(leg.meters)} · ${ROUTE_MODE_LABELS[mode]} ${leg.minutes}분`;
}

export interface RouteDirectionsTotal {
  meters: number;
  minutes: number;
  apiLegCount: number;
  totalLegCount: number;
}

/** 합계 — 실제 구간은 실제 거리·시간, 추정 구간은 직선 추정치를 더한다. */
export function routeDirectionsTotal(legs: readonly ResolvedDirectionLeg[]): RouteDirectionsTotal {
  let meters = 0;
  let minutes = 0;
  let apiLegCount = 0;
  for (const leg of legs) {
    meters += leg.meters;
    minutes += leg.minutes;
    if (leg.source === 'api') apiLegCount += 1;
  }
  return { meters, minutes, apiLegCount, totalLegCount: legs.length };
}

/** 머리말 합계: 실제 경로가 하나라도 있으면 실측 시간, 없으면 기존 추정 문구. */
export function routeDirectionsTotalLabel(legs: readonly ResolvedDirectionLeg[], mode: RouteTravelMode): string {
  const total = routeDirectionsTotal(legs);
  if (total.apiLegCount === 0) return routeTotalLabel(total.meters, mode);
  return `총 ${routeDistanceLabel(total.meters)} · ${ROUTE_MODE_LABELS[mode]} ${total.minutes}분`;
}

/** 목록 아래 한 줄 — 지금 보이는 시간이 실제 경로인지 직선 추정인지 알린다. */
export function routeDirectionsFootnote(status: RouteDirectionsStatus, mode: RouteTravelMode): string {
  switch (status) {
    case 'loading':
      return '실제 경로를 불러오는 중이에요 · 지금은 직선 거리 기준';
    case 'ready':
      return `카카오 길찾기 기준 ${ROUTE_MODE_LABELS[mode]} 실제 경로예요`;
    case 'partial':
      return '일부 구간은 직선 거리 기준이에요 · 다시 불러오면 실제 경로로 바뀌어요';
    case 'limited':
      return '실시간 길찾기 호출 한도에 닿아 지금은 직선 거리 기준이에요';
    case 'error':
      return '직선 거리 기준이에요 · 길찾기로 실제 길을 확인하세요';
    default:
      return '직선 거리 기준이에요';
  }
}

/** 대중교통 단계의 차량·노선 이름(예: `314, 711` · `1호선`). */
export function stepVehicleLabel(step: RouteDirectionsStep): string {
  const names = (step.vehicles ?? [])
    .map((vehicle) => (vehicle && typeof vehicle.name === 'string' ? vehicle.name.trim() : ''))
    .filter(Boolean);
  return names.join(', ');
}

/** 대중교통 단계의 정류장·역 구간(예: `한숲아파트 → 대전역 (10개 정류장)`). */
export function stepStopsLabel(step: RouteDirectionsStep): string {
  const stops = (step.stops ?? []).map((name) => (typeof name === 'string' ? name.trim() : '')).filter(Boolean);
  if (!stops.length) return '';
  const range = stops.length >= 2 ? `${stops[0]} → ${stops[stops.length - 1]}` : (stops[0] as string);
  if (stops.length > 2) return `${range} (${stops.length}개 정류장)`;
  return range;
}

/** 단계 한 줄의 보조 정보: `314, 711 · 한숲아파트 → 대전역 · 4.0km · 16분`. */
export function travelStepMeta(step: RouteDirectionsStep): string {
  const parts: string[] = [];
  const vehicle = stepVehicleLabel(step);
  const stops = stepStopsLabel(step);
  if (vehicle) parts.push(vehicle);
  if (stops) parts.push(stops);
  const minutes = directionMinutes(step.duration_sec);
  if (minutes > 0) parts.push(`${minutes}분`);
  if (step.distance_m > 0) parts.push(routeDistanceLabel(step.distance_m));
  return parts.join(' · ');
}

/** 콘솔 머리의 구간 표기: `1번 출발 → 2번`. */
export function travelLegNumbers(index: number): string {
  return index === 0 ? `1번 출발 → ${index + 2}번` : `${index + 1}번 → ${index + 2}번`;
}
