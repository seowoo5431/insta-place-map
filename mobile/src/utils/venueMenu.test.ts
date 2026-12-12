import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { venueMenuRows } from './venueMenu';
import { venuePhotoUri } from './venuePhotoGallery';

/**
 * 네이버 플레이스 메뉴 연동 검사.
 *
 * 서버는 네이버에서 이름·가격·설명·메뉴 사진을 받아 `venue_menu.menus`로 준다. 화면은
 * 가격이 있는 메뉴만 그려야 하고(가격 없는 "시가" 메뉴는 빼야 한다), 같은 이름의 가격이
 * 서로 다르면 어느 쪽도 믿지 않는다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(`${SRC}${relative}`, 'utf8');
}

test('가격이 있는 메뉴만 남기고 설명·사진은 그대로 붙인다', () => {
  const rows = venueMenuRows([
    { name: ' 쌀소금빵 🥐 ', price: 2600, description: '쫄깃한 쌀가루 반죽', image: 'https://search.pstatic.net/x.jpg' },
    { name: '시가 메뉴', price: null, description: '오늘 시세' },
    { name: '-', price: 1000 },
    { name: '계란', price: 100.5 },
  ]);
  assert.deepEqual(rows, [{
    name: '쌀소금빵 🥐', price: 2600, description: '쫄깃한 쌀가루 반죽', image: 'https://search.pstatic.net/x.jpg',
  }]);
});

test('같은 이름인데 가격이 다르면 둘 다 뺀다', () => {
  const rows = venueMenuRows([
    { name: '국밥', price: 7500 },
    { name: '국밥', price: 7500 },
    { name: '김치 국밥', price: 8000 },
    { name: '김치국밥', price: 8500 },
  ]);
  assert.deepEqual(rows.map((row) => row.name), ['국밥']);
});

test('빈 값·많은 메뉴를 안전하게 다룬다', () => {
  assert.deepEqual(venueMenuRows(null), []);
  assert.deepEqual(venueMenuRows([]), []);
  const many = Array.from({ length: 30 }, (_, index) => ({ name: `메뉴${index}`, price: 1000 + index }));
  assert.equal(venueMenuRows(many).length, 12);
  assert.equal(venueMenuRows(many, 3).length, 3);
});

test('상세 화면이 메뉴 설명과 사진을 그리고, 사진 갤러리를 연다', () => {
  const detail = read('/screens/PlaceDetailScreen.tsx');
  assert.match(detail, /venueMenuRows\(/);
  assert.match(detail, /<VenuePhoto[\s\S]{0,200}?gallery/);
  const photo = read('/components/VenuePhoto.tsx');
  // 2026-12-13: 사진 목록은 작은 카드·프리페치와 같은 캐시(`fetchVenuePhotos`)에서 온다.
  assert.match(photo, /fetchVenuePhotos\(api, placeId\)/);
  // 네이버 썸네일은 절대 주소 그대로, 서버 경로는 API 주소를 붙이고 이미지 경로를 만든다.
  // (2026-12-12: 주소 계산을 `venuePhotoGallery` 로 모아 갤러리·확대 보기가 같은 규칙을 쓴다.)
  assert.match(photo, /venueGalleryUris\(set\.urls, api\.baseUrl\)/);
  // 네이버 썸네일 같은 절대 주소는 그대로 둔다.
  const naver = 'https://search.pstatic.net/x.jpg';
  assert.equal(venuePhotoUri(naver, 'https://pinmap-api.onrender.com'), naver);
});
