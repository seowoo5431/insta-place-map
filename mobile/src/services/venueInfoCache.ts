/**
 * 저장 장소의 사진·메뉴·영업시간을 앱 안에 담아 두는 캐시(2026-12-13).
 *
 * 서우 님: "속도는 핀이나 가게 클릭했을때 0.001초만에볼수있게".
 * 예전에는 핀을 누른 뒤에야 `/venue-photos`·`/venue-menu`·`/opening-hours` 를 불러
 * 사진·메뉴가 1~4초 늦게 떴다. 이제
 *
 * 1. 백그라운드에서 미리 받아 **메모리 Map** 에 담고,
 * 2. 같은 값을 **기기 저장소(AsyncStorage)** 에도 담아 앱을 껐다 켜도 남긴다.
 *
 * 그래서 훅은 `useState` 초기값에서(첫 렌더부터) 동기적으로 값을 꺼낼 수 있고,
 * 핀을 누르는 순간 네트워크를 기다리지 않는다. 저장소에서 메모리로 올리는 일은
 * 앱이 켜질 때 한 번(`hydrateVenueInfo`)만 하고, 올라오면 구독자에게 알려 다시 그린다.
 *
 * - 사진·메뉴는 7일, 영업시간은 12시간 동안 쓴다(서버 캐시가 사진·메뉴 14일·영업시간 1일).
 * - 빈 결과(사진 없음)는 담지 않는다 — 없다고 7일 동안 못 보는 일이 없게.
 * - 계정이 바뀌어도 값은 장소 id 기준이라 섞이지 않는다(다른 계정은 같은 id를 못 연다).
 */

export type VenueSection = 'photos' | 'menu' | 'hours';

export const VENUE_INFO_VERSION = 1;
export const VENUE_INFO_STORAGE_KEY = `pinmap.venue.v${VENUE_INFO_VERSION}`;

/** 구역별로 이 기간이 지난 값은 버린다. */
export const VENUE_INFO_TTL_MS: Record<VenueSection, number> = {
  photos: 7 * 24 * 60 * 60 * 1000,
  menu: 7 * 24 * 60 * 60 * 1000,
  hours: 12 * 60 * 60 * 1000,
};

/** 저장소 한 항목이 너무 커지지 않게 남길 행 수(최근 것부터). */
export const VENUE_INFO_MAX_ROWS = 400;

const SECTIONS: VenueSection[] = ['photos', 'menu', 'hours'];

/** AsyncStorage 중 이 모듈이 쓰는 부분(테스트에서 메모리 저장소 주입). */
export interface VenueInfoStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface VenueInfoRow {
  at: number;
  value: unknown;
}

/** 저장 키: `사진|pl_xxx` 처럼 구역과 장소 id 를 붙인다. */
export function venueInfoKey(section: VenueSection, placeId: string): string {
  return `${section}|${placeId}`;
}

function isSection(value: string): value is VenueSection {
  return (SECTIONS as string[]).includes(value);
}

/** 행이 아직 쓸 만한가(TTL 안인가). */
export function venueInfoFresh(section: VenueSection, at: number, now: number = Date.now()): boolean {
  return Number.isFinite(at) && now - at <= VENUE_INFO_TTL_MS[section];
}

/**
 * 저장소 JSON → 메모리 행 목록. 깨졌거나 오래된 행은 조용히 버린다.
 * 형식이 바뀌면 `version` 이 달라 통째로 버려진다.
 */
export function parseVenueInfo(raw: string | null, now: number = Date.now()): Map<string, VenueInfoRow> {
  const rows = new Map<string, VenueInfoRow>();
  if (!raw) return rows;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return rows;
  }
  if (!parsed || typeof parsed !== 'object') return rows;
  const stored = parsed as { version?: number; items?: Record<string, VenueInfoRow> };
  if (stored.version !== VENUE_INFO_VERSION || !stored.items || typeof stored.items !== 'object') return rows;
  for (const [key, row] of Object.entries(stored.items)) {
    const section = key.split('|')[0] ?? '';
    if (!isSection(section) || key.split('|').length < 2) continue;
    if (!row || typeof row !== 'object' || !venueInfoFresh(section, Number(row.at), now)) continue;
    rows.set(key, { at: Number(row.at), value: row.value });
  }
  return rows;
}

