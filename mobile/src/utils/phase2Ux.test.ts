import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Place } from '../api/types';
import {
  clearRecentActivity,
  readRecentPlaces,
  readRecentSearches,
  RECENT_PLACE_LIMIT,
  RECENT_SEARCH_LIMIT,
  rememberPlaceViewed,
  rememberSearch,
  pushSearchTerm,
} from '../services/recentActivity';
import {
  parseCamera,
  parseViewState,
  readViewState,
  resetViewStateWrites,
  writeViewState,
  VIEW_STATE_VERSION,
} from '../services/viewState';
import {
  avoidQuietHours,
  nextFridayEvening,
  nextSaturdayEleven,
  planSmartReminders,
  staleUnvisitedPlaces,
} from '../services/smartReminder';
import { sortPlaces } from './nearSort';
import { decideSave } from './saveFlow';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    async getItem(key: string) { return map.get(key) ?? null; },
    async setItem(key: string, value: string) { map.set(key, value); },
    async removeItem(key: string) { map.delete(key); },
  };
}

function place(overrides: Partial<Place>): Place {
  return {
    id: overrides.id ?? 'pl_a',
    canonical_place_key: null,
    name: overrides.name ?? '성수 카페',
    region: '성수동',
    address: null,
    category: '카페',
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat: 37.54,
    lng: 127.05,
    coord_accuracy: 'manual',
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: '2026-11-01T10:00:00+09:00',
    updated_at: '2026-11-01T10:00:00+09:00',
    has_coords: true,
    coord_label: '37.5400, 127.0500',
    ...overrides,
  } as Place;
}

// --------------------------------------------------------------------------- //
// #5 최근 검색·최근 본 장소
// --------------------------------------------------------------------------- //
test('#5 최근 검색어: 같은 말은 앞으로, 최대 5개, 한 글자는 저장하지 않는다', async () => {
  assert.equal(RECENT_SEARCH_LIMIT, 5);
  assert.deepEqual(pushSearchTerm(['성수 카페'], '  성수   카페 '), ['성수 카페']);
  assert.deepEqual(pushSearchTerm(['가나', '다라'], '마바'), ['마바', '가나', '다라']);
  assert.deepEqual(pushSearchTerm([], 'x'), [], '한 글자는 기록하지 않는다');

  const storage = memoryStorage();
  for (const term of ['성수', '연남', '익선', '한남', '망원', '을지로']) {
    await rememberSearch(storage, 'https://api.test', 'us_1', term);
  }
  const saved = await readRecentSearches(storage, 'https://api.test', 'us_1');
  assert.deepEqual(saved, ['을지로', '망원', '한남', '익선', '연남']);
  // 다른 계정에는 보이지 않는다.
  assert.deepEqual(await readRecentSearches(storage, 'https://api.test', 'us_2'), []);
});

test('#5 최근 본 장소: 마지막에 본 곳이 맨 앞, 같은 곳은 한 번만, 최대 5곳', async () => {
  const storage = memoryStorage();
  for (let index = 0; index < RECENT_PLACE_LIMIT + 2; index += 1) {
    await rememberPlaceViewed(storage, 'https://api.test', 'us_1', {
      id: `pl_${index}`, name: `가게 ${index}`, region: '성수동', category: '카페', lat: 37.5, lng: 127,
    }, `2026-12-0${(index % 9) + 1}T10:00:00+09:00`);
  }
  await rememberPlaceViewed(storage, 'https://api.test', 'us_1', {
    id: 'pl_3', name: '다시 본 가게', region: '성수동', category: '카페', lat: 37.5, lng: 127,
  }, '2026-12-06T10:00:00+09:00');
  const list = await readRecentPlaces(storage, 'https://api.test', 'us_1');
  assert.equal(list.length, RECENT_PLACE_LIMIT);
  assert.equal(list[0]?.id, 'pl_3');
  assert.equal(new Set(list.map((item) => item.id)).size, list.length);

  await clearRecentActivity(storage, 'https://api.test', 'us_1');
  assert.deepEqual(await readRecentPlaces(storage, 'https://api.test', 'us_1'), []);
});

