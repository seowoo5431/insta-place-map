import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApiClient, type HttpResponseLike } from '../api/client';
import { listSortParams } from './usePlaces';

/**
 * 2026-12-19 스크린샷(IMG_9874) 회귀 검사.
 *
 * 정렬이 '가까운 순'인데 기준 좌표(현재 위치·지도 중심)가 아직 없을 때 서버에 좌표 없이
 * `sort=near`를 보내 400 `no_location`("가까운 순으로 보려면 현재 위치나 지도 중심 좌표가
 * 필요해요.") 배너가 뜨던 문제. 이제 서버에는 `sort=recent`로 요청하고(좌표 없음), 화면이
 * 받은 목록을 로컬 `sortPlaces`로 가까운 순 정렬한다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

const ok = (body: unknown): HttpResponseLike => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});

test("'가까운 순'인데 기준 좌표가 없으면 서버 요청은 recent 이고 lat·lng 를 싣지 않는다", async () => {
  const params = listSortParams({ sort: 'near', origin: null });
  assert.deepEqual(params, { sort: 'recent', lat: null, lng: null });

  const urls: string[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (url) => {
      urls.push(url);
      return ok({ items: [], total: 0, filters: {} });
    },
  });
  await api.listPlaces({ sort: params.sort, lat: params.lat, lng: params.lng, limit: 200 });
  const query = new URL(urls[0] ?? '').searchParams;
  assert.equal(query.get('sort'), 'recent');
  assert.equal(query.has('lat'), false);
  assert.equal(query.has('lng'), false);
});

test("'가까운 순'에 기준 좌표가 있으면 그대로 near 와 좌표를 보낸다", () => {
  assert.deepEqual(listSortParams({ sort: 'near', origin: { lat: 36.3543, lng: 127.429 } }), {
    sort: 'near', lat: 36.3543, lng: 127.429,
  });
});

test('다른 정렬은 정렬값을 그대로 보내고 기준 좌표는 싣지 않는다', () => {
  const origin = { lat: 36.3543, lng: 127.429 };
  assert.deepEqual(listSortParams({ sort: 'rating', origin }), { sort: 'rating', lat: null, lng: null });
  assert.deepEqual(listSortParams({ sort: 'name', origin }), { sort: 'name', lat: null, lng: null });
  assert.deepEqual(listSortParams({ sort: 'recent', origin }), { sort: 'recent', lat: null, lng: null });
  assert.deepEqual(listSortParams({ origin: null }), { sort: 'recent', lat: null, lng: null });
});

test('usePlaces 요청 키가 listSortParams 를 쓰고, HomeScreen 은 가까운 순을 로컬 정렬로 마무리한다', () => {
  const hook = read('hooks/usePlaces.ts');
  assert.match(hook, /const \{ sort: listSort, lat: listLat, lng: listLng \} = listSortParams\(filter\)/);
  assert.match(hook, /sort: listSort,\s*lat: listLat,\s*lng: listLng,/);
  assert.doesNotMatch(hook, /sort: serverNear \? 'near' : \(filter\.sort \?\? 'recent'\)/);
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /sortPlaces\(visible, sort, sort === 'near' \? \(sortOrigin \?\? mapCenter\(visible\)\) : null\)/);
});
