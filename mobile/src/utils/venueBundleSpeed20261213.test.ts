import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, type ApiClient } from '../api/client';
import type { VenueBundle } from '../api/types';
import {
  applyVenueBundle, fetchOpeningHours, fetchPlaceVenueMenu, fetchVenueBundle, fetchVenuePhotos,
  prewarmVenueBundles, resetVenueInfoNegatives,
} from '../services/venueInfo';
import {
  readVenueInfo, resetVenueInfoCache, setVenueInfoStorage,
} from '../services/venueInfoCache';
import { COMPACT_PHOTO_WIDTH, placeGalleryUris } from './placeGallery';

/**
 * 2026-12-13 초스피드 회귀: 상세 한 번에 요청 하나.
 *
 * 서우 님: "사진·메뉴가 초스피드로 떠야 한다". 예전에는 상세를 열 때 사진·메뉴·영업시간이
 * 각각 요청을 냈고, 요청마다 서버가 인증·장소 조회로 DB(서울)를 왕복해 히트인데도 0.9초였다.
 * 지금은 세 훅이 동시에 불려도 `/venue-bundle` **한 번**만 나간다.
 */

const PHOTO = 'https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2Fa.jpg&type=f640_480';
const THUMB = 'https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2Fa.jpg&type=f400_300';

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => { store.set(key, value); },
    removeItem: async (key: string) => { store.delete(key); },
  };
}

function prepare() {
  resetVenueInfoCache();
  resetVenueInfoNegatives();
  setVenueInfoStorage(memoryStorage());
}

function bundle(overrides: Partial<VenueBundle> = {}): VenueBundle {
  return {
    place_id: 'pl_1',
    venue_photos: {
      photos: [{ url: PHOTO, thumb: THUMB, width: 1920, height: 1194 }],
      total: 1,
      source: 'naver_place',
      attribution: { provider: 'naver', display_name: '네이버 플레이스', photo_uri: 'https://m.place.naver.com/restaurant/1/home' },
    },
    venue_menu: {
      menus: [{ name: '쌀소금빵', price: 2600, price_text: '2,600원', description: null, image: null }],
      menu_source: { label: '네이버 플레이스', url: 'https://m.place.naver.com/restaurant/1/home', as_of: '2026-11-22' },
    },
    opening_hours: {
      source: 'naver_place', fetched_at: '2026-12-13T10:00:00+0900', business_status: null, open_now: null,
      utc_offset_minutes: 540, periods: null, current_periods: null, weekday_descriptions: ['10:00–20:00'],
    },
    photo_path: '/venue-photos/naver-1_1_abc',
    attribution: null,
    ready: true,
    pending: [],
    ...overrides,
  };
}

/** 각 엔드포인트 호출을 세는 가짜 클라이언트. */
function fakeApi(responses: {
  bundle?: VenueBundle | (() => Promise<VenueBundle>);
  legacyPhotos?: unknown;
  failures?: number;
}) {
  const calls: string[] = [];
  let bundleCalls = 0;
  const api = {
    baseUrl: 'https://api.example.com',
    getVenueBundle: async (id: string) => {
      calls.push(`bundle:${id}`);
      if (responses.failures && bundleCalls < responses.failures) {
        bundleCalls += 1;
        throw new ApiError('서버가 아직 몰라요', { status: 404, code: 'not_found' });
      }
      const value = responses.bundle ?? bundle();
      return typeof value === 'function' ? value() : value;
    },
    getVenuePhotos: async (id: string) => {
      calls.push(`photos:${id}`);
      return responses.legacyPhotos as { venue_photos: null };
    },
    getVenueMenu: async (id: string) => {
      calls.push(`menu:${id}`);
      return { venue_menu: null };
    },
    getOpeningHours: async (id: string) => {
      calls.push(`hours:${id}`);
      return { opening_hours: null };
    },
    prewarmVenues: async (ids: string[]) => {
      calls.push(`prewarm:${ids.join(',')}`);
      return { items: { [ids[0] as string]: bundle({ place_id: ids[0] as string }) }, pending: ids.slice(1) };
    },
  };
  return { api: api as unknown as ApiClient, calls };
}

