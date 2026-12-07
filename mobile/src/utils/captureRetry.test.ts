import test from 'node:test';
import assert from 'node:assert/strict';

import { clearCaptureRetry, rememberCaptureRetry, takeCaptureRetry } from './captureRetry';

test('takeCaptureRetry: 한 번 꺼내면 보관이 비워져 두 번 돌지 않는다', () => {
  const pointer: { current: (() => void) | null } = { current: null };
  let runs = 0;
  rememberCaptureRetry(pointer, () => {
    runs += 1;
  });
  takeCaptureRetry(pointer)?.();
  assert.equal(takeCaptureRetry(pointer), null);
  assert.equal(runs, 1);
});

test('clearCaptureRetry: 닫힌 캡처의 재시도는 이후 광고 보상에서 실행되지 않는다', () => {
  const pointer: { current: (() => void) | null } = { current: null };
  let runs = 0;
  rememberCaptureRetry(pointer, () => {
    runs += 1;
  });
  // 한도 시트나 캡처 화면을 닫으면 보관을 버린다(6차 점검 D).
  clearCaptureRetry(pointer);
  takeCaptureRetry(pointer)?.();
  assert.equal(runs, 0);
  assert.equal(pointer.current, null);
});

test('rememberCaptureRetry: null로도 덮어써 보관을 비울 수 있다', () => {
  const pointer: { current: (() => void) | null } = { current: () => {} };
  rememberCaptureRetry(pointer, null);
  assert.equal(pointer.current, null);
});
