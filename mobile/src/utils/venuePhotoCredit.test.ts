import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  venuePhotoCreditLabel,
  venuePhotoCreditText,
  venuePhotoHttpsUrl,
  venuePhotoLink,
} from './venuePhotoCredit';

/**
 * 매장 사진 출처 검사.
 *
 * 구글 Places 사진은 작성자 이름과 **사진 페이지**를 함께 보여 줘야 한다. 그런데 서버가 주는
 * 주소는 세 가지로 뜻이 다르다 — 작성자 프로필(`author_uri`), 작성자 프로필 이미지(서버가
 * 더 이상 내려 주지 않음), 그 사진의 구글 지도 주소(`photo_uri`). 사진을 누르면 `photo_uri`
 * 만 열어야 하고, 없을 때 작성자 프로필로 대신 열면 안 된다. 저장된 핀 상세와 지도에서 바로
 * 연 카드가 같은 컴포넌트를 쓰므로, 컴포넌트가 두 경로 모두에서 출처를 받는지도 소스로 본다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(`${SRC}${relative}`, 'utf8');
}

test('출처 문구는 작성자 이름이 있으면 이름을, 없으면 Google 만 남긴다', () => {
  assert.equal(venuePhotoCreditText({ display_name: '사진 올린 사람' }), '사진: 사진 올린 사람 · Google');
  assert.equal(venuePhotoCreditText({ display_name: '  ' }), '사진: Google');
  assert.equal(venuePhotoCreditText(null), '사진: Google');
  assert.equal(venuePhotoCreditText(undefined), '사진: Google');
});

test('사진 링크는 photo_uri 만 쓴다', () => {
  assert.equal(
    venuePhotoLink({ display_name: '작성자', photo_uri: 'https://maps.google.com/?cid=1' }),
    'https://maps.google.com/?cid=1',
  );
  // 작성자 프로필 주소는 사진 링크가 아니다 — 대신 열지 않는다.
  assert.equal(
    venuePhotoLink({ display_name: '작성자', author_uri: 'https://maps.google.com/contrib/review/1' }),
    null,
  );
  assert.equal(venuePhotoLink({ display_name: '작성자' }), null);
  assert.equal(venuePhotoLink(null), null);
});

test('프로토콜 없는 구글 주소는 https 로 맞추고, https 가 아니면 버린다', () => {
  assert.equal(venuePhotoHttpsUrl('//maps.google.com/?cid=1'), 'https://maps.google.com/?cid=1');
  assert.equal(venuePhotoHttpsUrl('https://maps.google.com/?cid=1'), 'https://maps.google.com/?cid=1');
  assert.equal(venuePhotoHttpsUrl('http://maps.google.com/?cid=1'), null);
  assert.equal(venuePhotoHttpsUrl('javascript:alert(1)'), null);
  assert.equal(venuePhotoHttpsUrl('  '), null);
});

test('네이버 사진은 제공처를 한 번만 쓰고 가게 상세로 연결한다', () => {
  const naver = { provider: 'naver' as const, display_name: '네이버 플레이스', photo_uri: 'https://m.place.naver.com/restaurant/16054749/home' };
  assert.equal(venuePhotoCreditText(naver), '사진: 네이버 플레이스');
  assert.equal(venuePhotoLink(naver), 'https://m.place.naver.com/restaurant/16054749/home');
  assert.equal(venuePhotoCreditLabel(naver), '사진 출처 네이버 플레이스, 네이버 플레이스에서 보기');
  assert.equal(venuePhotoCreditText({ provider: 'naver' }), '사진: 네이버 플레이스');
});

test('화면 읽기 설명은 링크가 있을 때만 사진 보기를 붙인다', () => {
  assert.equal(
    venuePhotoCreditLabel({ display_name: '작성자', photo_uri: 'https://maps.google.com/?cid=1' }),
    '사진 출처 작성자, 구글에서 사진 보기',
  );
  assert.equal(venuePhotoCreditLabel({ display_name: '작성자' }), '사진 출처 작성자, 구글');
  assert.equal(venuePhotoCreditLabel(null), '사진 출처 구글');
});

test('저장된 핀 상세와 지도에서 바로 연 카드가 모두 매장 사진을 그린다', () => {
  const detail = read('/screens/PlaceDetailScreen.tsx');
  assert.match(detail, /<VenuePhoto[^>]*placeId=\{place\.id\}/);

  const home = read('/screens/HomeScreen.tsx');
  // 지도 마커를 눌러 연 카드(공개 자료 장소).
  assert.match(home, /<VenuePhoto api=\{api\} symbol=\{tap\} place=\{place\}/);
  // 저장된 핀 카드.
  assert.match(home, /<VenuePhoto[^>]*placeId=\{place\.id\}/);
});

test('두 경로 모두 서버가 준 출처를 그대로 쓴다', () => {
  const venuePhoto = read('/components/VenuePhoto.tsx');
  // 지도 카드 응답의 attribution 을 버리지 않는다(예전에는 null 로 두어 '사진: Google'만 보였다).
  assert.match(venuePhoto, /path: result\.photo_path, attribution: result\.attribution \?\? null/);
  // 상세 응답의 attribution 도 그대로 쓴다.
  assert.match(venuePhoto, /attribution: result\.attribution \?\? null/);
  // 링크 주소는 출처 도우미로만 고른다.
  assert.match(venuePhoto, /venuePhotoLink\(attribution\)/);
  // 작성자 프로필 주소를 사진 링크로 쓰던 예전 표현이 남아 있지 않다.
  assert.doesNotMatch(venuePhoto, /attribution\?\.uri/);
  assert.doesNotMatch(venuePhoto, /attribution\.uri/);
  assert.doesNotMatch(venuePhoto, /photoUri/);
});

test('서버 응답 타입이 작성자·실제 사진 링크를 구분한다', () => {
  const types = read('/api/types.ts');
  assert.match(types, /interface VenuePhotoAttribution/);
  assert.match(types, /author_uri\?: string/);
  assert.match(types, /photo_uri\?: string/);
  // 지도 카드 응답에도 출처가 실린다.
  assert.match(types, /interface MapSymbolResult[\s\S]*?attribution\?: VenuePhotoAttribution \| null/);
});
