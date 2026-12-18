import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import type { ApiClient } from '../api/client';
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

function fixture({ serverEmpty = false } = {}) {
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
  const storage = {
    getItem: (key: string) => {
      const read = deferred<string | null>();
      reads.set(key, read);
      return read.promise;
    },
    setItem: async () => undefined,
  };
  const imports: Record<string, unknown> = {
    react,
    '@react-native-async-storage/async-storage': { default: storage },
    '../api/client': { toUserMessage: () => '오프라인' },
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
    throw Error('fixture: no network');
  } } as unknown as ApiClient;
  return {
    storageReads: reads,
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
