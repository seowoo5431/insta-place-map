import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SCREEN_ENTER_DISTANCE,
  SCREEN_ENTER_DURATION,
  SCREEN_ENTER_SCALE_FROM,
  edgeSwipeCorner,
  edgeSwipeShadow,
  screenEnterValues,
} from './transition';

test('#37 화면 진입은 150~250ms 안에 방향에 맞게 떠오른다', () => {
  assert.ok(SCREEN_ENTER_DURATION >= 150 && SCREEN_ENTER_DURATION <= 250);
  const push = screenEnterValues('push');
  assert.equal(push.translateXFrom, SCREEN_ENTER_DISTANCE.push);
  assert.equal(push.translateYFrom, 0);
  assert.equal(push.opacityFrom, 1, '첫 프레임부터 보여야 내용이 튀지 않는다');
  assert.ok(push.scaleFrom < 1 && push.scaleFrom >= 0.98);
  const rise = screenEnterValues('rise');
  assert.equal(rise.translateYFrom, SCREEN_ENTER_DISTANCE.rise);
  assert.equal(rise.translateXFrom, 0);
  const fade = screenEnterValues('fade');
  assert.equal(fade.opacityFrom, 0);
  assert.equal(fade.scaleFrom, 1);
  assert.equal(SCREEN_ENTER_DISTANCE.push > SCREEN_ENTER_DISTANCE.rise, true);
  assert.equal(SCREEN_ENTER_SCALE_FROM, 0.992);
});

test('#37 뒤로 미는 화면은 밀수록 그림자·모서리가 생기되 과하지 않다', () => {
  assert.equal(edgeSwipeShadow(0, 390), 0);
  assert.equal(edgeSwipeShadow(-20, 390), 0);
  assert.ok(edgeSwipeShadow(39, 390) > 0.15);
  assert.ok(edgeSwipeShadow(390, 390) <= 0.22);
  assert.equal(edgeSwipeCorner(0, 390), 0);
  assert.ok(edgeSwipeCorner(39, 390) > 8);
  assert.ok(edgeSwipeCorner(390, 390) <= 14);
  assert.equal(edgeSwipeShadow(Number.NaN, 390), 0);
  assert.equal(edgeSwipeCorner(10, 0), 0);
});
