import test from 'node:test';
import assert from 'node:assert/strict';

import type { ApiClient } from '../api/client';
import type { MapSymbolResult, VenueBundle } from '../api/types';
import {
  applyVenueBundle, cachedVenueMenu, fetchPlaceVenueMenu, fetchSymbolVenueMenu, menuEligible,
  resetVenueInfoNegatives, symbolMenuKey,
} from '../services/venueInfo';
import { resetVenueInfoCache, setVenueInfoStorage } from '../services/venueInfoCache';

/**
 * 2026-12-13 회귀: 업종·주소가 메뉴 조회를 막지 않는다.
 *
 * 서우 님 제보: "아직도 한정식 백반 이러면서 안 나오는 곳 겁나 많은데?"
 * 지도 이름표로 담은 동네 백반집은 공공데이터 업종이 낯설어 `기타`로 저장되기도 하고, 네이버가
 * 주소를 안 주는 이름표도 있다. 예전에는 그런 가게의 메뉴를 **아예 묻지 않아** 사진은 떠도
 * 메뉴가 늘 비어 보였다. 메뉴는 사진과 같은 `/venue-bundle` 한 요청에 실려 오므로 업종·주소와
 * 상관없이 물어본다.
 */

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

function bundle(): VenueBundle {
  return {
    place_id: 'pl_1',
    venue_photos: null,
    venue_menu: {
      menus: [{ name: '한정식', price: 12000, price_text: '12,000원', description: null, image: null }],
      menu_source: { label: '네이버 플레이스', url: 'https://m.place.naver.com/restaurant/1/home', as_of: '2026-12-01' },
    },
    opening_hours: null,
    photo_path: null,
    attribution: null,
    ready: true,
    pending: [],
  };
}

test('menuEligible: 업종(기타·쇼핑·숙소)과 상관없이 메뉴를 물어본다', () => {
  for (const category of ['맛집', '카페', '술집', '기타', '쇼핑', '숙소']) {
    assert.equal(menuEligible({ category }), true, category);
  }
  assert.equal(menuEligible(null), false);
});

test('기타로 저장된 가게도 사진과 같은 번들 한 요청으로 메뉴를 받아 둔다', async () => {
  prepare();
  const calls: string[] = [];
  const api = {
    baseUrl: 'https://api.example.com',
    getVenueBundle: async (id: string) => { calls.push(`bundle:${id}`); return bundle(); },
  } as unknown as ApiClient;

  const menu = await fetchPlaceVenueMenu(api, { id: 'pl_gita', category: '기타', is_sample: false });
  assert.equal(menu?.menus[0]?.name, '한정식');
  assert.deepEqual(calls, ['bundle:pl_gita']);
  assert.equal(cachedVenueMenu('pl_gita')?.menus.length, 1);
});

test('기기에 사진만 담겨 있어도(예전 앱에서 메뉴를 안 물었던 가게) 메뉴는 한 번 더 받는다', async () => {
  prepare();
  // 예전 앱은 `기타` 업종의 메뉴를 묻지 않아 사진만 담겼다.
  applyVenueBundle('pl_old', {
    place_id: 'pl_old',
    venue_photos: {
      photos: [{ url: 'https://search.pstatic.net/common/?src=a.jpg' }],
      total: 1, source: 'naver_place',
      attribution: { provider: 'naver', display_name: '네이버 플레이스' },
    },
    venue_menu: null,
    opening_hours: null,
    photo_path: null,
    attribution: null,
    ready: false,
    pending: ['menus'],
  });
  const calls: string[] = [];
  const api = {
    baseUrl: 'https://api.example.com',
    getVenueBundle: async (id: string) => { calls.push(`bundle:${id}`); return { ...bundle(), place_id: id }; },
  } as unknown as ApiClient;
  const menu = await fetchPlaceVenueMenu(api, { id: 'pl_old', category: '기타', is_sample: false });
  assert.equal(menu?.menus[0]?.name, '한정식');
  assert.deepEqual(calls, ['bundle:pl_old']);
  // 한 번 담고 나면 다시 묻지 않는다.
  await fetchPlaceVenueMenu(api, { id: 'pl_old', category: '기타', is_sample: false });
  assert.deepEqual(calls, ['bundle:pl_old']);
});

test('주소가 없는 지도 이름표도 이름·좌표로 메뉴를 받는다', async () => {
  prepare();
  const asks: unknown[] = [];
  const tap = { caption: '채반한정식', latitude: 36.351, longitude: 127.386 };
  const api = {
    baseUrl: 'https://api.example.com',
    getMapSymbol: async (passed: unknown, options: unknown) => {
      asks.push({ passed, options });
      return {
        place: { name: '채반한정식', address: '대전 서구 둔산로137번길 32 3층', region: null, category: '맛집', provider_category: '한정식',
          lat: 36.351, lng: 127.386, phone: null, source_url: null, menus: [], menu_source: null },
        saved: null, photo_path: null, attribution: null, venue_menu: bundle().venue_menu,
      } as MapSymbolResult;
    },
  } as unknown as ApiClient;

  const menu = await fetchSymbolVenueMenu(api, { name: '채반한정식', address: '', category: '맛집' }, tap);
  assert.equal(menu?.menus[0]?.price, 12000);
  assert.equal(asks.length, 1);
  assert.equal(cachedVenueMenu(symbolMenuKey(tap, '채반한정식', ''))?.menus.length, 1);
});
