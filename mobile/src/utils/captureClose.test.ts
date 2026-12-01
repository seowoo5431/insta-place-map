import test from 'node:test';
import assert from 'node:assert/strict';

import { closeCapture } from './captureClose';

/** 캡처로 담기 X: 취소가 실패해도 닫기는 반드시 한 번 실행된다. */
test('closeCapture: 요청 취소 → 닫기 순서로 한 번씩', () => {
  const order: string[] = [];
  closeCapture(() => order.push('abort'), () => order.push('close'));
  assert.deepEqual(order, ['abort', 'close']);
});

test('closeCapture: 취소가 없거나 실패해도 닫는다', () => {
  let closed = 0;
  closeCapture(null, () => {
    closed += 1;
  });
  closeCapture(undefined, () => {
    closed += 1;
  });
  closeCapture(
    () => {
      throw new Error('abort 실패');
    },
    () => {
      closed += 1;
    },
  );
  assert.equal(closed, 3);
});

test('closeCapture: 닫기 자체의 예외는 숨기지 않고 그대로 전달한다', () => {
  assert.throws(
    () =>
      closeCapture(null, () => {
        throw new Error('onClose 실패');
      }),
    /onClose 실패/,
  );
});
