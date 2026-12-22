import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FEEDBACK_CATEGORY_OPTIONS,
  FEEDBACK_MESSAGE_MAX,
  feedbackCategoryLabel,
  feedbackErrorMessage,
  isFeedbackSendable,
} from './feedbackSheet';

/**
 * 내 정보 → '의견 보내기' 규칙(2026-12-17). 화면 없이 규칙만 검사한다.
 */

test('종류는 불편한 점·바라는 기능·기타 세 가지다(서버 값과 같다)', () => {
  assert.deepEqual(
    FEEDBACK_CATEGORY_OPTIONS.map((option) => [option.value, option.label]),
    [
      ['bug', '불편한 점'],
      ['idea', '바라는 기능'],
      ['etc', '기타'],
    ],
  );
  assert.equal(feedbackCategoryLabel('bug'), '불편한 점');
  assert.equal(feedbackCategoryLabel('nope'), '기타');
  assert.equal(feedbackCategoryLabel(null), '기타');
});

test('빈 칸(공백만)은 보낼 수 없고, 1000자까지 보낼 수 있다', () => {
  assert.equal(isFeedbackSendable(''), false);
  assert.equal(isFeedbackSendable('   '), false);
  assert.equal(isFeedbackSendable(null), false);
  assert.equal(isFeedbackSendable(undefined), false);
  assert.equal(isFeedbackSendable('사진이 안 떠요'), true);
  assert.equal(isFeedbackSendable('가'.repeat(FEEDBACK_MESSAGE_MAX)), true);
  assert.equal(isFeedbackSendable('가'.repeat(FEEDBACK_MESSAGE_MAX + 1)), false);
});

test('실패 문구는 사정을 사용자 말로 바꾼다', () => {
  const describe = (error: unknown) => (error as { message?: string })?.message ?? '알 수 없는 오류';
  assert.match(feedbackErrorMessage({ status: 404 }, describe), /다음 업데이트/);
  assert.match(feedbackErrorMessage({ status: 429 }, describe), /조금 뒤에/);
  assert.match(feedbackErrorMessage({ message: '서버가 잠깐 아파요' }, describe), /보내지 못했어요\. 서버가 잠깐 아파요/);
  assert.match(feedbackErrorMessage(new Error(''), () => ''), /잠시 뒤 다시/);
});
