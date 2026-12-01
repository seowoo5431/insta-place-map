import test from 'node:test';
import assert from 'node:assert/strict';

import { milestoneForSave } from './milestones';

test('milestoneForSave: 1·5·10·20번째 저장만 축하한다', () => {
  assert.equal(milestoneForSave(1)?.message, '첫 번째 땅콩을 심었어요! 🥜');
  assert.equal(milestoneForSave(5)?.badge, '5곳');
  assert.equal(milestoneForSave(10)?.count, 10);
  assert.equal(milestoneForSave(20)?.count, 20);
  assert.equal(milestoneForSave(2), null);
  assert.equal(milestoneForSave(4), null);
  assert.equal(milestoneForSave(21), null);
});

test('milestoneForSave: 한 번에 여러 곳을 담아도 마일스톤을 건너뛰지 않는다', () => {
  // 3곳 → 6곳: 5곳을 지나쳤으니 5곳 축하.
  assert.equal(milestoneForSave(6, 3)?.count, 5);
  // 9곳 → 12곳: 10곳 축하.
  assert.equal(milestoneForSave(12, 3)?.count, 10);
  // 18곳 → 21곳: 20곳 축하.
  assert.equal(milestoneForSave(21, 3)?.count, 20);
  // 2곳 → 4곳: 아직 5곳이 아니다.
  assert.equal(milestoneForSave(4, 2), null);
});

test('milestoneForSave: 비정상 입력은 조용히 넘긴다', () => {
  assert.equal(milestoneForSave(0), null);
  assert.equal(milestoneForSave(-3), null);
  assert.equal(milestoneForSave(Number.NaN), null);
  // added 가 이상해도 1로 본다.
  assert.equal(milestoneForSave(5, 0)?.count, 5);
  assert.equal(milestoneForSave(5, Number.NaN)?.count, 5);
});
