/**
 * 마지막 화면 상태 복원(#16).
 *
 * 앱을 껐다 켜면 보던 지도 위치·탭·필터가 초기화되면, 다시 찾아 들어가야 한다.
 * 마지막 탭·지도 카메라·상태/카테고리/정렬 필터를 기기에 저장해 두고 다음 실행에 되살린다.
 *
 * - 계정(owner)별로 따로 둔다.
 * - 값은 화면이 바로 쓸 수 있는 형태로만 되살린다(깨진 값·범위 밖 좌표는 버린다).
 * - 저장은 지도 이동이 멈출 때마다 하지 않고 2초에 한 번만 쓴다(드래그 중 수십 번 쓰지 않게).
 */

import type { Camera } from '@mj-studio/react-native-naver-map';

import type { Category, PlaceStatus } from '../api/types';
import type { PlaceSort } from '../utils/nearSort';

export const VIEW_STATE_VERSION = 1;

// 2026-12-07 쏙핀식 단순화: 하단 탭은 지도·폴더 두 화면뿐이다.
// (예전 저장본에 explore·rankings·recommend 가 있어도 parseViewState 가 home 으로 돌린다.)
export type AppTab = 'home' | 'saved';
export const APP_TABS: readonly AppTab[] = ['home', 'saved'];

export interface SavedViewState {
  tab: AppTab;
  camera: Camera | null;
  status: PlaceStatus | null;
  category: Category | null;
  tag: string | null;
  sort: PlaceSort;
}

export interface ViewStateStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

interface StoredViewState extends SavedViewState {
  version: number;
  owner: string;
  savedAt: string;
}

export const CATEGORY_VALUES: readonly Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];
export const STATUS_VALUES: readonly PlaceStatus[] = ['before', 'visited'];
export const SORT_VALUES: readonly PlaceSort[] = ['recent', 'near', 'rating', 'name'];

export function viewStateKey(baseUrl: string, owner: string): string {
  return `pinmap.viewState.v${VIEW_STATE_VERSION}:${baseUrl.trim().replace(/\/+$/, '')}:${owner}`;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 지도 카메라를 되살릴 수 있는지 확인한다(위경도 범위·줌). */
export function parseCamera(value: unknown): Camera | null {
  if (!value || typeof value !== 'object') return null;
  const camera = value as Partial<Camera>;
  if (!finite(camera.latitude) || camera.latitude < -90 || camera.latitude > 90) return null;
  if (!finite(camera.longitude) || camera.longitude < -180 || camera.longitude > 180) return null;
  const zoom = finite(camera.zoom) ? Math.min(21, Math.max(0, camera.zoom)) : 14;
  return { latitude: camera.latitude, longitude: camera.longitude, zoom } as Camera;
}

/**
 * 저장본을 읽는다. 형식·계정이 다르거나 깨졌으면 `null`(화면은 기본값으로 시작한다).
 * `now`를 주면 14일이 지난 상태는 버린다(오래된 지도 위치로 열지 않게).
 */
export function parseViewState(raw: string | null, owner: string, now: number = Date.now()): SavedViewState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const stored = parsed as Partial<StoredViewState>;
  if (stored.version !== VIEW_STATE_VERSION || stored.owner !== owner) return null;
  if (typeof stored.savedAt === 'string') {
    const savedAt = Date.parse(stored.savedAt);
    if (Number.isFinite(savedAt) && now - savedAt > 14 * 24 * 60 * 60 * 1000) return null;
  }
  const status = STATUS_VALUES.includes(stored.status as PlaceStatus) ? (stored.status as PlaceStatus) : null;
  const category = CATEGORY_VALUES.includes(stored.category as Category) ? (stored.category as Category) : null;
  const sort = SORT_VALUES.includes(stored.sort as PlaceSort) ? (stored.sort as PlaceSort) : 'recent';
  return {
    tab: APP_TABS.includes(stored.tab as AppTab) ? (stored.tab as AppTab) : 'home',
    camera: parseCamera(stored.camera),
    status,
    category,
    tag: typeof stored.tag === 'string' && stored.tag.trim() ? stored.tag.trim().slice(0, 20) : null,
    sort,
  };
}

export async function readViewState(
  storage: ViewStateStorage,
  baseUrl: string,
  owner: string,
): Promise<SavedViewState | null> {
  try {
    return parseViewState(await storage.getItem(viewStateKey(baseUrl, owner)), owner);
  } catch {
    return null;
  }
}

const WRITE_INTERVAL_MS = 2_000;
const lastWriteAt = new Map<string, number>();

export async function writeViewState(
  storage: ViewStateStorage,
  baseUrl: string,
  owner: string,
  state: SavedViewState,
  options: { force?: boolean } = {},
): Promise<void> {
  const key = viewStateKey(baseUrl, owner);
  const now = Date.now();
  const previous = lastWriteAt.get(key);
  if (!options.force && previous !== undefined && now - previous < WRITE_INTERVAL_MS) return;
  lastWriteAt.set(key, now);
  const payload: StoredViewState = {
    ...state, camera: parseCamera(state.camera), version: VIEW_STATE_VERSION, owner,
    savedAt: new Date(now).toISOString(),
  };
  try {
    await storage.setItem(key, JSON.stringify(payload));
  } catch {
    // 저장 실패는 화면을 막지 않는다.
  }
}

/** 테스트용: 쓰기 간격 기록을 지운다. */
export function resetViewStateWrites(): void {
  lastWriteAt.clear();
}

export async function clearViewState(storage: ViewStateStorage, baseUrl: string, owner: string): Promise<void> {
  try {
    await storage.removeItem?.(viewStateKey(baseUrl, owner));
  } catch {
    // 무시.
  }
}
