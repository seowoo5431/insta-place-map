import test from 'node:test';
import assert from 'node:assert/strict';

import { GUIDE_STEPS, guideShareHint } from './guide';

test('사용법은 쏙핀처럼 공유 → 저장 → 지도 세 단계다(12차: 2단계는 행동 중심 문장)', () => {
  assert.equal(GUIDE_STEPS.length, 3);
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.key),
    ['share', 'save', 'map'],
  );
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.title),
    ['SNS에서 공유하고 땅콩을 골라요', '링크를 보내고, 확인하고, 담아요', '지도·폴더에 쏙, 동선·공유까지'],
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
