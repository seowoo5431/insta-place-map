import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SHEET_DISMISS_DISTANCE,
  SHEET_DISMISS_VELOCITY,
  shouldDismissSheet,
  shouldStartSheetDrag,
} from './sheetDismiss';

/** 시트 스와이프 닫기 판정 — 손맛은 임계값이 전부라 숫자를 함께 고정한다. */

test('시트 닫기: 92px 넘게 내리면 닫는다', () => {
  assert.equal(SHEET_DISMISS_DISTANCE, 92);
  assert.equal(shouldDismissSheet({ dy: 93, vy: 0 }), true);
  assert.equal(shouldDismissSheet({ dy: 92, vy: 0 }), false, '경계값은 아직 닫지 않는다');
});

test('시트 닫기: 짧아도 빠르게 튕기면 닫는다', () => {
  assert.equal(SHEET_DISMISS_VELOCITY, 0.8);
  assert.equal(shouldDismissSheet({ dy: 40, vy: 1.2 }), true);
  assert.equal(shouldDismissSheet({ dy: 40, vy: 0.2 }), false);
  assert.equal(shouldDismissSheet({ dy: 10, vy: 2 }), false, '너무 짧으면 튕겨도 닫지 않는다');
});

test('시트 닫기: 위로 올리거나 값이 이상하면 닫지 않는다', () => {
  assert.equal(shouldDismissSheet({ dy: -80, vy: -1 }), false);
  assert.equal(shouldDismissSheet({ dy: Number.NaN, vy: 1 }), false);
  assert.equal(shouldDismissSheet({ dy: 120, vy: Number.NaN }), false);
});

test('시트 끌기 시작: 아래로 6px 넘고 세로가 우세할 때만', () => {
  assert.equal(shouldStartSheetDrag({ dy: 6, dx: 0 }), false);
  assert.equal(shouldStartSheetDrag({ dy: 10, dx: 2 }), true);
  assert.equal(shouldStartSheetDrag({ dy: 10, dx: 30 }), false, '가로 스크롤에 양보한다');
  assert.equal(shouldStartSheetDrag({ dy: -20, dx: 0 }), false);
});