/** 메모리 행 목록 → 저장소 JSON(최근 것부터 `maxRows` 개만). */
export function serializeVenueInfo(rows: Map<string, VenueInfoRow>, now: number = Date.now(),
  maxRows: number = VENUE_INFO_MAX_ROWS): string {
  const items: Record<string, VenueInfoRow> = {};
  const fresh = [...rows.entries()]
    .filter(([key, row]) => {
      const section = key.split('|')[0] ?? '';
      return isSection(section) && venueInfoFresh(section, row.at, now);
    })
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, maxRows);
  for (const [key, row] of fresh) items[key] = row;
  return JSON.stringify({ version: VENUE_INFO_VERSION, items });
}

// ---------------------------------------------------------------------------
// 실행 중 메모리 캐시
// ---------------------------------------------------------------------------

const memory = new Map<string, VenueInfoRow>();
const listeners = new Set<() => void>();
let storage: VenueInfoStorage | null = null;
let hydration: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** 테스트·앱 시작에서 저장소를 갈아 끼운다(기본은 AsyncStorage). */
export function setVenueInfoStorage(next: VenueInfoStorage | null): void {
  storage = next;
}

function defaultStorage(): VenueInfoStorage {
  // react-native 를 import 하지 않는 순수 모듈로 두기 위해 지연 로딩한다.
  const module = require('@react-native-async-storage/async-storage') as
    | { default?: VenueInfoStorage }
    | VenueInfoStorage;
  return (module as { default?: VenueInfoStorage }).default ?? (module as VenueInfoStorage);
}

function store(): VenueInfoStorage | null {
  if (!storage) {
    try {
      storage = defaultStorage();
    } catch {
      return null;
    }
  }
  return storage;
}

/** 저장된 값을 첫 렌더에서 **동기적으로** 꺼낸다. 없거나 오래됐으면 `null`. */
export function readVenueInfo<T>(section: VenueSection, placeId: string | null | undefined): T | null {
  if (!placeId) return null;
  const key = venueInfoKey(section, placeId);
  const row = memory.get(key);
  if (!row) return null;
  if (!venueInfoFresh(section, row.at)) {
    memory.delete(key);
    return null;
  }
  return row.value as T;
}

/** 이 구역을 이미 담아 두었나(프리페치가 같은 일을 두 번 하지 않게). */
export function hasVenueInfo(section: VenueSection, placeId: string | null | undefined): boolean {
  return readVenueInfo(section, placeId) !== null;
}

/** 값을 담는다. 메모리에는 즉시, 저장소에는 잠깐 모았다가(0.7초) 한 번에 쓴다. */
export function writeVenueInfo<T>(section: VenueSection, placeId: string, value: T): void {
  if (!placeId) return;
  memory.set(venueInfoKey(section, placeId), { at: Date.now(), value });
  schedulePersist();
}

/** 메모리에서 지운다(다음에 서버에서 다시 받는다). */
export function forgetVenueInfo(section: VenueSection, placeId: string): void {
  memory.delete(venueInfoKey(section, placeId));
  schedulePersist();
}

/** 값이 바뀌었거나 저장소에서 올라왔을 때 알린다. 훅이 구독해 다시 그린다. */
export function subscribeVenueInfo(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 한 구독자가 실패해도 나머지는 그대로 알린다.
    }
  }
}

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistVenueInfo();
  }, 700);
}

/** 메모리 캐시를 기기에 쓴다(테스트에서 직접 부를 수 있게 열어 둔다). */
export async function persistVenueInfo(): Promise<void> {
  const target = store();
  if (!target) return;
  try {
    await target.setItem(VENUE_INFO_STORAGE_KEY, serializeVenueInfo(memory));
  } catch {
    // 용량·권한 문제로 못 써도 이번 실행은 메모리 캐시로 그대로 동작한다.
  }
}

/**
 * 앱이 켜질 때 한 번 저장소 → 메모리. 이미 있던(방금 네트워크로 받은) 값은 그대로 둔다.
 * 여러 번 불러도 실제 읽기는 한 번뿐이다.
 */
export function hydrateVenueInfo(): Promise<void> {
  if (hydration) return hydration;
  const target = store();
  if (!target) {
    hydration = Promise.resolve();
    return hydration;
  }
  hydration = target.getItem(VENUE_INFO_STORAGE_KEY)
    .then((raw) => {
      const stored = parseVenueInfo(raw);
      let changed = false;
      for (const [key, row] of stored) {
        if (memory.has(key)) continue;
        memory.set(key, row);
        changed = true;
      }
      if (changed) notify();
    })
    .catch(() => undefined)
    .then(() => undefined);
  return hydration;
}

/** 테스트용: 메모리·구독·저장소 상태를 처음으로 되돌린다. */
export function resetVenueInfoCache(): void {
  memory.clear();
  listeners.clear();
  storage = null;
  hydration = null;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
}
