/**
 * 동선 편집 상태(2026-12-15) — 순서 바꾸기 · 빼기 · 추가 · 최적 순서 · 출발점.
 *
 * 화면(`RouteScreen`)은 이 순수 함수 하나로만 상태를 바꾼다. 외부 API 를 기다리지 않으므로
 * 누르는 순간 지도 번호·선·목록이 같이 다시 그려진다(0ms).
 * 거절되는 편집(2곳 미만으로 빼기, 6곳 넘게 담기, 이미 담긴 곳)은 상태를 그대로 두고
 * `notice` 한 줄만 남긴다. 화면은 그 줄을 잠깐 보여 준다.
 *
 * 2026-12-21 서우 님 `최적하는 기본으로해주고`: 장소를 추가·제거하면 따로 `최적 순서`를 누르지
 * 않아도 기본으로 최적 순서를 다시 잡는다(출발점인 첫 칸은 그대로). 사용자가 위·아래로 손수
 * 바꾼 직후에는 그 순서를 유지하고, `최적 순서` 버튼도 그대로 남는다.
 */

import {
  ROUTE_MAX_STOPS,
  ROUTE_MIN_STOPS,
  bestInsertIndex,
  planRoute,
  type RouteStopLike,
} from './routePlanner';

export interface RouteEditState<T extends RouteStopLike> {
  stops: T[];
  /** 마지막 편집이 거절된 이유(한 줄). 성공한 편집은 null 로 지운다. */
  notice: string | null;
}

export type RouteEditAction<T extends RouteStopLike> =
  | { type: 'moveUp'; id: string }
  | { type: 'moveDown'; id: string }
  | { type: 'remove'; id: string }
  | { type: 'add'; place: T }
  /** 임시 경유지가 저장된 장소로 바뀌거나, 도착 기록을 저장해 장소가 갱신될 때 같은 자리를 바꾼다. */
  | { type: 'replace'; id: string; place: T }
  | { type: 'optimize' }
  | { type: 'setStart'; id: string }
  | { type: 'reset'; stops: T[] }
  | { type: 'clearNotice' };

export const ROUTE_NOTICE_MIN = '동선에는 두 곳 이상이 남아 있어야 해요.';
export const ROUTE_NOTICE_MAX = `동선은 ${ROUTE_MAX_STOPS}곳까지 담을 수 있어요.`;
export const ROUTE_NOTICE_DUPLICATE = '이미 동선에 있어요.';

export function routeEditState<T extends RouteStopLike>(stops: readonly T[]): RouteEditState<T> {
  return { stops: stops.slice(0, ROUTE_MAX_STOPS), notice: null };
}

function swap<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to) return [...items];
  const next = [...items];
  const moved = next[from];
  const target = next[to];
  if (!moved || !target) return next;
  next[from] = target;
  next[to] = moved;
  return next;
}

/**
 * 출발점을 그 장소로 옮기고, 나머지는 그 앞에서 다시 최단 순서로 잇는다.
 * (첫 칸만 바꾸고 나머지 순서를 그대로 두면 선이 크게 교차한다.)
 */
function restartFrom<T extends RouteStopLike>(stops: readonly T[], id: string): T[] {
  const start = stops.find((place) => place.id === id);
  if (!start) return [...stops];
  const rest = stops.filter((place) => place.id !== id);
  return planRoute([start, ...rest], { startId: id }).stops;
}

/**
 * 추가·제거 뒤 기본으로 적용하는 최적 순서(2026-12-21).
 * 출발점(첫 칸)은 옮기지 않는다. 출발점이 빠졌으면 남은 목록의 첫 칸이 새 출발점이 된다.
 */
function optimizeKeepingStart<T extends RouteStopLike>(stops: readonly T[], startId?: string | null): T[] {
  if (stops.length < ROUTE_MIN_STOPS) return [...stops];
  const start = startId && stops.some((place) => place.id === startId) ? startId : stops[0]?.id;
  return planRoute(stops, { startId: start }).stops;
}

