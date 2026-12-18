import test from 'node:test';
import assert from 'node:assert/strict';

import { GUIDE_STEPS, guideShareHint } from './guide';
import { SAVE_LABELS } from './savePath';

test('사용법은 쏙핀처럼 공유 → 확인 → 수동 저장 순서다', () => {
  assert.equal(GUIDE_STEPS.length, 3);
  assert.equal(GUIDE_STEPS[2]?.title, SAVE_LABELS.save);
  assert.match(GUIDE_STEPS[1]?.body ?? '', /가게 이름과 주소가 맞는지/);
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.key),
    ['share', 'save', 'map'],
  );
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.title),
    ['공유하기', '장소 확인하기', '내 지도에 저장'],
  );
});

test('각 단계는 제목과 한 줄 설명을 함께 갖고, 구분 키가 겹치지 않는다', () => {
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.trim().length > 0);
    assert.ok(step.body.trim().length > 0);
    assert.ok(step.body.length <= 60, `${step.key}: 설명이 한 줄을 넘는다`);
  }
  assert.equal(new Set(GUIDE_STEPS.map((step) => step.key)).size, GUIDE_STEPS.length);
});

test('공유 메뉴 안내는 플랫폼 말을 쓴다', () => {
  assert.match(guideShareHint('ios'), /더 보기/);
  assert.match(guideShareHint('android'), /전체 앱/);
});
