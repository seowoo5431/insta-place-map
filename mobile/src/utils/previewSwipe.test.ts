/** 미리보기 카드 좌우 스와이프: 목록 위치·양 끝 동작·표시 문구. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { previewPage, previewPageLabel, swipePreviewId } from './previewSwipe';

const IDS = ['a', 'b', 'c'];

test('현재 장소의 위치와 전체 장수', () => {
  assert.deepEqual(previewPage(IDS, 'b'), { index: 1, total: 3 });
  assert.equal(previewPage(IDS, 'x'), null);
  assert.equal(previewPage(IDS, null), null);
});

test('다음·이전 장소로 넘어간다', () => {
  assert.equal(swipePreviewId(IDS, 'a', 'next'), 'b');
  assert.equal(swipePreviewId(IDS, 'c', 'prev'), 'b');
});

test('양 끝에서는 순환하지 않고 멈춘다', () => {
  assert.equal(swipePreviewId(IDS, 'c', 'next'), null);
  assert.equal(swipePreviewId(IDS, 'a', 'prev'), null);
  assert.equal(swipePreviewId(IDS, 'x', 'next'), null);
  assert.equal(swipePreviewId([], null, 'next'), null);
});

test('쪽 표시는 두 곳 이상일 때만 보여 준다', () => {
  assert.equal(previewPageLabel({ index: 1, total: 12 }), '2 / 12');
  assert.equal(previewPageLabel({ index: 0, total: 1 }), null);
  assert.equal(previewPageLabel(null), null);
});
