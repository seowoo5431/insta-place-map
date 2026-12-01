import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clampParticleCount,
  confettiParticles,
  confettiTotalDuration,
  planFeedback,
} from './feedback';
import { motion } from '../theme/tokens';

const ON = { userEnabled: true, systemReduceMotion: false };
const REDUCED = { userEnabled: true, systemReduceMotion: true };
const USER_OFF = { userEnabled: false, systemReduceMotion: false };

test('feedback: 저장 성공은 폭죽을 한 번 터뜨린다', () => {
  const plan = planFeedback('save', ON);
  assert.equal(plan.animated, true);
  assert.equal(plan.confetti.enabled, true);
  assert.equal(plan.confetti.particles, motion.confettiParticles);
  assert.ok(plan.confetti.duration <= 1500);
  assert.equal(plan.duration, motion.success);
});

test('feedback: 동작 줄이기가 켜지면 폭죽·캐릭터 모션만 꺼지고 동작은 그대로다', () => {
  for (const state of [REDUCED, USER_OFF]) {
    for (const event of ['save', 'undo', 'candidate', 'extract-start', 'extract-done', 'extract-error'] as const) {
      const plan = planFeedback(event, state);
      assert.equal(plan.animated, false, `${event}: 모션이 꺼져야 한다`);
      assert.equal(plan.characterAnimated, false, `${event}: 캐릭터는 정지 상태로 그린다`);
      assert.equal(plan.confetti.enabled, false, `${event}: 폭죽은 그리지 않는다`);
      assert.equal(plan.confetti.particles, 0);
      // 저장·되돌리기·후보 선택 같은 실제 동작은 막지 않는다.
      assert.equal(plan.actionRuns, true, `${event}: 동작은 모션과 무관하게 실행된다`);
    }
  }
});

test('feedback: 폭죽은 입력을 가로채지 않는다', () => {
  assert.equal(planFeedback('save', ON).confetti.pointerEvents, 'none');
});

test('feedback: 폭죽 알갱이는 상한을 넘지 않는다', () => {
  assert.equal(clampParticleCount(1000), motion.confettiMaxParticles);
  assert.equal(clampParticleCount(-3), 0);
  assert.equal(clampParticleCount(Number.NaN), motion.confettiParticles);
  assert.equal(confettiParticles(1000).length, motion.confettiMaxParticles);
});

test('feedback: 폭죽 알갱이 위치·회전·색 인덱스가 화면 안에 머문다', () => {
  const particles = confettiParticles(motion.confettiParticles, 11);
  assert.equal(particles.length, motion.confettiParticles);
  for (const particle of particles) {
    assert.ok(particle.x >= 0 && particle.x <= 1, `x ${particle.x}`);
    assert.ok(particle.rise > 0 && particle.rise <= 120, `rise ${particle.rise}`);
    assert.ok(Math.abs(particle.drift) <= 60, `drift ${particle.drift}`);
    assert.ok(Math.abs(particle.spin) <= 400, `spin ${particle.spin}`);
    assert.ok(particle.delay >= 0 && particle.delay <= motion.confettiDuration / 4, `delay ${particle.delay}`);
    assert.ok([0, 1, 2].includes(particle.color));
    assert.ok(particle.scale > 0.5 && particle.scale <= 1.5, `scale ${particle.scale}`);
  }
});

test('feedback: 같은 시드는 같은 모양, 다른 시드는 다른 모양', () => {
  const a = confettiParticles(12, 5);
  const b = confettiParticles(12, 5);
  const c = confettiParticles(12, 6);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('feedback: 폭죽 전체 길이는 1.5초 안에 끝난다', () => {
  for (const count of [0, 1, 6, motion.confettiMaxParticles]) {
    const particles = confettiParticles(count, 3);
    const total = confettiTotalDuration(particles);
    assert.ok(total <= 1500, `${count}개일 때 ${total}ms`);
  }
});

test('feedback: 이벤트별 길이는 모션 토큰을 따른다', () => {
  assert.equal(planFeedback('press', ON).duration, motion.tap);
  assert.equal(planFeedback('tab', ON).duration, motion.transition);
  assert.equal(planFeedback('sheet', ON).duration, motion.sheet);
  assert.equal(planFeedback('candidate', ON).duration, motion.fade);
});