test('상세를 열면 사진·메뉴·영업시간이 한 요청(venue-bundle)으로 온다', async () => {
  prepare();
  const { api, calls } = fakeApi({});

  const [photos, menu, hours] = await Promise.all([
    fetchVenuePhotos(api, 'pl_1'),
    fetchPlaceVenueMenu(api, { id: 'pl_1', category: '카페', is_sample: false }),
    fetchOpeningHours(api, 'pl_1'),
  ]);

  assert.deepEqual(calls, ['bundle:pl_1']);
  assert.deepEqual(photos.urls, [PHOTO]);
  assert.deepEqual(photos.thumbs, [THUMB]);
  assert.equal(menu?.menus[0]?.name, '쌀소금빵');
  assert.equal(hours?.source, 'naver_place');

  // 두 번째 진입은 캐시로 답한다(요청 없음).
  const again = await fetchVenuePhotos(api, 'pl_1');
  assert.deepEqual(again.urls, [PHOTO]);
  assert.deepEqual(calls, ['bundle:pl_1']);
});

test('사진이 없다는 사실은 서버가 다 받아 둔(ready) 경우에만 기억한다', async () => {
  prepare();
  const { api, calls } = fakeApi({ bundle: bundle({ venue_photos: null, ready: true, pending: [] }) });
  assert.deepEqual((await fetchVenuePhotos(api, 'pl_2')).urls, []);
  assert.deepEqual((await fetchVenuePhotos(api, 'pl_2')).urls, []);
  assert.deepEqual(calls, ['bundle:pl_2']);

  prepare();
  const notReady = fakeApi({
    bundle: bundle({ venue_photos: null, venue_menu: null, opening_hours: null, ready: false, pending: ['photos'] }),
  });
  await fetchVenuePhotos(notReady.api, 'pl_3');
  await fetchVenuePhotos(notReady.api, 'pl_3');
  // 아직 채우는 중이면 "없음"으로 굳히지 않고 한 번 더 물어본다.
  assert.deepEqual(notReady.calls, ['bundle:pl_3', 'bundle:pl_3']);
});

test('번들 경로가 없는 예전 서버면 개별 요청으로 되돌아간다', async () => {
  prepare();
  const { api, calls } = fakeApi({ failures: 1, legacyPhotos: { venue_photos: null } });
  const photos = await fetchVenuePhotos(api, 'pl_4');
  assert.deepEqual(photos.urls, []);
  assert.deepEqual(calls, ['bundle:pl_4', 'photos:pl_4']);
});

test('지도 선반입은 한 요청으로 여러 곳을 받아 캐시에 담는다', async () => {
  prepare();
  const { api, calls } = fakeApi({});
  const result = await prewarmVenueBundles(api, ['pl_a', 'pl_b', 'pl_c']);
  assert.deepEqual(calls, ['prewarm:pl_a,pl_b,pl_c']);
  assert.deepEqual(result.warmed, ['pl_a']);
  assert.deepEqual(result.pending, ['pl_b', 'pl_c']);
  assert.deepEqual((readVenueInfo<{ urls: string[] }>('photos', 'pl_a') ?? { urls: [] }).urls, [PHOTO]);
});

test('번들 응답을 캐시에 담고, 카드용 400px 썸네일도 함께 둔다', () => {
  prepare();
  const result = applyVenueBundle('pl_5', bundle(), 'https://api.example.com');
  assert.deepEqual(result.photos?.thumbs, [THUMB]);
  assert.equal(result.ready, true);
  assert.deepEqual((readVenueInfo<{ urls: string[] }>('photos', 'pl_5') ?? { urls: [] }).urls, [PHOTO]);
});

test('작은 카드는 400px 썸네일로, 큰 갤러리는 원래 주소로 그린다', () => {
  const base = 'https://api.example.com';
  const compact = placeGalleryUris({
    photos: [], venueUrls: [PHOTO], venueThumbs: [THUMB], baseUrl: base, venueWidth: COMPACT_PHOTO_WIDTH,
  });
  assert.deepEqual(compact, [THUMB]);
  const large = placeGalleryUris({ photos: [], venueUrls: [PHOTO], venueThumbs: [THUMB], baseUrl: base, venueWidth: 800 });
  assert.deepEqual(large, [PHOTO]);
  // 썸네일이 없는 자리는 원래 주소로 그린다.
  const fallback = placeGalleryUris({ photos: [], venueUrls: [PHOTO], venueThumbs: [''], baseUrl: base });
  assert.deepEqual(fallback, [PHOTO]);
});

test('번들 실패(429)는 "없음"으로 굳히지 않고 그대로 알린다', async () => {
  prepare();
  const api = {
    baseUrl: 'https://api.example.com',
    getVenueBundle: async () => { throw new ApiError('너무 많아요', { status: 429, code: 'rate_limited' }); },
  } as unknown as ApiClient;
  await assert.rejects(() => fetchVenueBundle(api, 'pl_6'), (error: unknown) => error instanceof ApiError);
  assert.equal(readVenueInfo('photos', 'pl_6'), null);
});
