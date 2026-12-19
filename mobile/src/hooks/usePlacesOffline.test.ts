import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { ApiError, type ApiClient } from '../api/client';
import { placeCacheKey, readPlaceCache, writePlaceCache } from '../services/placeCache';
import { listRequestSort } from '../utils/searchOrigin';
import type { PlaceFilter, UsePlacesResult } from './usePlaces';

const filter: PlaceFilter = { q: '', tag: null, status: null, category: null };
const baseUrl = 'https://qa.invalid';
type Hook = (api: ApiClient, filter: PlaceFilter, revision: number, enabled: boolean, owner: string) => UsePlacesResult;
type Effect = { deps: unknown[]; cleanup?: () => void };
const source = readFileSync(new URL('./usePlaces.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture({ serverEmpty = false, failureCode = 'network_error' } = {}) {
  let cursor = 0;
  let dirty = false;
  let scheduled: Array<() => void> = [];
  const slots: unknown[] = [];
  const effects = new Map<number, Effect>();
  const reads = new Map<string, ReturnType<typeof deferred<string | null>>>();
  const comparable = (previous: unknown[], next: unknown[]) =>
    previous.length === next.length && previous.every((value, index) => Object.is(value, next[index]));
  function useMemo<T>(compute: () => T, deps: unknown[]): T {
    const index = cursor++;
    let item = slots[index] as { deps: unknown[]; value: T } | undefined;
    if (!item || !comparable(item.deps, deps)) {
      item = { deps, value: compute() };
      slots[index] = item;
    }
    return item.value;
  }
  const react = {
    useMemo, useCallback: <T>(value: T, deps: unknown[]) => useMemo(() => value, deps),
    useRef: <T>(value: T) => useMemo(() => ({ current: value }), []),
    useState: <T>(initial: T) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index] as T, (value: T | ((current: T) => T)) => {
        const next = typeof value === 'function' ? (value as (current: T) => T)(slots[index] as T) : value;
        if (!Object.is(next, slots[index])) { slots[index] = next; dirty = true; }
      }] as const;
    },
    useEffect: (create: () => (() => void) | undefined, deps: unknown[]) => {
      const index = cursor++;
      const prior = effects.get(index);
      if (prior && comparable(prior.deps, deps)) return;
      scheduled.push(() => {
        prior?.cleanup?.();
        effects.set(index, { deps, cleanup: create() });
      });
    },
  };
  const diskWrites: Array<{ key: string; places: unknown[] }> = [];
  const storage = {
    getItem: (key: string) => {
      const read = deferred<string | null>();
      reads.set(key, read);
      return read.promise;
    },
    setItem: async (key: string, raw: string) => { diskWrites.push({ key, places: JSON.parse(raw).places }); },
  };
  const imports: Record<string, unknown> = {
    react,
    '@react-native-async-storage/async-storage': { default: storage },
    '../api/client': { ApiError, toUserMessage: () => '오프라인' },
    '../utils/searchOrigin': { listRequestSort },
    '../services/placeCache': { readPlaceCache, writePlaceCache },
  };
  const exports: { usePlaces?: Hook } = {};
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const timer = (callback: () => void) => { timers.set(++timerId, callback); return timerId; };
  // Execute the real hook with only the platform adapters and hook scheduler substituted.
  new Function('require', 'exports', 'setTimeout', 'clearTimeout', compiled)(
    (name: string) => imports[name], exports, timer, (id: number) => timers.delete(id),
  );
  const api = { baseUrl, listPlaces: async () => {
    if (serverEmpty) return { items: [], total: 0 };
    throw new ApiError('fixture request failed', { code: failureCode });
  } } as unknown as ApiClient;
  return {
    storageReads: reads, diskWrites,
    render(owner: string, filters = filter): UsePlacesResult {
      let value: UsePlacesResult;
      do {
        cursor = 0;
        dirty = false;
        scheduled = [];
        value = exports.usePlaces!(api, filters, 0, true, owner);
        scheduled.forEach((commit) => commit());
      } while (dirty);
      return value;
    },
    startRequests() {
      const pending = Array.from(timers.values());
      timers.clear();
      pending.forEach((task) => task());
    },
  };
}

const cache = (owner: string, name: string) => JSON.stringify({
  version: 1, owner, savedAt: '2026-12-18', places: [{ id: owner, name }],
});
const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };

test('offline saved pins hydrate even when disk responds after network fails', async () => {
  const app = fixture();
  assert.deepEqual(app.render('a').places, []);
  app.startRequests();
  await flush();
  assert.equal(app.render('a').error, '오프라인');
  app.storageReads.get(placeCacheKey(baseUrl, 'a'))?.resolve(cache('a', '북쪽 카페'));
  await flush();
  const page = app.render('a');
  assert.deepEqual(page.places.map((place) => place.name), ['북쪽 카페']);
  assert.equal(page.loading, false);
  assert.equal(page.error, '오프라인');
});