// --------------------------------------------------------------------------- //
// #16 마지막 화면 상태
// --------------------------------------------------------------------------- //
test('#16 마지막 탭·지도·필터를 계정별로 되살리고, 깨진 값은 버린다', async () => {
  const storage = memoryStorage();
  const camera = { latitude: 37.5445, longitude: 127.0557, zoom: 15 };
  await writeViewState(storage, 'https://api.test', 'us_1', {
    tab: 'saved', camera: camera as never, status: 'before', category: '카페', tag: '데이트', sort: 'rating',
  }, { force: true });
  const restored = await readViewState(storage, 'https://api.test', 'us_1');
  assert.equal(restored?.tab, 'saved');
  assert.equal(restored?.camera?.latitude, 37.5445);
  assert.equal(restored?.sort, 'rating');
  assert.equal(restored?.tag, '데이트');
  // 다른 계정은 자기 것만.
  assert.equal(await readViewState(storage, 'https://api.test', 'us_2'), null);

  const raw = storage.map.get('pinmap.viewState.v1:https://api.test:us_1') ?? '';
  assert.match(raw, new RegExp(`"version":${VIEW_STATE_VERSION}`));
  storage.map.set('pinmap.viewState.v1:https://api.test:us_1', JSON.stringify({
    version: VIEW_STATE_VERSION, owner: 'us_1', tab: 'nope', camera: { latitude: 999, longitude: 0 },
    status: 'weird', category: 'weird', tag: 7, sort: 'weird', savedAt: new Date().toISOString(),
  }));
  const fallback = await readViewState(storage, 'https://api.test', 'us_1');
  assert.equal(fallback?.tab, 'home');
  assert.equal(fallback?.camera, null);
  assert.equal(fallback?.status, null);
  assert.equal(fallback?.sort, 'recent');

  // 14일이 지난 상태는 되살리지 않는다.
  const old = JSON.stringify({
    version: VIEW_STATE_VERSION, owner: 'us_1', tab: 'saved', camera: null, status: null,
    category: null, tag: null, sort: 'recent', savedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(parseViewState(old, 'us_1'), null);
  assert.equal(parseCamera({ latitude: 37, longitude: 127, zoom: 99 })?.zoom, 21);
  resetViewStateWrites();
});

test('#16 상태 저장은 2초에 한 번만 쓴다(지도 드래그 중 수십 번 쓰지 않게)', async () => {
  const storage = memoryStorage();
  resetViewStateWrites();
  const state = { tab: 'home' as const, camera: null, status: null, category: null, tag: null, sort: 'recent' as const };
  await writeViewState(storage, 'https://api.test', 'us_throttle', state);
  const first = storage.map.get('pinmap.viewState.v1:https://api.test:us_throttle');
  await writeViewState(storage, 'https://api.test', 'us_throttle', { ...state, tab: 'saved', sort: 'name' });
  assert.equal(storage.map.get('pinmap.viewState.v1:https://api.test:us_throttle'), first);
  await writeViewState(storage, 'https://api.test', 'us_throttle', { ...state, tab: 'saved' }, { force: true });
  assert.match(storage.map.get('pinmap.viewState.v1:https://api.test:us_throttle') ?? '', /"tab":"saved"/);
});

// --------------------------------------------------------------------------- //
// #51 스마트 리마인더
// --------------------------------------------------------------------------- //
test('#51 2주 넘게 안 간 곳만 고르고, 시드·방문한 곳·좌표 없는 곳은 뺀다', () => {
  const now = new Date('2026-12-06T15:00:00+09:00');
  const stale = staleUnvisitedPlaces([
    place({ id: 'old', created_at: '2026-11-01T10:00:00+09:00' }),
    place({ id: 'fresh', created_at: '2026-12-01T10:00:00+09:00' }),
    place({ id: 'visited', created_at: '2026-10-01T10:00:00+09:00', visited: true } as never),
    place({ id: 'sample', created_at: '2026-10-01T10:00:00+09:00', is_sample: true }),
    place({ id: 'nocoord', created_at: '2026-10-01T10:00:00+09:00', lat: null, lng: null, has_coords: false }),
  ], now);
  assert.deepEqual(stale.map((item) => item.id), ['old']);
});

test('#51 금요일 저녁·토요일 11시·파티 D-1을 예약하고, 조용한 시간은 9시로 미룬다', () => {
  const now = new Date('2026-12-06T15:00:00+09:00'); // 일요일
  assert.equal(nextFridayEvening(now).getDate(), 11);
  assert.equal(nextSaturdayEleven(now).getDate(), 12);
  assert.equal(nextSaturdayEleven(now).getHours(), 11);

  const quiet = avoidQuietHours(new Date('2026-12-07T23:10:00+09:00'), {
    enabled: true, quietStartMinute: 22 * 60, quietEndMinute: 9 * 60,
  });
  assert.equal(quiet.getDate(), 8);
  assert.equal(quiet.getHours(), 9);

  const plans = planSmartReminders({
    places: [place({ id: 'old', created_at: '2026-11-01T10:00:00+09:00' })],
    parties: [{ code: 'k7m2q9', title: '금요일 모임', meet_date: '2026-12-09' }],
    now,
  });
  // 가까운 시각 순으로: 파티 D-1(9일 09:00) → 금요일 저녁(11일) → 토요일(12일).
  assert.deepEqual(plans.map((plan) => plan.kind), ['party', 'weekend', 'unvisited']);
  const unvisitedPlan = plans.find((plan) => plan.kind === 'unvisited');
  assert.match(unvisitedPlan?.url ?? '', /pinmap:\/\/p\/old/);
  const partyPlan = plans.find((plan) => plan.kind === 'party');
  assert.equal(partyPlan?.triggerAt.getDate(), 8);
  assert.equal(partyPlan?.triggerAt.getHours(), 9);

  // 이미 예약한 키는 다시 만들지 않는다.
  const again = planSmartReminders({
    places: [place({ id: 'old', created_at: '2026-11-01T10:00:00+09:00' })],
    now,
    sentKeys: [unvisitedPlan!.key],
  });
  assert.ok(!again.some((plan) => plan.kind === 'unvisited'));

  assert.deepEqual(planSmartReminders({ places: [place({})], now, settings: { enabled: false } }), []);
  assert.equal(planSmartReminders({ places: [], now }).length, 0);
});

// --------------------------------------------------------------------------- //
// #46 정렬 · #8 위치 없이 저장
// --------------------------------------------------------------------------- //
test('#46 정렬: 최신·이름·별점·거리 네 가지', () => {
  const places = [
    place({ id: 'b', name: '나 가게', rating: 3, created_at: '2026-12-01T00:00:00+09:00', lat: 37.6, lng: 127.1 }),
    place({ id: 'a', name: '가 가게', rating: 5, created_at: '2026-12-03T00:00:00+09:00', lat: 37.5, lng: 127.05 }),
    place({ id: 'c', name: '다 가게', rating: 4, created_at: '2026-12-02T00:00:00+09:00', lat: 37.7, lng: 127.2 }),
  ];
  assert.deepEqual(sortPlaces(places, 'recent', null).map((item) => item.id), ['a', 'c', 'b']);
  assert.deepEqual(sortPlaces(places, 'rating', null).map((item) => item.id), ['a', 'c', 'b']);
  assert.deepEqual(sortPlaces(places, 'name', null).map((item) => item.id), ['a', 'b', 'c']);
  assert.deepEqual(sortPlaces(places, 'near', { lat: 37.5, lng: 127.05 }).map((item) => item.id), ['a', 'b', 'c']);
});

test('#8 위치 없이 저장: 명시적으로 고른 경우에만 통과하고, 잘못된 좌표는 막는다', () => {
  const base = { name: '친구 집', latText: '', lngText: '', duplicate: null, allowDuplicate: false };
  assert.equal(decideSave(base).kind, 'blocked');
  assert.deepEqual(decideSave({ ...base, allowNoLocation: true }), { kind: 'ready', locationless: true });
  assert.equal(decideSave({ ...base, latText: '999', lngText: '127', allowNoLocation: true }).kind, 'blocked');
  assert.equal(decideSave({ ...base, latText: '37.5', lngText: '', allowNoLocation: true }).kind, 'blocked');
  assert.deepEqual(decideSave({ ...base, latText: '37.5', lngText: '127' }), { kind: 'ready', locationless: false });
});

// --------------------------------------------------------------------------- //
// 화면 연결 구조
// --------------------------------------------------------------------------- //
test('#5·#6·#8·#9·#11·#16·#27·#44·#45·#46·#47·#51 이 실제 화면에 붙어 있다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /readRecentSearches/);
  assert.match(home, /최근 검색/);
  assert.match(home, /countPlacesInBounds/);
  assert.match(home, /이 지역/);
  assert.match(home, /placeOpeningHours/);
  assert.match(home, /지금 영업 중/);
  assert.match(home, /chipCounts\.regions/);
  assert.match(home, /chipCounts\.subs/);
  assert.match(home, /SortSheet/);
  assert.match(home, /SelectionBar/);
  assert.match(home, /batchDeletePlaces/);
  assert.match(home, /InviteCard/);
  assert.match(home, /NearbySavedSheet/);
  assert.match(home, /CustomPinSheet/);
  assert.match(home, /staleUnvisitedPlaces/);

  const map = read('components/PlaceMap.tsx');
  assert.match(map, /onRegionIdle/);
  assert.match(map, /onPickPoint/);

  const app = read('../App.tsx');
  assert.match(app, /readViewState/);
  assert.match(app, /writeViewState/);
  assert.match(app, /refreshSmartReminders/);
  assert.match(app, /<AppDialog/);

  const share = read('screens/ShareConfirmScreen.tsx');
  assert.ok(!share.includes('listPlaces({ limit: 500 })'), '저장 전에 500곳을 내려받으면 안 된다(#9)');
  assert.match(share, /knownPlaces/);
  assert.match(share, /위치 없이 일단 저장/);

  const saveFlow = read('utils/saveFlow.ts');
  assert.match(saveFlow, /allowNoLocation/);
});

test('#36 시스템 알림창은 앱 안 카드로 모으고, 남은 Alert 는 폴백뿐이다', () => {
  const files = [
    'components/NearbyDiscoveryCard.tsx', 'components/PlaceMap.tsx', 'screens/SharedMapScreen.tsx',
    'screens/AccountScreen.tsx', 'screens/HomeScreen.tsx', 'screens/PlaceDetailScreen.tsx',
  ];
  const offenders = files.filter((file) => read(file).includes('Alert.alert('));
  assert.deepEqual(offenders.filter((file) => !['screens/SharedMapScreen.tsx', 'screens/PlaceDetailScreen.tsx'].includes(file)), []);
  // 남은 두 곳은 AppDialog 호스트가 없을 때만 쓰는 폴백이다.
  assert.match(read('screens/SharedMapScreen.tsx'), /requestInAppChoice\(/);
  assert.match(read('screens/PlaceDetailScreen.tsx'), /requestInAppChoice\(/);
  assert.match(read('utils/confirmAction.ts'), /requestInAppConfirm/);
  assert.match(read('components/AppDialog.tsx'), /subscribeConfirm/);
});

test('#35 글래스 면은 블러 없이 여러 겹(광택·윗선·그늘)으로 깊이를 준다', () => {
  const glass = read('components/GlassSurface.tsx');
  assert.match(glass, /GLASS_SHEEN_OPACITY/);
  assert.match(glass, /GLASS_SHADE_OPACITY/);
  assert.match(glass, /topLine/);
  assert.match(glass, /shade/);
  // 네이티브 모듈(BlurView)을 새로 들이지 않는다(Expo Go 에서 그대로 동작).
  assert.ok(!glass.includes("from 'expo-blur'"));
});
