import test from 'node:test';
import assert from 'node:assert/strict';

import { GUIDE_STEPS } from './guide';

test('사용법은 쏙핀처럼 공유 → 저장 → 지도 세 단계다(12-20 v3: 한 줄 제목·한 줄 설명)', () => {
  assert.equal(GUIDE_STEPS.length, 3);
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.key),
    ['share', 'save', 'map'],
  );
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.title),
    ['공유에서 땅콩 선택', '링크만 보내면 자동 채움', '지도·동선까지 한 번에'],
  );
  assert.deepEqual(
    GUIDE_STEPS.map((step) => step.body),
    [
      '인스타·유튜브·지도에서 공유 버튼만 누르세요.',
      '이름과 주소를 자동으로 채워 드려요.',
      '모은 장소가 폴더·동선으로 바로 이어져요.',
    ],
  );
});

test('단계 제목은 한 줄에 들어갈 만큼 짧고, 설명도 한 줄이다', () => {
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.trim().length > 0);
    assert.ok(step.body.trim().length > 0);
    assert.equal(step.title.includes('\n'), false, `${step.key}: 제목에 줄바꿈이 있다`);
    assert.equal(step.body.includes('\n'), false, `${step.key}: 설명에 줄바꿈이 있다`);
    // 2026-12-20 서우 님: "너무.글자가많은데?" — 제목 13자 이내, 설명 26자 이내로 유지한다.
    assert.ok(step.title.length <= 13, `${step.key}: 제목이 한 줄을 넘는다(${step.title.length}자)`);
    assert.ok(step.body.length <= 26, `${step.key}: 설명이 한 줄을 넘는다(${step.body.length}자)`);
  }
  assert.equal(new Set(GUIDE_STEPS.map((step) => step.key)).size, GUIDE_STEPS.length);
});
