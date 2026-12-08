import test from 'node:test';
import assert from 'node:assert/strict';

import { PHOTO_DETAIL_WIDTH, PHOTO_LIST_WIDTH, canAddPhoto, cardMemo, pendingPhotoUri, photoUri, primaryPhoto, remainingPhotoSlots } from './photos';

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

test('photoUri: 폭을 주면 우리 사진에만 ?w= 를 붙인다(카드 썸네일)', () => {
  assert.equal(
    photoUri('https://pinmap-api.onrender.com', { url: '/api/photos/ph_1' }, { width: PHOTO_LIST_WIDTH }),
    'https://pinmap-api.onrender.com/api/photos/ph_1?w=300',
  );
  // 상세는 원본 대신 800px 이상 썸네일을 쓴다(전송량·디코딩 비용을 줄인다).
  assert.ok(PHOTO_DETAIL_WIDTH >= 800, `상세 사진이 작다: ${PHOTO_DETAIL_WIDTH}px`);
  assert.equal(
    photoUri('https://pinmap-api.onrender.com', { url: '/api/photos/ph_1' }, { width: PHOTO_DETAIL_WIDTH }),
    'https://pinmap-api.onrender.com/api/photos/ph_1?w=900',
  );
  assert.equal(
    photoUri('https://x.dev', { url: '/api/photos/ph_1?x=1' }, { width: 400 }),
    'https://x.dev/api/photos/ph_1?x=1&w=400',
  );
  // 외부 CDN 주소에는 쿼리를 붙이지 않는다(서명·캐시 보호).
  assert.equal(photoUri('https://x.dev', { url: 'https://cdn.example/a.jpg' }, { width: 200 }), 'https://cdn.example/a.jpg');
  assert.equal(photoUri('https://x.dev', { url: '/api/photos/ph_1' }), 'https://x.dev/api/photos/ph_1');
});
