import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  VENUE_PHOTO_FRAME_WIDTH,
  VENUE_PHOTO_VIEWER_WIDTH,
  venueGalleryUris,
  venuePhotoUri,
  venueSinglePhotoSource,
  venuePhotoViewerUri,
  venueViewerPhotos,
} from './venuePhotoGallery';

/**
 * 매장 사진 갤러리·확대 보기 검사(2026-12-12).
 *
 * 서우 님: "사진 눌렀을 때 크게 확대해서 보기", "지도에서 펼친 카드에서도 여러 장".
 * 서버가 주는 구글 사진 경로(`/venue-photos/{token}`)는 그림이 아니라 위젯 HTML 이라
 * `/image?w=` 를 붙여야 그림이 온다. 카드에서 800px 로 보고, 눌러서 크게 볼 때는 1600px.
 */

const BASE = 'https://pinmap-api.onrender.com';
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(`${SRC}${relative}`, 'utf8');
}

test('구글 사진 경로에는 이미지 경로를 붙인다', () => {
  assert.equal(
    venuePhotoUri('/venue-photos/abc123', BASE),
    `${BASE}/venue-photos/abc123/image?w=${VENUE_PHOTO_FRAME_WIDTH}`,
  );
  // 이미 이미지 경로면 그대로 둔다.
  assert.equal(venuePhotoUri('/venue-photos/abc123/image', BASE), `${BASE}/venue-photos/abc123/image`);
  // 절대 주소(네이버 썸네일)는 손대지 않는다.
  const naver = 'https://search.pstatic.net/common/?src=https%3A%2F%2Fldb-phinf.pstatic.net%2Fa.jpg&type=f160_160';
  assert.equal(venuePhotoUri(naver, BASE), naver);
  // 빈 값은 그리지 않는다.
  assert.equal(venuePhotoUri('   ', BASE), null);
  assert.equal(venuePhotoUri(null, BASE), null);
});

test('갤러리 목록은 빈 값·중복을 버리고 순서를 지킨다', () => {
  const uris = venueGalleryUris(
    ['/venue-photos/tok', '', null, '/venue-photos/tok', 'https://search.pstatic.net/x.jpg'],
    BASE,
  );
  assert.deepEqual(uris, [`${BASE}/venue-photos/tok/image?w=800`, 'https://search.pstatic.net/x.jpg']);
  assert.deepEqual(venueGalleryUris(null, BASE), []);
  assert.deepEqual(venueGalleryUris([], BASE), []);
});

test('확대 보기 주소는 같은 사진을 1600px 로 키운다', () => {
  assert.equal(
    venuePhotoViewerUri(`${BASE}/venue-photos/tok/image?w=800`),
    `${BASE}/venue-photos/tok/image?w=${VENUE_PHOTO_VIEWER_WIDTH}`,
  );
  assert.equal(
    venuePhotoViewerUri(`${BASE}/venue-photos/tok/image`),
    `${BASE}/venue-photos/tok/image?w=${VENUE_PHOTO_VIEWER_WIDTH}`,
  );
  // 네이버 썸네일은 우리가 줄여 주는 사진이 아니다 — 주소 그대로.
  const naver = 'https://search.pstatic.net/x.jpg';
  assert.equal(venuePhotoViewerUri(naver), naver);
});

test('전체화면 사진 보기 항목은 매장 이름을 캡션으로 쓴다', () => {
  const photos = venueViewerPhotos([`${BASE}/venue-photos/tok/image?w=800`, 'https://search.pstatic.net/x.jpg'], ' 성심당 ');
  assert.equal(photos.length, 2);
  assert.equal(photos[0]?.id, 'venue-0');
  assert.equal(photos[0]?.caption, '성심당');
  assert.ok(photos[0]?.uri.includes('w=1600'));
  assert.equal(venueViewerPhotos([], '성심당').length, 0);
});

