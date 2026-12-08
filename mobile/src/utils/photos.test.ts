import test from 'node:test';
import assert from 'node:assert/strict';

import { canAddPhoto, cardMemo, leadPhoto, leadPhotoCandidates, pendingPhotoUri, photoUri, primaryPhoto, remainingPhotoSlots } from './photos';

const photo = (id: string) => ({
  id,
  url: `/api/photos/${id}`,
  caption: null,
  width: 100,
  height: 100,
  byte_size: 10,
  created_at: '2026-12-01T10:00:00+09:00',
});

test('photoUri: 서버 상대 주소에 baseUrl을 붙인다', () => {
  assert.equal(photoUri('http://127.0.0.1:8000', { url: '/api/photos/ph_1' }), 'http://127.0.0.1:8000/api/photos/ph_1');
  assert.equal(photoUri('https://pinmap-api.onrender.com/', { url: '/api/photos/ph_1' }), 'https://pinmap-api.onrender.com/api/photos/ph_1');
  assert.equal(photoUri('https://x.dev', { url: 'https://other.dev/a.png' }), 'https://other.dev/a.png');
});

test('pendingPhotoUri: 아직 올리지 않은 사진은 data URI로 미리 본다', () => {
  assert.equal(pendingPhotoUri({ base64: 'AAAA', mime: 'image/png' }), 'data:image/png;base64,AAAA');
});

test('사진 칸: 저장된 사진 + 올릴 사진을 합쳐 5장까지', () => {
  assert.equal(remainingPhotoSlots(0, 0), 5);
  assert.equal(remainingPhotoSlots(2, 1), 2);
  assert.equal(remainingPhotoSlots(5, 0), 0);
  assert.equal(canAddPhoto(4, 0), true);
  assert.equal(canAddPhoto(4, 1), false);
});

test('primaryPhoto: 첫 장이 대표 사진, 없으면 null', () => {
  assert.equal(primaryPhoto([photo('ph_1'), photo('ph_2')])?.id, 'ph_1');
  assert.equal(primaryPhoto([]), null);
  assert.equal(primaryPhoto(undefined), null);
});

test('cardMemo: 메모가 우선, 없으면 요약을 한 줄로 쓴다', () => {
  assert.equal(cardMemo('웨이팅 20분', '성수동 카페'), '웨이팅 20분');
  assert.equal(cardMemo('  ', '성수동 카페'), '성수동 카페');
  assert.equal(cardMemo(null, null), null);
});

test('leadPhoto: 직접 올린 사진 → 게시물 썸네일 → 구글 매장 사진 순', () => {
  const base = 'https://pinmap-api.onrender.com';
  // 직접 올린 사진이 있으면 그것부터.
  assert.deepEqual(leadPhoto(base, [photo('ph_1')], 'https://cdn.instagram.com/a.jpg', '/venue-photos/ChIJ_x_1_sig'), {
    uri: 'https://pinmap-api.onrender.com/api/photos/ph_1',
    credit: null,
  });
  // 인스타 게시물 썸네일은 외부 주소 그대로 쓴다(직접 올린 사진이 없을 때).
  assert.deepEqual(leadPhoto(base, [], 'https://cdn.instagram.com/a.jpg', '/venue-photos/ChIJ_x_1_sig'), {
    uri: 'https://cdn.instagram.com/a.jpg',
    credit: null,
  });
  // 둘 다 없으면 구글 매장 사진 + 출처 표시.
  assert.deepEqual(leadPhoto(base, undefined, null, '/venue-photos/ChIJ_x_1_sig'), {
    uri: 'https://pinmap-api.onrender.com/venue-photos/ChIJ_x_1_sig',
    credit: 'google',
  });
  assert.equal(leadPhoto(base, undefined, undefined, null), null);
  // 서버 주소가 없으면 그리지 않는다(상대 주소를 쓸 수 없다).
  assert.equal(leadPhoto('', [photo('ph_1')], null, '/venue-photos/ChIJ_x_1_sig'), null);
});

test('leadPhotoCandidates: 앞 사진이 깨지면 다음 후보로 넘어갈 수 있다', () => {
  const base = 'https://pinmap-api.onrender.com';
  const list = leadPhotoCandidates(
    base,
    [],
    'https://cdn.instagram.com/a.jpg',
    '/venue-photos/ChIJ_x_1_sig',
  );
  assert.deepEqual(list.map((item) => item.credit), [null, 'google']);
  // http 주소는 외부 썸네일로 쓰지 않는다(앱은 https만 연다).
  assert.equal(leadPhotoCandidates(base, [], 'http://cdn.example.com/a.jpg', null).length, 0);
});
