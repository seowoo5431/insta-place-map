import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOGIN_REVEAL_STEPS,
  SPLASH_EXIT_DURATION,
  SPLASH_TIMING,
  loginRevealTotalMs,
  revealStartMs,
  revealWindow,
  splashMinimumDuration,
} from './splashTiming';

/**
 * 첫 화면 인트로 박자(2026-12-14 · 캐릭터 없는 순백 첫 화면).
 * "흰 화면이 잠깐 머물다 걷히고, 그 아래에서 배지·제목·버튼이 차례로 떠오른다"를 숫자로 고정한다.
 */

test('인트로: 흰 첫 화면은 길지 않게, 그러나 빈 화면처럼 보이지 않게 머문다(0.15~0.5초)', () => {
  const minimum = splashMinimumDuration();
  assert.ok(minimum >= 150, `첫 화면이 너무 짧아 번쩍인다: ${minimum}ms`);
  assert.ok(minimum <= 500, `첫 화면이 늘어진다: ${minimum}ms`);
  assert.equal(minimum, SPLASH_TIMING.hold);
});

test('인트로: 흰 화면은 넘어갈 때 300ms 안에 짧게 사라진다', () => {
  assert.equal(SPLASH_EXIT_DURATION, SPLASH_TIMING.fade);
  assert.ok(SPLASH_TIMING.fade >= 120 && SPLASH_TIMING.fade <= 300, `${SPLASH_TIMING.fade}ms`);
});

test('인트로: 흰 화면 전체 시간(머묾 + 걷힘)이 0.8초를 넘지 않는다', () => {
  assert.ok(splashMinimumDuration() + SPLASH_TIMING.fade <= 800, `${splashMinimumDuration() + SPLASH_TIMING.fade}ms`);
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

test('로그인: 인트로를 벗긴 뒤에도 버튼 등장이 이어진다(1.2초 안)', () => {
  const totalAfterMorph = loginRevealTotalMs();
  assert.ok(totalAfterMorph <= 1200, `${totalAfterMorph}ms`);
  assert.ok(SPLASH_TIMING.revealDelay >= 60 && SPLASH_TIMING.revealDelay <= 200);
});
