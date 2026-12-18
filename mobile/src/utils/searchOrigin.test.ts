import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createApiClient, type HttpResponseLike } from '../api/client';
import { listOriginFor, listRequestSort, searchOriginFor } from './searchOrigin';

const A = { lat: 37.5, lng: 127.0 };   // 예전에 받아 둔 GPS (가까운 순을 켤 때)
const B = { latitude: 35.1, longitude: 129.1 }; // 지금 보고 있는 지도 중심

test('가까운 순일 때만 현재 위치를 검색 기준으로 쓴다', () => {
  assert.deepEqual(searchOriginFor({ sort: 'near', location: A, camera: B }), A);
});

test('최신순으로 바꾸면 예전 GPS(A)가 아니라 지도 중심(B)을 쓴다', () => {
  // 가까운 순에서 위치 A를 받아 둔 뒤 지도를 B로 옮기고 최신순으로 바꾼 상황.
  const result = searchOriginFor({ sort: 'recent', location: A, camera: B });
  assert.deepEqual(result, { lat: B.latitude, lng: B.longitude });
  assert.notDeepEqual(result, A);
});

test('별점·이름순도 GPS를 재사용하지 않는다', () => {
  for (const sort of ['rating', 'name'] as const) {
    assert.deepEqual(searchOriginFor({ sort, location: A, camera: B }), { lat: B.latitude, lng: B.longitude });
  }
});

test('지도 중심을 아직 모르면 위치 없이 검색한다', () => {
  assert.equal(searchOriginFor({ sort: 'recent', location: A, camera: null }), null);
  assert.equal(searchOriginFor({ sort: 'recent', location: A, camera: undefined }), null);
});

test('가까운 순인데 위치가 없으면 지도 중심으로 넘어간다', () => {
  assert.deepEqual(searchOriginFor({ sort: 'near', location: null, camera: B }), { lat: B.latitude, lng: B.longitude });
  assert.equal(searchOriginFor({ sort: 'near', location: null, camera: null }), null);
});

test('카메라의 잘못된 좌표(NaN·문자)는 쓰지 않는다', () => {
  assert.equal(searchOriginFor({ sort: 'recent', location: A, camera: { latitude: Number.NaN, longitude: 127 } }), null);
  assert.equal(
    searchOriginFor({ sort: 'recent', location: A, camera: { latitude: '35' as unknown as number, longitude: 129 } }),
    null,
  );
});

test('목록 요청에는 가까운 순에서만 좌표를 싣는다', () => {
  assert.deepEqual(listOriginFor('near', A), A);
  assert.equal(listOriginFor('recent', A), null);
  assert.equal(listOriginFor('rating', A), null);
  assert.equal(listOriginFor('name', A), null);
  assert.equal(listOriginFor('near', null), null);
});

test('가까운 순에서 GPS A를 받은 뒤 지도를 B로 옮겨 최신순으로 바꾸면 요청에 A가 실리지 않는다', async () => {
  const urls: string[] = [];
  const ok = (body: unknown): HttpResponseLike => ({
    ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body),
  });
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async (url) => {
      urls.push(url);
      return ok({ query: '성수 카페', items: [], warnings: [], cached: false });
    },
  });

  // 1) 가까운 순을 켜서 GPS A를 받는다(지도는 아직 A 근처).
  const nearOrigin = searchOriginFor({ sort: 'near', location: A, camera: null });
  await api.searchPlaces('성수 카페', 8, { origin: nearOrigin });

  // 2) 지도를 B로 옮기고 3) 최신순으로 바꾼다.
  const recentOrigin = searchOriginFor({ sort: 'recent', location: A, camera: B });
  await api.searchPlaces('성수 카페', 8, { origin: recentOrigin });
  await api.listPlaces({ sort: 'recent', lat: recentOrigin?.lat, lng: recentOrigin?.lng, limit: 200 });

  const searchQuery = new URL(urls[1] ?? '').searchParams;
  assert.equal(searchQuery.get('lat'), String(B.latitude));
  assert.equal(searchQuery.get('lng'), String(B.longitude));
  assert.notEqual(searchQuery.get('lat'), String(A.lat));
  assert.notEqual(searchQuery.get('lng'), String(A.lng));
  // 목록(최신순)은 서버 정렬에 좌표가 필요 없다 → 기준 좌표를 싣지 않는다.
  const listQuery = new URL(urls[2] ?? '').searchParams;
  assert.equal(listQuery.has('lat'), false);
  assert.equal(listQuery.has('lng'), false);
});

test('HomeScreen 은 가까운 순 밖에서 예전 GPS 대신 지도 중심을 검색 기준으로 쓴다', () => {
  const screen = readFileSync(new URL('../screens/HomeScreen.tsx', import.meta.url), 'utf8');
  // 검색 기준은 순수 함수에 맡긴다(정렬·내 위치·지도 중심).
  assert.match(screen, /searchOriginFor\(\{ sort, location: origin, camera: viewCenterNow\(\) \}\)/);
  // 목록 요청에는 가까운 순일 때만 좌표를 싣는다.
  assert.match(screen, /origin: listOriginFor\(sort, origin\)/);
  // 예전에는 정렬과 무관하게 GPS를 먼저 돌려줬다.
  assert.doesNotMatch(screen, /if \(origin\) return origin;/);
  // 지도 중심은 영역(region idle)의 가운데를 쓴다.
  assert.match(screen, /latitude: \(mapBounds\.south \+ mapBounds\.north\) \/ 2/);
});


test('좌표가 없거나 끝나지 않았으면 저장 목록에 가까운 순 요청을 보내지 않는다', () => {
  assert.equal(listRequestSort('near', null), 'recent');
  assert.equal(listRequestSort('near', { lat: NaN, lng: 127.4 }), 'recent');
  assert.equal(listRequestSort('near', { lat: 36.3, lng: 127.4 }), 'near');
  assert.equal(listRequestSort('name', null), 'name');
});
