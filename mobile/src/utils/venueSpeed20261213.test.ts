import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMPACT_PHOTO_LIMIT, COMPACT_PHOTO_WIDTH, placeGalleryUris, PLACE_GALLERY_LIMIT } from './placeGallery';
import {
  parseVenueInfo, readVenueInfo, resetVenueInfoCache, serializeVenueInfo, setVenueInfoStorage,
  VENUE_INFO_TTL_MS, venueInfoFresh, writeVenueInfo,
} from '../services/venueInfoCache';

/**
 * 2026-12-13 "사진·메뉴가 늦게 뜬다" 회귀 검사.
 *
 * 서우 님: "핀 한 번 눌렀을 때 쏙핀처럼 사진이 뜨게", "사진도 한 장밖에 안 보임 5장 볼 수 있게",
 * "핀이나 가게 클릭했을 때 0.001초 만에".
 *
 * 1) 작은 카드·펼친 카드·상세가 내 사진 + 매장 사진을 이어 최대 5~6장을 보여 준다.
 * 2) 사진·메뉴·영업시간은 **첫 렌더에서** 메모리 캐시로 꺼내고(기기 저장소에도 남긴다),
 *    백그라운드 프리페치가 목록이 로드되면 미리 받아 둔다.
 * 3) 저장 안 된 이름표도 한 번 본 곳은 캐시에서 바로 뜨고, 처음 본 곳은 사진까지 함께 받는다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const REPO = fileURLToPath(new URL('../../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('사진 목록은 내 사진 → 매장 사진 순서로, 최대 5장(중복 없이)', () => {
  const base = 'https://api.example.com';
  const uris = placeGalleryUris({
    photos: [
      { id: 'p1', url: '/api/photos/p1.jpg', caption: null, width: null, height: null, byte_size: 1, created_at: '' },
      { id: 'p2', url: '/api/photos/p2.jpg', caption: null, width: null, height: null, byte_size: 1, created_at: '' },
    ] as never,
    venueUrls: ['/venue-photos/tok-a', 'https://search.pstatic.net/a.jpg', '/venue-photos/tok-b', '/venue-photos/tok-a'],
    baseUrl: base,
    photoWidth: 300,
    venueWidth: COMPACT_PHOTO_WIDTH,
  });
  assert.deepEqual(uris, [
    `${base}/api/photos/p1.jpg?w=300`,
    `${base}/api/photos/p2.jpg?w=300`,
    `${base}/venue-photos/tok-a/image?w=400`,
    'https://search.pstatic.net/a.jpg',
    `${base}/venue-photos/tok-b/image?w=400`,
  ]);
  assert.equal(uris.length, COMPACT_PHOTO_LIMIT);
  // 구글 사진 경로를 그대로 그리면 그림이 아니라 위젯 HTML 이 온다 — 반드시 /image 로 바꾼다.
  assert.equal(uris.some((uri) => uri.endsWith('/venue-photos/tok-a')), false);
});

test('사진이 6장을 넘어도 갤러리 상한(6장)에서 자른다', () => {
  const uris = placeGalleryUris({
    photos: [],
    venueUrls: Array.from({ length: 9 }, (_, index) => `/venue-photos/t${index}`),
    baseUrl: 'https://api.example.com',
    limit: PLACE_GALLERY_LIMIT,
  });
  assert.equal(uris.length, PLACE_GALLERY_LIMIT);
  assert.equal(PLACE_GALLERY_LIMIT, 6);
});

test('사진·메뉴 7일, 영업시간 12시간 캐시한다', () => {
  const now = Date.now();
  assert.equal(VENUE_INFO_TTL_MS.photos, 7 * 24 * 60 * 60 * 1000);
  assert.equal(VENUE_INFO_TTL_MS.menu, 7 * 24 * 60 * 60 * 1000);
  assert.equal(VENUE_INFO_TTL_MS.hours, 12 * 60 * 60 * 1000);
  assert.equal(venueInfoFresh('photos', now - 6 * 24 * 60 * 60 * 1000, now), true);
  assert.equal(venueInfoFresh('photos', now - 8 * 24 * 60 * 60 * 1000, now), false);
  assert.equal(venueInfoFresh('hours', now - 11 * 60 * 60 * 1000, now), true);
  assert.equal(venueInfoFresh('hours', now - 13 * 60 * 60 * 1000, now), false);
});

test('기기 저장소 JSON: 왕복·만료·버전이 다르면 버린다', () => {
  const now = Date.now();
  const rows = new Map([
    ['photos|pl_1', { at: now, value: { urls: ['https://x/1.jpg'], attribution: null } }],
    ['menu|pl_1', { at: now - 8 * 24 * 60 * 60 * 1000, value: { menus: [] } }],
  ]);
  const parsed = parseVenueInfo(serializeVenueInfo(rows, now), now);
  assert.deepEqual([...parsed.keys()], ['photos|pl_1']);
  assert.deepEqual(parsed.get('photos|pl_1')?.value, { urls: ['https://x/1.jpg'], attribution: null });
  // 형식 버전이 다르면 조용히 비운다.
  assert.equal(parseVenueInfo(JSON.stringify({ version: 0, items: { 'photos|pl_1': { at: now, value: 1 } } }), now).size, 0);
  // 깨진 JSON 도 앱을 멈추지 않는다.
  assert.equal(parseVenueInfo('{not json', now).size, 0);
});

test('메모리 캐시는 담는 즉시 동기적으로 읽힌다(첫 렌더용)', () => {
  resetVenueInfoCache();
  setVenueInfoStorage({ getItem: async () => null, setItem: async () => undefined });
  writeVenueInfo('photos', 'pl_sync', { urls: ['https://x/1.jpg'], attribution: null });
  assert.deepEqual(readVenueInfo('photos', 'pl_sync'), { urls: ['https://x/1.jpg'], attribution: null });
  assert.equal(readVenueInfo('photos', 'pl_other'), null);
  // 없는 id 로는 아무것도 부르지 않는다.
  assert.equal(readVenueInfo('photos', null), null);
  resetVenueInfoCache();
});

test('훅은 첫 렌더에서 캐시를 꺼내고, 없을 때만 서버를 부른다', () => {
  const photos = read('hooks/useVenuePhotos.ts');
  assert.match(photos, /useState<VenuePhotoSet \| null>\(\(\) => \(enabled \? cachedVenuePhotos\(placeId\) : null\)\)/);
  assert.match(photos, /subscribeVenueInfo\(\(\) => \{/);
  assert.match(photos, /fetchVenuePhotos\(api, placeId\)/);

  const menu = read('hooks/useVenueMenu.ts');
  assert.match(menu, /useState<VenueMenu \| null>\(initial\)/);
  assert.match(menu, /cachedVenueMenu\(id\)/);
  assert.match(menu, /fetchPlaceVenueMenu\(api,/);

  const hours = read('components/OpeningHoursBadge.tsx');
  assert.match(hours, /useState<OpeningHours \| null \| undefined>\(\(\) =>\s*placeId \? cachedOpeningHours\(placeId\) : undefined,?\s*\)/);
  assert.match(hours, /fetchOpeningHours\(api, placeId\)/);
  // 예전처럼 이 파일 안의 작은 Map 만 쓰지 않는다(앱을 꺼도 남는 저장소 캐시를 쓴다).
  assert.equal(/const cache = new Map<string, OpeningHours \| null>\(\)/.test(hours), false);
});

test('저장 장소 목록이 로드되면 사진·메뉴·영업시간을 뒤에서 미리 받는다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /scheduleVenueWarmup\(api, basePlaces\.places\)/);

  const warm = read('services/venueWarmup.ts');
  assert.match(warm, /Image\.prefetch\(uri, \{ cachePolicy: 'memory-disk' \}\)/);
  // 2026-12-13: 한 곳씩 세 요청(2.4초 간격) 대신 **한 요청으로 여러 곳**(`venue-bundles`)을 받는다.
  assert.match(warm, /prewarmVenueBundles\(api, batch\.map\(\(place\) => place\.id\)\)/);
  assert.match(warm, /const BATCH_SIZE = 20;/);
  assert.match(warm, /RATE_LIMIT_PAUSE_MS/);
  // 예전 서버(번들 경로 404)일 때만 한 곳씩 받는 길로 되돌아간다.
  assert.match(warm, /fetchVenuePhotos\(api, place\.id\)/);
  assert.match(warm, /fetchPlaceVenueMenu\(api, place\)/);
  assert.match(warm, /fetchOpeningHours\(api, place\.id\)/);
  assert.match(warm, /\.slice\(0, PREFETCH_PHOTO_COUNT\)/);

  const app = readFileSync(path.join(REPO, 'mobile/App.tsx'), 'utf8');
  assert.match(app, /hydrateVenueInfo\(\)/);
});

test('작은 카드는 사진 5장 중 3장을 나란히 보여 주고 나머지는 +N, 누르면 크게 본다', () => {
  const home = read('screens/HomeScreen.tsx');
  const strip = home.slice(home.indexOf('function CompactPhotoStrip'), home.indexOf('function CompactPreviewCard'));
  assert.match(strip, /compactStripPhotos\(uris\)/);
  assert.match(strip, /visible\.map\(/);
  assert.match(strip, /compactShotMore/);
  assert.match(strip, /\+\{hidden\}/);
  assert.match(strip, /<PhotoViewer/);
  assert.match(strip, /onPress=\{\(\) => setViewer\(index\)\}/);

  const card = home.slice(home.indexOf('function CompactPreviewCard'), home.indexOf('function PreviewHeader'));
  assert.match(card, /<CompactPhotoStrip uris=\{shots\} name=\{place\.name\} \/>/);
  assert.match(card, /placeGalleryUris\(\{ photos: place\.photos, venueUrls: venue\.urls/);
  assert.match(card, /const venue = useVenuePhotos\(api, place\.is_sample \? null : place\.id\)/);
  // 사진이 없을 때만 예전의 아이콘 타일을 쓴다.
  assert.match(card, /\{shots\.length \? null : <PeekPlaceImage/);
});

test('저장 안 된 이름표도 사진이 있는 작은 카드로 뜨고, 한 번 본 곳은 캐시에서 바로 뜬다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /\) : symbolPlace && symbol && !previewExpanded \? \(\s*<CompactSymbolCard/);
  assert.match(home, /photoPath=\{symbol\.result\?\.photo_path \?\? null\}/);
  assert.match(home, /venuePhotos=\{symbol\.result\?\.venue_photos \?\? null\}/);
  assert.match(home, /venuePhotoUri\(photoPath, api\.baseUrl, COMPACT_PHOTO_WIDTH\)/);
  // 한 번 본 이름표는 캐시에서 바로 그리고, 결과는 10분 담아 둔다.
  assert.match(home, /const cached = readSymbolResult\(tap\);\s*setSymbol\(cached \? \{ tap, result: cached \} : \{ tap \}\);/);
  assert.match(home, /api\.getMapSymbol\(symbolTap, \{ includePhoto: true, signal: controller\.signal \}\)/);
  assert.match(home, /writeSymbolResult\(symbolTap, result\)/);
  const cache = read('services/symbolResultCache.ts');
  assert.match(cache, /SYMBOL_RESULT_TTL_MS = 10 \* 60 \* 1000/);
});

test('펼친 카드·상세도 내 사진을 매장 사진 앞에 이어 5~6장을 넘겨 본다', () => {
  const venuePhoto = read('components/VenuePhoto.tsx');
  assert.match(venuePhoto, /extraUris\?: string\[\]/);
  assert.match(venuePhoto, /const galleryShots = \(\(\) => \{/);
  assert.match(venuePhoto, /for \(const uri of \[\.\.\.\(extraUris \?\? \[\]\), \.\.\.venueUris\]\)/);
  assert.match(venuePhoto, /credit=\{Boolean\(galleryShots\.attribution\)\}/);
  assert.match(venuePhoto, /fetchVenuePhotos\(api, placeId\)/);

  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /extraUris=\{heroExtraUris\}/);
});

test('서버는 한 장소의 사진·메뉴·영업시간을 한 번의 네이버 조회로 채운다', () => {
  const main = readFileSync(path.join(REPO, 'app/main.py'), 'utf8');
  // 세 엔드포인트 모두 같은 `_naver_venue`(장소 1회 조회 + 구역별 DB 캐시)를 쓴다.
  const photos = main.slice(main.indexOf('def _venue_photos'), main.indexOf('def get_venue_photos'));
  const menu = main.slice(main.indexOf('def _live_venue_menu'), main.indexOf('def get_venue_menu'));
  const hours = main.slice(main.indexOf('@app.get("/api/places/{place_id}/opening-hours")'), main.indexOf('@app.post("/api/places/hours")'));
  assert.match(photos, /_naver_venue\(place, owner_id\)/);
  assert.match(menu, /_naver_venue\(place, owner_id\)/);
  assert.match(hours, /_naver_venue\(place, ctx\.owner_id\)/);
  // 네이버 사진은 최대 6장까지 담는다(앱 카드 5장 + 여유).
  const naver = readFileSync(path.join(REPO, 'app/services/naver_place.py'), 'utf8');
  assert.match(naver, /PHOTO_LIMIT = 6/);
});
