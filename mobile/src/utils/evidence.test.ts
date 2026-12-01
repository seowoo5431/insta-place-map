import test from 'node:test';
import assert from 'node:assert/strict';

import { evidenceLabel, fieldEvidence, REVIEW_FIELD_LABELS, reviewSummary } from './evidence';

test('fieldEvidence: 값이 없으면 unknown, 서버가 확신 못 하면 review', () => {
  assert.equal(fieldEvidence(true, false), 'verified');
  assert.equal(fieldEvidence(true, true), 'review');
  assert.equal(fieldEvidence(false, false), 'unknown');
  assert.equal(fieldEvidence(false, true), 'unknown');
});

test('evidenceLabel: 색이 아니라 글자로 알려 준다', () => {
  assert.equal(evidenceLabel('verified'), '확인됨');
  assert.equal(evidenceLabel('review'), '확인 필요');
  assert.equal(evidenceLabel('unknown'), '입력 없음');
});

test('reviewSummary: 확인이 필요한 항목을 한국어 이름으로 요약한다', () => {
  assert.equal(reviewSummary(['address', 'coords']), '확인 필요 2곳 · 주소, 좌표');
  assert.equal(reviewSummary([]), null);
  assert.equal(reviewSummary(null), null);
  assert.equal(REVIEW_FIELD_LABELS.menus, '대표 메뉴');
  assert.match(reviewSummary(['unknown_field']) ?? '', /unknown_field/);
});