test('owner and category switches never hydrate the wrong pins', async () => {
  const app = fixture();
  app.render('a');
  app.render('b', { ...filter, category: '카페' });
  app.storageReads.get(placeCacheKey(baseUrl, 'a'))?.resolve(cache('a', '다른 계정'));
  await flush();
  assert.deepEqual(app.render('b', { ...filter, category: '카페' }).places, []);
  assert.equal(app.storageReads.has(placeCacheKey(baseUrl, 'b')), false);
  app.render('b');
  app.storageReads.get(placeCacheKey(baseUrl, 'b'))?.resolve(cache('b', '내 계정'));
  await flush();
  assert.deepEqual(app.render('b').places.map((place) => place.name), ['내 계정']);
});

test('a successful empty server list is not replaced by a delayed disk snapshot', async () => {
  const app = fixture({ serverEmpty: true });
  app.render('a');
  app.startRequests();
  await flush();
  assert.equal(app.render('a').matched, 0);
  app.storageReads.get(placeCacheKey(baseUrl, 'a'))?.resolve(cache('a', '삭제된 카페'));
  await flush();
  assert.deepEqual(app.render('a').places, []);
  assert.equal(app.render('a').loading, false);
});


test('only a network failure qualifies for offline status-pin fallback', async () => {
  const scope = { ...filter, status: 'before' as const };
  for (const [failureCode, expected] of [['network_error', true], ['unauthorized', false]] as const) {
    const app = fixture({ failureCode });
    app.render('a', scope);
    app.startRequests();
    await flush();
    assert.equal(app.render('a', scope).cacheFallbackEligible, expected);
  }
});

test('confirmed empty base writes a tombstone; filtered empty does not', async () => {
  const base = fixture({ serverEmpty: true });
  base.render('a');
  base.startRequests();
  await flush();
  assert.deepEqual(base.diskWrites[0]?.places, []);
  const narrowed = fixture({ serverEmpty: true });
  const scope = { ...filter, status: 'before' as const };
  narrowed.render('a', scope);
  narrowed.startRequests();
  await flush();
  assert.deepEqual(narrowed.diskWrites, []);
});

test('restored before filter uses available same-account pins only on an eligible offline failure', () => {
  const home = readFileSync(new URL('../screens/HomeScreen.tsx', import.meta.url), 'utf8');
  const selection = home.slice(home.indexOf('  const { places: selectedFetchedPage'), home.indexOf('  // 지도에도 200곳 상한'));
  assert.ok(selection.includes('useSavedStatusFallback'));
  const visible = home.match(/const visible = shown\.filter\(\(place\) =>[\s\S]*?as OpeningHours\)\.openNow\)\)\);/)?.[0]?.replace('as OpeningHours', '');
  assert.ok(visible);
  const names = 'filtered,filteredPlaces,basePlaces,folderId,showMapSearch,query,searchText,sessionOwner,filter,status,category,tag,regionFilter,subCategoryFilter,priceFilter,openNow'.split(',');
  const run = new Function(...names, selection + '\nconst shown = fetchedPage;\n' + visible + '\nreturn visible.map(p => p.id);');
  const failed = { places: [], error: '오프라인', loading: false, matched: null, cacheFallbackEligible: true };
  const input = { filtered: true, filteredPlaces: failed, basePlaces: { places: [{ id: 'want', status: 'before' }, { id: 'visited', status: 'visited' }] },
    folderId: null, showMapSearch: false, query: '', searchText: '', sessionOwner: 'a', filter: { status: 'before' }, status: 'before' };
  const select = (overrides: Record<string, unknown> = {}) => {
    const values: Record<string, unknown> = { ...input, ...overrides };
    return run(...names.map((name) => values[name]));
  };
  assert.deepEqual(select(), ['want']);
  assert.deepEqual(select({ filter: { status: 'visited' }, status: 'visited' }), ['visited']);
  assert.deepEqual(select({ filteredPlaces: { ...failed, matched: 0 } }), []);
  assert.deepEqual(select({ filteredPlaces: { ...failed, cacheFallbackEligible: false } }), []);
  assert.deepEqual(select({ filteredPlaces: { ...failed, places: [{ id: 'fresh', status: 'before' }] } }), ['fresh']);
  assert.deepEqual(select({ sessionOwner: null }), []);
  assert.deepEqual(select({ basePlaces: { places: [] } }), []);
  assert.deepEqual(select({ folderId: 'f' }), []);
  assert.deepEqual(select({ showMapSearch: true, query: '카페' }), []);
});
