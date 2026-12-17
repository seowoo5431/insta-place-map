import test from 'node:test';
import assert from 'node:assert/strict';

import {
  displayReviewFields,
  evidenceLabel,
  fieldEvidence,
  hasDisplayReview,
  REVIEW_FIELD_LABELS,
  reviewSummary,
} from './evidence';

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
  assert.equal(reviewSummary(['address', 'coords']), '확인 필요 2곳 · 주소, 위치');
  assert.equal(reviewSummary([]), null);
  assert.equal(reviewSummary(null), null);
  assert.equal(REVIEW_FIELD_LABELS.menus, '대표 메뉴');
  assert.match(reviewSummary(['unknown_field']) ?? '', /unknown_field/);
});

// 6차 A: 메뉴를 못 읽은 것은 "확인 필요" 배지에서 뺀다(데이터는 남긴다).
test('displayReviewFields: menus 는 배지에서 빼고 나머지는 그대로 둔다', () => {
  assert.deepEqual(displayReviewFields(['menus']), []);
  assert.deepEqual(displayReviewFields(['name', 'menus']), ['name']);
  assert.deepEqual(displayReviewFields(['address', 'menus', 'coords']), ['address', 'coords']);
  assert.deepEqual(displayReviewFields(['menus', 'menus', 'region']), ['region']);
  assert.equal(hasDisplayReview(['menus']), false);
  assert.equal(hasDisplayReview(['name']), true);
  assert.equal(hasDisplayReview(null), false);
});

test('reviewSummary: 메뉴만 걸린 장소는 요약을 띄우지 않는다', () => {
  assert.equal(reviewSummary(['menus']), null);
  assert.equal(reviewSummary(['menus', 'name']), '확인 필요 1곳 · 상호명');
});
