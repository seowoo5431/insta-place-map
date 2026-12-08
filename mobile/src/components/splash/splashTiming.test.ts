import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOGIN_REVEAL_STEPS,
  SPLASH_EXIT_DURATION,
  SPLASH_TIMING,
  loginRevealTotalMs,
  revealStartMs,
  revealWindow,
  splashHomeGreetingDuration,
  splashMinimumDuration,
} from './splashTiming';

/**
 * 첫 화면 인트로 박자(v3 · 2026-12-08).
 * "땅콩이가 톡 나타나 로그인 자리로 내려앉고, 그 뒤로 버튼이 차례로 떠오른다"를 숫자로 고정한다.
 */

test('인트로: 노란 화면에서 최소 인사를 채운다(0.6~0.9초)', () => {
  const minimum = splashMinimumDuration();
  assert.ok(minimum >= 600, `인사가 잘린다: ${minimum}ms`);
  assert.ok(minimum <= 900, `첫 화면이 늘어진다: ${minimum}ms`);
  assert.ok(SPLASH_TIMING.pop >= 120 && SPLASH_TIMING.pop <= 300);
});

test('인트로: 지도로 바로 가는 사람은 1초 안에 인사가 끝난다', () => {
  assert.ok(splashHomeGreetingDuration() <= 1000, `${splashHomeGreetingDuration()}ms`);
  assert.ok(SPLASH_TIMING.hop >= 120 && SPLASH_TIMING.hop <= 320);
});

test('인트로: 넘어갈 때는 300ms 안에 짧게 사라진다', () => {
  assert.equal(SPLASH_EXIT_DURATION, SPLASH_TIMING.exit);
  assert.ok(SPLASH_TIMING.exit >= 150 && SPLASH_TIMING.exit <= 300);
});

test('로그인: 땅콩이가 내려앉는 시간이 배경 전환보다 길다(그림이 먼저 도착한다)', () => {
  assert.ok(SPLASH_TIMING.morph >= 300 && SPLASH_TIMING.morph <= 500);
  assert.ok(SPLASH_TIMING.morph > SPLASH_TIMING.background);
  assert.ok(SPLASH_TIMING.circle < SPLASH_TIMING.morph);
});

test('로그인: 요소가 한 번에 뜨지 않고 시차를 두고 차례로 뜬다', () => {
  assert.equal(LOGIN_REVEAL_STEPS[0], 'badge');
  assert.equal(LOGIN_REVEAL_STEPS[LOGIN_REVEAL_STEPS.length - 1], 'guest');
  for (let i = 1; i < LOGIN_REVEAL_STEPS.length; i += 1) {
    assert.ok(revealStartMs(i) > revealStartMs(i - 1), `${LOGIN_REVEAL_STEPS[i]} 가 동시에 뜬다`);
  }
  assert.ok(SPLASH_TIMING.stagger >= 60 && SPLASH_TIMING.stagger <= 140);
});

test('로그인: 등장 구간이 0~1 안에 있고 앞 요소보다 늦게 시작한다', () => {
  const windows = LOGIN_REVEAL_STEPS.map((_, index) => revealWindow(index));
  for (const [start, end] of windows) {
    assert.ok(start >= 0 && start < end && end <= 1, `구간이 이상하다: ${start}~${end}`);
  }
  // 요소마다 조금씩 겹치며 이어지는 것이 자연스럽다(간격 80ms < 등장 260ms).
  for (let i = 1; i < windows.length; i += 1) {
    const previous = windows[i - 1] as [number, number];
    const current = windows[i] as [number, number];
    assert.ok(current[0] > previous[0], '앞 요소보다 늦게 시작하지 않는다');
    assert.ok(current[0] > previous[1] - 0.5, '등장이 지나치게 겹친다(동시에 뜨는 것과 같다)');
  }
});

test('로그인: 인트로를 벗긴 뒤에도 버튼 등장이 이어진다(2초 안)', () => {
  const totalAfterMorph = loginRevealTotalMs();
  assert.ok(totalAfterMorph <= 1200, `${totalAfterMorph}ms`);
  assert.ok(SPLASH_TIMING.revealDelay >= 60 && SPLASH_TIMING.revealDelay <= 200);
});
