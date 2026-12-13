/** 지도 핀 표시 단계: 멀리서 점 · 가까이서 아이콘 · 더 가까이서 사진. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  PHOTO_PIN_LIMIT,
  PIN_DOT_MIN_DELTA,
  PIN_PHOTO_MAX_DELTA,
  photoPinIds,
  pinDisplayFor,
} from './photoPins';

test('멀리서 보면 색 점, 중간에는 아이콘, 확대하면 사진 핀', () => {
  assert.equal(pinDisplayFor(0.2, true), 'dot');
  assert.equal(pinDisplayFor(PIN_DOT_MIN_DELTA, false), 'dot');
  assert.equal(pinDisplayFor(0.03, true), 'icon');
  assert.equal(pinDisplayFor(0.03, false), 'icon');
  assert.equal(pinDisplayFor(PIN_PHOTO_MAX_DELTA, true), 'photo');
  assert.equal(pinDisplayFor(0.004, true), 'photo');
});

test('사진이 없으면 확대해도 사진 핀이 아니라 아이콘 핀을 쓴다', () => {
  assert.equal(pinDisplayFor(0.004, false), 'icon');
  assert.equal(pinDisplayFor(0, false), 'icon');
});

test('줌 값이 이상해도 화면이 깨지지 않는다', () => {
  assert.equal(pinDisplayFor(Number.NaN, true), 'photo');
  assert.equal(pinDisplayFor(-1, false), 'icon');
});

test('2026-12-14: 세 단계 경계가 겹치지 않고 순서대로다(점 > 아이콘 > 사진)', () => {
  // 넓은 쪽(점) 경계가 가까운 쪽(사진) 경계보다 반드시 커야 한다 — 아니면 한 구간이 사라진다.
  assert.ok(PIN_DOT_MIN_DELTA > PIN_PHOTO_MAX_DELTA, `점 ${PIN_DOT_MIN_DELTA} > 사진 ${PIN_PHOTO_MAX_DELTA}`);
  // 중간(아이콘) 구간이 0.05~0.021 로 충분히 넓어 동네 줌에서 28px 아이콘이 겹치지 않는다.
  assert.ok(PIN_DOT_MIN_DELTA - PIN_PHOTO_MAX_DELTA >= 0.02);
  // 경계값 자체는 각 단계에 포함된다.
  assert.equal(pinDisplayFor(PIN_DOT_MIN_DELTA, true), 'dot');
  assert.equal(pinDisplayFor(PIN_DOT_MIN_DELTA - 0.0001, true), 'icon');
  assert.equal(pinDisplayFor(PIN_PHOTO_MAX_DELTA, true), 'photo');
  assert.equal(pinDisplayFor(PIN_PHOTO_MAX_DELTA + 0.0001, true), 'icon');
});

test('사진 핀은 정해진 수까지만, 사진이 있는 장소 순서대로 고른다', () => {
  const places = [
    { id: 'a', photos: [{ url: '/a' }] },
    { id: 'b', photos: [] },
    { id: 'c', photos: [{ url: '/c' }] },
    { id: 'd' },
    { id: 'e', photos: [{ url: '/e' }] },
  ];
  assert.deepEqual([...photoPinIds(places, 2)], ['a', 'c']);
  assert.deepEqual([...photoPinIds(places)], ['a', 'c', 'e']);
  assert.equal(PHOTO_PIN_LIMIT >= 3, true);
  assert.deepEqual([...photoPinIds(places, 0)], []);
  assert.deepEqual([...photoPinIds(places, -4)], []);
});