/** 편집 하나를 적용한다. 순수 함수 — 같은 상태·행동이면 언제나 같은 결과. */
export function routeEditReducer<T extends RouteStopLike>(
  state: RouteEditState<T>,
  action: RouteEditAction<T>,
): RouteEditState<T> {
  switch (action.type) {
    case 'clearNotice':
      return state.notice === null ? state : { ...state, notice: null };

    case 'moveUp': {
      const index = state.stops.findIndex((place) => place.id === action.id);
      if (index <= 0) return state;
      return { stops: swap(state.stops, index, index - 1), notice: null };
    }

    case 'moveDown': {
      const index = state.stops.findIndex((place) => place.id === action.id);
      if (index < 0 || index >= state.stops.length - 1) return state;
      return { stops: swap(state.stops, index, index + 1), notice: null };
    }

    case 'remove': {
      if (!state.stops.some((place) => place.id === action.id)) return state;
      if (state.stops.length <= ROUTE_MIN_STOPS) return { ...state, notice: ROUTE_NOTICE_MIN };
      const remaining = state.stops.filter((place) => place.id !== action.id);
      // 기본 최적 순서(2026-12-21): 한 곳을 빼면 남은 곳을 출발점에 맞춰 다시 잇는다.
      return { stops: optimizeKeepingStart(remaining, state.stops[0]?.id), notice: null };
    }

    case 'add': {
      if (state.stops.some((place) => place.id === action.place.id)) {
        return { ...state, notice: ROUTE_NOTICE_DUPLICATE };
      }
      if (state.stops.length >= ROUTE_MAX_STOPS) return { ...state, notice: ROUTE_NOTICE_MAX };
      const at = bestInsertIndex(state.stops, action.place);
      const next = [...state.stops];
      next.splice(at, 0, action.place);
      // 기본 최적 순서(2026-12-21): 끼워 넣은 뒤 출발점을 고정한 채 전체 순서를 다시 잡는다.
      return { stops: optimizeKeepingStart(next, state.stops[0]?.id), notice: null };
    }

    case 'replace': {
      const index = state.stops.findIndex((place) => place.id === action.id);
      if (index < 0) return state;
      const next = [...state.stops];
      next[index] = action.place;
      return { stops: next, notice: state.notice };
    }

    case 'optimize': {
      if (state.stops.length < ROUTE_MIN_STOPS) return { ...state, notice: ROUTE_NOTICE_MIN };
      const startId = state.stops[0]?.id;
      return { stops: planRoute(state.stops, { startId }).stops, notice: null };
    }

    case 'setStart': {
      if (!state.stops.some((place) => place.id === action.id)) return state;
      if (state.stops.length < ROUTE_MIN_STOPS) return { ...state, notice: ROUTE_NOTICE_MIN };
      return { stops: restartFrom(state.stops, action.id), notice: null };
    }

    case 'reset':
      return routeEditState(action.stops);

    default:
      return state;
  }
}

/** 목록에 더 담을 수 있는가(가게 추가 목록에서 `+`를 흐리게 할지). */
export function canAddStop<T extends RouteStopLike>(state: RouteEditState<T>, place: T): boolean {
  return state.stops.length < ROUTE_MAX_STOPS && !state.stops.some((stop) => stop.id === place.id);
}

/** 동선에 없는 후보만(추가 목록). 담긴 곳은 목록에서 빼는 대신 맨 뒤로 보낸다. */
export function addableCandidates<T extends RouteStopLike>(
  state: RouteEditState<T>,
  candidates: readonly T[],
): { place: T; added: boolean }[] {
  const inRoute = new Set(state.stops.map((place) => place.id));
  return candidates
    .map((place) => ({ place, added: inRoute.has(place.id) }))
    .sort((a, b) => Number(a.added) - Number(b.added));
}
