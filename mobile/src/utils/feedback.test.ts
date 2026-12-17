import test from 'node:test';
import assert from 'node:assert/strict';

import { planFeedback } from './feedback';
import { motion } from '../theme/tokens';

const ON = { userEnabled: true, systemReduceMotion: false };
const REDUCED = { userEnabled: true, systemReduceMotion: true };
const USER_OFF = { userEnabled: false, systemReduceMotion: false };

/**
 * 2026-12-17 서우 님 요청: "조잡한 작은 폭죽 효과는 필요 없고, 손끝에 착 감기는 조작감".
 * 저장 성공 피드백은 **체크 표시 팝 + 성공 진동**만 남는다(폭죽·파티클 없음).
 */
test('feedback: 저장·되돌리기는 폭죽 대신 체크 표시 팝으로 알린다', () => {
  for (const event of ['save', 'undo'] as const) {
    const plan = planFeedback(event, ON);
    assert.equal(plan.animated, true);
    assert.equal(plan.celebrate, true, `${event}: 완료 표시를 튀게 그린다`);
    assert.equal(plan.duration, motion.success);
    // 폭죽(파티클) 계획은 없어졌다 — 남아 있으면 조잡한 장식이 다시 들어온 것이다.
    assert.equal((plan as unknown as { confetti?: unknown }).confetti, undefined);
  }
});

test('feedback: 동작 줄이기가 켜지면 장식 모션만 꺼지고 동작은 그대로다', () => {
  for (const state of [REDUCED, USER_OFF]) {
    for (const event of ['save', 'undo', 'candidate', 'extract-start', 'extract-done', 'extract-error'] as const) {
      const plan = planFeedback(event, state);
      assert.equal(plan.animated, false, `${event}: 모션이 꺼져야 한다`);
      assert.equal(plan.characterAnimated, false, `${event}: 캐릭터는 정지 상태로 그린다`);
      assert.equal(plan.celebrate, false, `${event}: 완료 표시는 움직이지 않는다`);
      // 저장·되돌리기·후보 선택 같은 실제 동작은 막지 않는다.
      assert.equal(plan.actionRuns, true, `${event}: 동작은 모션과 무관하게 실행된다`);
    }
  }
});

test('feedback: 완료 표시는 저장·되돌리기에만 붙는다', () => {
  for (const event of ['press', 'candidate', 'extract-start', 'extract-done', 'extract-error', 'tab', 'sheet'] as const) {
    assert.equal(planFeedback(event, ON).celebrate, false, `${event}: 완료 표시가 붙으면 안 된다`);
  }
});

test('feedback: 이벤트별 길이는 모션 토큰을 따른다', () => {
  assert.equal(planFeedback('press', ON).duration, motion.press);
  assert.equal(planFeedback('tab', ON).duration, motion.transition);
  assert.equal(planFeedback('sheet', ON).duration, motion.sheet);
  assert.equal(planFeedback('candidate', ON).duration, motion.fade);
});
