import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COMPACT_PHOTO_LIMIT, COMPACT_PHOTO_VISIBLE, COMPACT_PHOTO_WIDTH, compactStripPhotos, placeGalleryUris,
} from './placeGallery';

/**
 * 2026-12-20 서우 님: "그리고 접은카드에서도 사진이 여러장보이게끔해줘".
 *
 * 1) 지도 핀을 누르면 처음 뜨는 접힌 카드(CompactPreviewCard)가 사진을 **한 번에 여러 장**
 *    보여 준다: 카드 폭에 맞춘 칸으로 앞의 3장을 나란히, 나머지는 마지막 칸의 `+N` 배지.
 *    (예전에는 104px 사진을 가로 스크롤 안에 넣어 카드를 넘기는 좌우 스와이프와 싸웠다.)
 * 2) 저장 안 된 지도 이름표(CompactSymbolCard)는 사진이 한 장뿐이었다 — 서버가 사진 목록을
 *    함께 주도록 하고(없으면 예전 한 장 경로로 폴백), 펼친 이름표 카드도 그 목록을 넘겨 본다.
 * 3) 사진 1장이면 1장만, 0장이면 기존 아이콘 폴백 그대로.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const REPO = fileURLToPath(new URL('../../..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('접힌 카드 사진 줄은 5장까지 중 앞 3장을 보여 주고 나머지를 +N으로 센다', () => {
  assert.equal(COMPACT_PHOTO_VISIBLE, 3);
  assert.equal(COMPACT_PHOTO_LIMIT, 5);
  // 0장
  assert.deepEqual(compactStripPhotos([]), { visible: [], hidden: 0, shots: [] });
  // 1장 — 1장만 깔끔하게
  assert.deepEqual(compactStripPhotos(['a']), { visible: ['a'], hidden: 0, shots: ['a'] });
  // 2장 — 2장이 그대로 보인다
  assert.deepEqual(compactStripPhotos(['a', 'b']), { visible: ['a', 'b'], hidden: 0, shots: ['a', 'b'] });
  // 3장 — 3장 모두 보이고 배지 없음
  assert.deepEqual(compactStripPhotos(['a', 'b', 'c']), { visible: ['a', 'b', 'c'], hidden: 0, shots: ['a', 'b', 'c'] });
  // 5장 — 3장 + +2 배지, 보기에는 5장 전체가 남는다
  const five = compactStripPhotos(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(five.visible, ['a', 'b', 'c']);
  assert.equal(five.hidden, 2);
  assert.equal(five.shots.length, 5);
  // 6장 이상은 5장 상한에서 자른다
  const many = compactStripPhotos(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.equal(many.shots.length, COMPACT_PHOTO_LIMIT);
  assert.equal(many.hidden, 2);
});

test('저장 안 된 이름표도 서버가 준 매장 사진 목록(최대 5장)을 접힌 카드에 그대로 쓴다', () => {
  const base = 'https://api.example.com';
  // 서버 `_venue_photos` 와 같은 모양: 네이버는 절대 썸네일, 구글은 서명 경로.
  const uris = placeGalleryUris({
    photos: [],
    venueUrls: [
      'https://search.pstatic.net/common/?src=http%3A%2F%2Fa.jpg',
      'https://search.pstatic.net/common/?src=http%3A%2F%2Fb.jpg',
      '/venue-photos/tok-c',
      '/venue-photos/tok-d',
      'https://search.pstatic.net/common/?src=http%3A%2F%2Fe.jpg',
      'https://search.pstatic.net/common/?src=http%3A%2F%2Ff.jpg',
    ],
    baseUrl: base,
    venueWidth: COMPACT_PHOTO_WIDTH,
    limit: COMPACT_PHOTO_LIMIT,
  });
  assert.equal(uris.length, 5);
  assert.equal(uris[0], 'https://search.pstatic.net/common/?src=http%3A%2F%2Fa.jpg');
  assert.equal(uris[2], `${base}/venue-photos/tok-c/image?w=400`);
  const strip = compactStripPhotos(uris);
  assert.equal(strip.visible.length, 3);
  assert.equal(strip.hidden, 2);
});

test('접힌 카드 사진은 가로 스크롤 없이 카드 폭을 채우는 3칸이고, 누르면 전체 사진 보기로 간다', () => {
  const home = read('screens/HomeScreen.tsx');
  const strip = home.slice(home.indexOf('function CompactPhotoStrip'), home.indexOf('function CompactPreviewCard'));
  // 예전 가로 ScrollView 는 카드를 넘기는 좌우 스와이프(pager)와 싸우고 나머지 사진은 숨겨졌다.
  assert.equal(/ScrollView/.test(strip), false, '접힌 사진 줄에 가로 ScrollView 가 남아 있다');
  assert.match(strip, /compactStripPhotos\(uris\)/);
  assert.match(strip, /visible\.map\(/);
  assert.match(strip, /\+\{hidden\}/);
  assert.match(strip, /<PhotoViewer/);
  // 사진 보기에는 3장 뒤의 사진까지 모두 넘겨 본다.
  assert.match(strip, /shots\.map\(\(uri, index\) => \(\{ id: `pin-\$\{index\}`, uri, caption: name \}\)\)/);
  // 카드 폭을 꽉 채우는 flex 칸 3개(사진 1장이면 1장이 꽉 차게). 2026-12-20 시안: 높이 120px.
  assert.match(home, /compactStrip: \{ flexDirection: 'row', gap: 8 \}/);
  assert.match(home, /compactShotSlot: \{ flex: 1, height: 120, minWidth: 0 \}/);
  assert.match(home, /compactShotMore:/);
});

test('저장한 장소 접힌 카드는 내 사진 + 매장 사진을 합쳐 다중 사진으로 보여 준다', () => {
  const home = read('screens/HomeScreen.tsx');
  const card = home.slice(home.indexOf('function CompactPreviewCard'), home.indexOf('function PreviewHeader'));
  assert.match(card, /<CompactPhotoStrip uris=\{shots\} name=\{place\.name\} \/>/);
  assert.match(card, /placeGalleryUris\(\{ photos: place\.photos, venueUrls: venue\.urls/);
  assert.match(card, /limit: COMPACT_PHOTO_LIMIT \}\)/);
  // 사진이 0장일 때만 예전 아이콘 타일 폴백.
  assert.match(card, /\{shots\.length \? null : <PeekPlaceImage place=\{place\} baseUrl=\{api\.baseUrl\} size=\{56\} \/>\}/);
});

test('지도 이름표(저장 안 된 곳) 접힌 카드·펼친 카드도 사진 여러 장을 쓴다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /\n\s*venuePhotos=\{symbol\.result\?\.venue_photos \?\? null\}/);
  assert.match(home, /<MapSymbolCard api=\{api\} place=\{symbolPlace\} tap=\{symbol\.tap\} result=\{symbol\.result \?\? null\} \/>/);

  const compact = home.slice(home.indexOf('function CompactSymbolCard'), home.indexOf('function CompactSymbolActions'));
  // 서버가 준 사진 목록이 있으면 먼저 쓰고, 없으면 예전 한 장 경로로 폴백한다.
  assert.match(compact, /const venueUrls = \(venuePhotos\?\.photos \?\? \[\]\)\.map\(\(photo\) => photo\.url\)/);
  assert.match(compact, /placeGalleryUris\(\{ photos: \[\], venueUrls, baseUrl: api\.baseUrl,/);
  assert.match(compact, /venuePhotoUri\(photoPath, api\.baseUrl, COMPACT_PHOTO_WIDTH\)/);

  const expanded = home.slice(home.indexOf('function MapSymbolCard'), home.indexOf('function PinPreviewCard'));
  assert.match(expanded, /<VenuePhoto api=\{api\} symbol=\{tap\} place=\{place\} gallery galleryUris=\{galleryUris\}/);
  assert.match(expanded, /galleryAttribution=\{result\?\.venue_photos\?\.attribution \?\? result\?\.attribution \?\? null\}/);

  const types = read('api/types.ts');
  assert.match(types, /interface MapSymbolResult[\s\S]*?venue_photos\?: VenuePhotos \| null/);

  const venuePhoto = read('components/VenuePhoto.tsx');
  assert.match(venuePhoto, /galleryUris\?: string\[\] \| null/);
  assert.match(venuePhoto, /if \(providedGallery && galleryUris\) \{\s*return \{ key, uris: \[\.\.\.galleryUris\], attribution: galleryAttribution \?\? null \};/);
  // 주소를 직접 받은 갤러리는 한 장 요청을 겹쳐 보내지 않는다.
  assert.match(venuePhoto, /if \(\(gallery && placeId\) \|\| providedGallery\) return undefined;/);
});

test('서버 map-symbol 은 사진을 요청하면 매장 사진 목록(venue_photos)을 함께 내려 준다', () => {
  const main = readFileSync(path.join(REPO, 'app/main.py'), 'utf8');
  const endpoint = main.slice(main.indexOf('def get_map_symbol('), main.indexOf('def save_map_symbol('));
  assert.match(endpoint, /venue_photos = _venue_photos\(data, ctx\.owner_id\)/);
  assert.match(endpoint, /result\["venue_photos"\] = venue_photos/);
  // 사진 목록의 첫 장을 예전 앱이 쓰는 photo_path 로도 그대로 준다(구글 경로 중복 조회 없음).
  assert.match(endpoint, /first_url = venue_photos\["photos"\]\[0\]\.get\("url"\)/);
  assert.match(endpoint, /photo_path = _naver_photo_path\(data, ctx\.owner_id\) or first_url/);
  assert.match(endpoint, /photo_path = first_url/);
});

test('접힌 저장 전 카드는 사진·장소 정보·저장 버튼 사이에 12pt를 둔다', () => {
  const home = read('screens/HomeScreen.tsx');
  const card = home.slice(home.indexOf('function CompactSymbolCard'), home.indexOf('function CompactSymbolActions'));
  assert.match(card, /<View style=\{styles\.compactSymbolCard\}>\s*<CompactPhotoStrip[\s\S]*?<View style=\{styles\.compactRow\}>/);
  assert.match(card, /style=\{styles\.compactBody\}[\s\S]*?styles\.compactName[\s\S]*?styles\.compactMeta[\s\S]*?styles\.compactAddress[\s\S]*?<\/PressableScale>[\s\S]*?<CompactSymbolActions/);
  assert.match(home, /compactSymbolCard: \{ gap: spacing\.md \}/);
  assert.match(read('theme/tokens.ts'), /export const spacing = \{[^}]*\bmd: 12,/);
  assert.match(home, /compactActionBlock: \{ gap: spacing\.xs \}/);
  assert.match(home, /compactCard: \{ gap: spacing\.xs \}/, '이미 저장한 카드의 간격은 그대로 둔다');
});
