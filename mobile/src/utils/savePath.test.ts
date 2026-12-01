import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HOME_PASTE_STEPS,
  SAVE_LABELS,
  SHARE_INTENT_STEPS,
  TAP_BUDGET,
  isWithinTapBudget,
  saveSteps,
  tapsToSave,
} from './savePath';

/**
 * "링크 하나 저장"이 몇 탭인지 고정한다.
 * 이 숫자가 늘어나면 화면 문구(SAVE_LABELS)도 함께 바뀌므로, 테스트가 먼저 깨진다.
 */
test('savePath: 홈에서 직접 저장은 3탭 안에 끝난다', () => {
  assert.equal(tapsToSave('home-paste'), 3);
  assert.ok(tapsToSave('home-paste') <= TAP_BUDGET);
  assert.equal(isWithinTapBudget('home-paste'), true);
  assert.deepEqual(
    HOME_PASTE_STEPS.map((step) => step.id),
    ['open-paste', 'paste-and-draft', 'save'],
  );
});

test('savePath: 공유로 넘어오면 저장 1탭이면 된다', () => {
  assert.equal(tapsToSave('share-intent'), 1);
  assert.equal(isWithinTapBudget('share-intent'), true);
  assert.deepEqual(saveSteps('share-intent'), SHARE_INTENT_STEPS);
});

test('savePath: 각 단계 문구가 비어 있지 않고, 붙여넣기와 초안이 한 번에 끝난다', () => {
  for (const step of [...HOME_PASTE_STEPS, ...SHARE_INTENT_STEPS]) {
    assert.ok(step.label.trim().length > 0, `${step.id} 문구가 비었다`);
  }
  // 링크가 비어 있을 때의 버튼 문구는 "붙여넣기 + 초안 만들기"를 함께 한다.
  assert.equal(HOME_PASTE_STEPS[1]?.label, SAVE_LABELS.pasteAndDraft);
  assert.match(SAVE_LABELS.pasteAndDraft, /붙여넣/);
  assert.match(SAVE_LABELS.pasteAndDraft, /초안/);
  assert.equal(HOME_PASTE_STEPS[2]?.label, SAVE_LABELS.save);
});

test('savePath: 탭 예산을 넘는 경로는 실패로 본다', () => {
  assert.equal(isWithinTapBudget('home-paste', 2), false);
  assert.equal(isWithinTapBudget('home-paste', 3), true);
});
