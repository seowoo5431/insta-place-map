import test from 'node:test';
import assert from 'node:assert/strict';

import { buildQuickCaptureDeepLink, parseQuickCaptureDeepLink, quickCaptureLabel } from './quickCapture';

test('#52 위젯 딥링크는 담기·캡처 두 가지를 열고, 함께 넘긴 링크를 읽는다', () => {
  assert.deepEqual(parseQuickCaptureDeepLink('pinmap://add'), { kind: 'link', text: null });
  assert.deepEqual(parseQuickCaptureDeepLink('pinmap:///add'), { kind: 'link', text: null });
  assert.deepEqual(parseQuickCaptureDeepLink('pinmap://capture'), { kind: 'capture', text: null });
  assert.deepEqual(
    parseQuickCaptureDeepLink('pinmap://add?text=https%3A%2F%2Fwww.instagram.com%2Fp%2Fabc'),
    { kind: 'link', text: 'https://www.instagram.com/p/abc' },
  );
  assert.deepEqual(parseQuickCaptureDeepLink('https://pinmap-api.onrender.com/add'), { kind: 'link', text: null });
  assert.deepEqual(parseQuickCaptureDeepLink('https://pinmap-api.onrender.com/capture?url=x'), { kind: 'capture', text: 'x' });
  // 다른 딥링크는 건드리지 않는다.
  assert.equal(parseQuickCaptureDeepLink('pinmap://m/abcd2345'), null);
  assert.equal(parseQuickCaptureDeepLink('pinmap://addmore'), null);
  assert.equal(parseQuickCaptureDeepLink(''), null);
});

test('#52 위젯 버튼 주소를 만들고, 이름을 붙인다', () => {
  assert.equal(buildQuickCaptureDeepLink('link'), 'pinmap://add');
  assert.equal(buildQuickCaptureDeepLink('capture'), 'pinmap://capture');
  assert.equal(buildQuickCaptureDeepLink('link', 'https://a.b/c'), 'pinmap://add?text=https%3A%2F%2Fa.b%2Fc');
  assert.equal(quickCaptureLabel('capture'), '캡처로 담기');
  assert.equal(quickCaptureLabel('link'), '담기');
});
