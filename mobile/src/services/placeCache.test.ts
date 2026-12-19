import test from 'node:test';
import assert from 'node:assert/strict';

import type { MetaResponse, Place } from '../api/types';
import {
  PLACE_CACHE_MAX_PLACES,
  PLACE_CACHE_VERSION,
  clearPlaceCache,
  metaCacheKey,
  parseSnapshot,
  placeCacheKey,
  readMetaCache,
  resetPlaceCacheWrites,
  readPlaceCache,
  writeMetaCache,
  writePlaceCache,
  type PlaceCacheStorage,
} from './placeCache';

function memoryStorage(): PlaceCacheStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
    removeItem: async (key) => {
      delete data[key];
    },
  };
}

const place = (id: string): Place =>
  ({ id, name: `장소 ${id}`, tags: ['카페'], has_coords: true } as unknown as Place);

test('placeCacheKey: 서버·계정별로 나뉘고 끝 슬래시는 무시한다', () => {
  const a = placeCacheKey('https://pinmap-api.onrender.com/', 'u1');
  const b = placeCacheKey('https://pinmap-api.onrender.com', 'u1');
  assert.equal(a, b);
  assert.notEqual(a, placeCacheKey('https://pinmap-api.onrender.com', 'u2'));
  assert.notEqual(a, placeCacheKey('http://127.0.0.1:8000', 'u1'));
  assert.ok(a.includes(`v${PLACE_CACHE_VERSION}`));
});

test('저장 → 읽기: 장소와 저장 시각이 그대로 돌아온다', async () => {
  const storage = memoryStorage();
  await writePlaceCache(storage, 'https://api', 'u1', [place('a'), place('b')], '2026-12-06T10:00:00Z');
  const snapshot = await readPlaceCache(storage, 'https://api', 'u1');
  assert.ok(snapshot);
  assert.deepEqual(snapshot.places.map((item) => item.id), ['a', 'b']);
  assert.equal(snapshot.savedAt, '2026-12-06T10:00:00Z');
});

test('다른 계정·다른 서버의 저장본은 보이지 않는다', async () => {
  const storage = memoryStorage();
  await writePlaceCache(storage, 'https://api', 'u1', [place('a')]);
  assert.equal(await readPlaceCache(storage, 'https://api', 'u2'), null);
  assert.equal(await readPlaceCache(storage, 'https://other', 'u1'), null);
});

test('깨진 JSON·예전 버전·빈 목록은 null', () => {
  assert.equal(parseSnapshot('{not json', 'u1'), null);
  assert.equal(parseSnapshot(JSON.stringify({ version: 999, owner: 'u1', places: [place('a')] }), 'u1'), null);
  assert.equal(parseSnapshot(JSON.stringify({ version: PLACE_CACHE_VERSION, owner: 'u1', places: [] }), 'u1'), null);
  assert.equal(parseSnapshot(null, 'u1'), null);
});

test('장소 형태가 아닌 값은 걸러 내고 200곳까지만 담는다', async () => {
  const storage = memoryStorage();
  const many = Array.from({ length: PLACE_CACHE_MAX_PLACES + 40 }, (_, index) => place(String(index)));
  const raw = JSON.stringify({
    version: PLACE_CACHE_VERSION,
    owner: 'u1',
    savedAt: '2026-12-06T10:00:00Z',
    places: [...many, { nope: true }, null],
  });
  storage.data[placeCacheKey('https://api', 'u1')] = raw;
  const snapshot = await readPlaceCache(storage, 'https://api', 'u1');
  assert.ok(snapshot);
  assert.equal(snapshot.places.length, PLACE_CACHE_MAX_PLACES);
  assert.ok(snapshot.places.every((item) => typeof item.id === 'string'));
});

test('저장소가 실패해도 던지지 않는다', async () => {
  const broken: PlaceCacheStorage = {
    getItem: async () => {
      throw new Error('no storage');
    },
    setItem: async () => {
      throw new Error('full');
    },
  };
  assert.equal(await readPlaceCache(broken, 'https://api', 'u1'), null);
  await writePlaceCache(broken, 'https://api', 'u1', [place('a')]);
});

test('meta 캐시: 저장·읽기, 로그아웃 정리', async () => {
  const storage = memoryStorage();
  const meta = { tags: ['데이트'], categories: ['카페'], stats: { total: 3 } } as unknown as MetaResponse;
  await writeMetaCache(storage, 'https://api', 'u1', meta);
  assert.deepEqual(await readMetaCache(storage, 'https://api', 'u1'), meta);

  await clearPlaceCache(storage, 'https://api', 'u1');
  assert.equal(await readMetaCache(storage, 'https://api', 'u1'), null);
  assert.equal(storage.data[metaCacheKey('https://api', 'u1')], undefined);
});

test('짧은 시간에 여러 번 저장해도 캐시는 10초에 한 번만 쓴다', async () => {
  resetPlaceCacheWrites();
  const storage = memoryStorage();
  await writePlaceCache(storage, 'https://api', 'u9', [place('a')]);
  await writePlaceCache(storage, 'https://api', 'u9', [place('a'), place('b')]);
  assert.deepEqual((await readPlaceCache(storage, 'https://api', 'u9'))?.places.map((item) => item.id), ['a']);
  // 강제 저장은 간격을 무시한다(로그아웃 직전 정리 등).
  await writePlaceCache(storage, 'https://api', 'u9', [place('c')], undefined, { force: true });
  assert.deepEqual((await readPlaceCache(storage, 'https://api', 'u9'))?.places.map((item) => item.id), ['c']);
});

test('a confirmed empty list replaces a previous disk write and survives a restart', async () => {
  const storage = memoryStorage();
  const set = storage.setItem;
  let finish!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const first = new Promise<void>((resolve) => { started = resolve; });
  const calls: number[] = [];
  storage.setItem = async (key, raw) => {
    calls.push(JSON.parse(raw).places.length);
    if (calls.length === 1) { started(); await pending; }
    await set(key, raw);
  };
  const base = 'https://empty-regression.invalid';
  const owner = 'offline-restore';
  const previous = writePlaceCache(storage, base, owner, [place('previous')]);
  await first;
  const empty = writePlaceCache(storage, base, owner, [], undefined, { confirmedEmpty: true });
  await Promise.resolve();
  assert.deepEqual(calls, [1]);
  finish();
  await Promise.all([previous, empty]);
  assert.deepEqual(calls, [1, 0]);
  assert.equal(await readPlaceCache(storage, base, owner), null);
  await writePlaceCache(storage, base, owner, [place('new')]);
  await writePlaceCache(storage, base, owner, []);
  assert.equal((await readPlaceCache(storage, base, owner))?.places[0]?.id, 'new');
});
