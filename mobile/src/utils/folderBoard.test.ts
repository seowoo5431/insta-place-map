/** 폴더 보드: 콜라주 사진 고르기·틀·두 열 나누기·카드 너비. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  collageAspect,
  collageLayout,
  FOLDER_COLLAGE_LIMIT,
  folderCollagePhotos,
  splitBoardColumns,
} from './folderBoard';

test('사진 장수에 따라 콜라주 틀을 고른다', () => {
  assert.equal(collageLayout(0), 'empty');
  assert.equal(collageLayout(1), 'single');
  assert.equal(collageLayout(2), 'duo');
  assert.equal(collageLayout(3), 'trio');
  assert.equal(collageLayout(9), 'trio');
  assert.equal(collageLayout(-1), 'empty');
});

test('장소마다 첫 사진을 먼저 쓰고 최대 3장만 고른다', () => {
  const items = [
    { photos: [{ url: '/1a' }, { url: '/1b' }] },
    { photos: [{ url: '/2a' }] },
    { photos: [{ url: '/3a' }] },
  ];
  assert.deepEqual(folderCollagePhotos(items), ['/1a', '/2a', '/3a']);
  assert.equal(FOLDER_COLLAGE_LIMIT, 3);
});

test('3장이 안 되면 같은 장소의 다음 사진으로 채운다', () => {
  const items = [
    { photos: [{ url: '/1a' }, { url: '/1b' }, { url: '/1c' }] },
    { photos: [] },
    { photos: null },
  ];
  assert.deepEqual(folderCollagePhotos(items), ['/1a', '/1b', '/1c']);
});

test('서버 주소가 있으면 사진을 절대 주소로 만든다', () => {
  assert.deepEqual(
    folderCollagePhotos([{ photos: [{ url: '/api/photos/ph_1' }] }], 'https://api.example.com/'),
    ['https://api.example.com/api/photos/ph_1?w=300'],
  );
  assert.deepEqual(folderCollagePhotos([{ photos: [{ url: 'https://cdn.example.com/a.jpg' }] }], 'https://api.example.com'),
    ['https://cdn.example.com/a.jpg']);
});

test('사진이 없으면 빈 배열(색감 블록으로 대신한다)', () => {
  assert.deepEqual(folderCollagePhotos([]), []);
  assert.deepEqual(folderCollagePhotos([{ photos: [] }, {}]), []);
});

test('두 열로 나눠 순서를 지킨다', () => {
  const [left, right] = splitBoardColumns(['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(left, ['a', 'c', 'e']);
  assert.deepEqual(right, ['b', 'd']);
  assert.deepEqual(splitBoardColumns([]), [[], []]);
});

test('카드 높이 비율은 보드처럼 조금씩 다르다', () => {
  const aspects = [0, 1, 2, 3].map(collageAspect);
  assert.equal(new Set(aspects).size > 1, true);
  assert.equal(aspects.every((value) => value >= 0.9 && value <= 1.2), true);
});