test('VenuePhoto 갤러리·단건 사진을 누르면 전체화면 사진 보기가 열린다', () => {
  const venuePhoto = read('/components/VenuePhoto.tsx');
  // 갤러리와 단건 모두 PhotoViewer 로 연결한다.
  assert.match(venuePhoto, /import \{ PhotoViewer, type ViewerPhoto \} from '\.\/PhotoViewer'/);
  assert.match(venuePhoto, /<PhotoViewer/);
  // 갤러리 사진 하나하나가 누를 수 있는 버튼이다.
  assert.match(venuePhoto, /accessibilityLabel=\{name \? `\$\{name\} 매장 사진 \$\{position \+ 1\}\/\$\{uris\.length\}, 크게 보기`/);
  assert.match(venuePhoto, /onPress=\{\(\) => onPress\(position\)\}/);
  // 단건 사진도 크게 보기로 연다.
  assert.match(venuePhoto, /accessibilityLabel=\{place\?\.name \? `\$\{place\.name\} 매장 사진, 크게 보기` : '매장 사진, 크게 보기'\}/);
  // 출처 줄은 사진 프레임 밖에 그대로 있어, 누르면 출처 링크가 열린다(사진 보기가 가로채지 않는다).
  assert.match(venuePhoto, /if \(creditUrl\) void Linking\.openURL\(creditUrl\)/);
  // 가로 넘김과 시트 세로 드래그가 싸우지 않게 방향 잠금·중첩 스크롤을 켠다.
  assert.match(venuePhoto, /horizontal\s+pagingEnabled/);
  assert.match(venuePhoto, /directionalLockEnabled/);
  assert.match(venuePhoto, /nestedScrollEnabled/);
});

test('상세 화면과 지도에서 펼친 카드 모두 여러 장 갤러리를 쓴다', () => {
  const detail = read('/screens/PlaceDetailScreen.tsx');
  assert.match(detail, /<VenuePhoto[^>]*placeId=\{place\.id\} gallery/);

  const home = read('/screens/HomeScreen.tsx');
  const card = home.slice(home.indexOf('function PinPreviewCard'), home.indexOf('const makeStyles'));
  // 2026-12-13: 펼친 카드도 내 사진(extraUris)을 매장 사진 앞에 이어 5~6장을 넘겨 본다.
  assert.match(card, /<VenuePhoto key=\{place\.id\} api=\{api\} placeId=\{place\.id\} gallery extraUris=\{ownPhotos\}/);
});

test('저장 전 펼친 카드는 작은 카드와 같은 사진 주소를 쓴다', () => {
  const w = 320;
  const direct = 'https://photo.example.org/a.jpg?sig=kept';
  for (const input of [direct, '/venue-photos/demo', '/venue-photos/demo/image?w=240']) {
    const small = venuePhotoUri(input, BASE, w);
    assert.equal(venueSinglePhotoSource(input, BASE, w)?.uri, small);
  }
  assert.deepEqual(venueSinglePhotoSource(direct, BASE, w), { uri: direct, widgetUri: null });
  assert.deepEqual(venueSinglePhotoSource('/venue-photos/demo', BASE, w), {
    uri: BASE + '/venue-photos/demo/image?w=320', widgetUri: BASE + '/venue-photos/demo',
  });
  assert.equal(venueSinglePhotoSource(null, BASE, w), null);
  assert.equal(venueSinglePhotoSource('https://photo.example.org/venue-photos/x/image', BASE, w)?.widgetUri, null);
});

test('펼칠 때 같은 지도 선택의 응답과 사진 출처를 넘기고 중복 조회하지 않는다', () => {
  const home = read('/screens/HomeScreen.tsx');
  const venue = read('/components/VenuePhoto.tsx');
  assert.match(home, /MapSymbolCard api=\{api\} place=\{symbolPlace\} tap=\{symbol\.tap\} result=\{symbol\.result\}/);
  assert.match(home, /prefetched=\{result \? \{ path: result\.photo_path \?\? null, attribution: result\.attribution \?\? null, width: COMPACT_PHOTO_WIDTH \}/);
  assert.match(venue, /\|\| hasPrefetched\) return undefined/);
  assert.match(venue, /const singleUri = currentPhoto\.uri/);
});
