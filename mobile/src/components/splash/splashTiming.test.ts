import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SPLASH_TIMING,
  SPLASH_EXIT_DURATION,
  SPLASH_ENTER_OFFSET,
  SPLASH_ENTER_SCALE,
  SPLASH_HOP_LIFT,
  SPLASH_HOP_SCALE,
  splashIntroDuration,
  splashMinimumDuration,
} from './splashTiming';

/**
 * 첫 화면 인트로 박자.
 * "인사는 보이되 앱이 늦게 뜨는 느낌은 주지 않는다"를 숫자로 고정한다.
 */

test('인트로: 1.2초 안에 인사와 타이틀이 다 보인다', () => {
  assert.ok(splashIntroDuration() <= 1200, `너무 느리다: ${splashIntroDuration()}ms`);
  assert.ok(SPLASH_TIMING.rise >= 250 && SPLASH_TIMING.rise <= 500);
  assert.ok(SPLASH_TIMING.hop >= 150 && SPLASH_TIMING.hop <= 400);
  assert.ok(SPLASH_TIMING.titleReveal >= 200 && SPLASH_TIMING.titleReveal <= 400);
});

test('인트로: 준비가 빨리 끝나도 최소 시간은 채운다', () => {
  const minimum = splashMinimumDuration();
  assert.ok(minimum >= 800, `인사가 잘린다: ${minimum}ms`);
  assert.ok(minimum <= 1500, `첫 화면이 늘어진다: ${minimum}ms`);
});

test('인트로: 넘어갈 때는 250ms 안에 짧게 사라진다', () => {
  assert.equal(SPLASH_EXIT_DURATION, SPLASH_TIMING.exit);
  assert.ok(SPLASH_TIMING.exit >= 150 && SPLASH_TIMING.exit <= 250);
});

test('인트로: 통통 튀는 폭이 과하지 않다(작은 화면에서도 어색하지 않게)', () => {
  assert.ok(SPLASH_ENTER_SCALE > 0.6 && SPLASH_ENTER_SCALE < 1);
  assert.ok(SPLASH_ENTER_OFFSET >= 16 && SPLASH_ENTER_OFFSET <= 40);
  assert.ok(SPLASH_HOP_LIFT >= 8 && SPLASH_HOP_LIFT <= 20);
  assert.ok(SPLASH_HOP_SCALE > 1 && SPLASH_HOP_SCALE <= 1.08);
});
