import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EDGE_SWIPE_COMPLETE_RATIO,
  EDGE_SWIPE_COMPLETE_VELOCITY,
  EDGE_SWIPE_WIDTH,
  isEdgeStart,
  shouldCompleteSwipe,
  shouldStartSwipe,
  swipeTranslate,
} from './swipeBack';

/**
 * iOS 가장자리 스와이프 뒤로가기 판정.
 * 화면 왼쪽 22px 안에서 시작해야 하고, 세로 스크롤과 겹치지 않아야 한다.
 */

test('가장자리: 왼쪽 22px 안에서만 시작한다', () => {
  assert.equal(EDGE_SWIPE_WIDTH, 22);
  assert.equal(isEdgeStart(0), true);
  assert.equal(isEdgeStart(22), true);
  assert.equal(isEdgeStart(23), false);
  assert.equal(isEdgeStart(-1), false);
  assert.equal(isEdgeStart(Number.NaN), false);
});

test('시작: 가로로 10px 이상, 세로보다 가로가 우세할 때', () => {
  assert.equal(shouldStartSwipe({ x0: 10, dx: 9, dy: 0 }), false);
  assert.equal(shouldStartSwipe({ x0: 10, dx: 12, dy: 2 }), true);
  assert.equal(shouldStartSwipe({ x0: 10, dx: 12, dy: 20 }), false, '세로 스크롤에 양보한다');
  assert.equal(shouldStartSwipe({ x0: 60, dx: 40, dy: 0 }), false, '가장자리가 아니면 시작하지 않는다');
});

test('완료: 폭의 30%를 넘기거나 오른쪽으로 빠르게 튕기면 뒤로 간다', () => {
  assert.equal(EDGE_SWIPE_COMPLETE_RATIO, 0.3);
  assert.equal(EDGE_SWIPE_COMPLETE_VELOCITY, 0.45);
  assert.equal(shouldCompleteSwipe({ dx: 120, vx: 0, width: 390 }), true);
  assert.equal(shouldCompleteSwipe({ dx: 60, vx: 0, width: 390 }), false);
  assert.equal(shouldCompleteSwipe({ dx: 60, vx: 0.6, width: 390 }), true);
  assert.equal(shouldCompleteSwipe({ dx: 4, vx: 1.2, width: 390 }), false, '거의 안 움직였으면 제자리로');
  assert.equal(shouldCompleteSwipe({ dx: -20, vx: 0, width: 390 }), false);
  assert.equal(shouldCompleteSwipe({ dx: 100, vx: 0, width: 0 }), false);
});

test('밀림 거리: 왼쪽으로 넘기지 않고 폭을 넘지 않는다', () => {
  assert.equal(swipeTranslate(40, 390), 40);
  assert.equal(swipeTranslate(-30, 390), 0);
  assert.equal(swipeTranslate(900, 390), 390);
  assert.equal(swipeTranslate(Number.NaN, 390), 0);
});
