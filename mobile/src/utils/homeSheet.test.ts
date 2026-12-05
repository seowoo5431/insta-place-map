import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SHEET_OPEN_PERCENT,
  SHEET_SWIPE_THRESHOLD,
  collapseSheet,
  expandSheet,
  mapControlsBottom,
  nextSheetForSwipe,
  nextSheetForTap,
  placeSheetSwipe,
  sheetIsMinimal,
  sheetShowsList,
  sheetShowsPreview,
  sheetToggleLabel,
  swipeIntent,
} from './homeSheet';

/**
 * 홈 하단 시트 3단계 회귀 검사.
 * 사용자가 “지도만 크게 볼 수 있게 시트가 안 내려간다”고 한 문제를 숫자로 고정한다.
 */

test('swipeIntent: 28px 문턱값, 그 안은 탭으로 본다', () => {
  assert.equal(swipeIntent(0), 'none');
  assert.equal(swipeIntent(28), 'none');
  assert.equal(swipeIntent(-28), 'none');
  assert.equal(swipeIntent(29), 'down');
  assert.equal(swipeIntent(-29), 'up');
  assert.equal(swipeIntent(Number.NaN), 'none');
  assert.equal(swipeIntent(100, Number.NaN), 'down');
});

test('아래로 밀면 open → peek → min, min에서 멈춘다', () => {
  assert.equal(collapseSheet('open'), 'peek');
  assert.equal(collapseSheet('peek'), 'min');
  assert.equal(collapseSheet('min'), 'min');

  assert.equal(nextSheetForSwipe('open', 60), 'peek');
  assert.equal(nextSheetForSwipe('peek', 60), 'min');
  assert.equal(nextSheetForSwipe('min', 200), 'min');
});

test('위로 밀면 min → peek → open, open에서 멈춘다', () => {
  assert.equal(expandSheet('min'), 'peek');
  assert.equal(expandSheet('peek'), 'open');
  assert.equal(expandSheet('open'), 'open');

  assert.equal(nextSheetForSwipe('min', -60), 'peek');
  assert.equal(nextSheetForSwipe('peek', -60), 'open');
  assert.equal(nextSheetForSwipe('open', -200), 'open');
});

test('작은 흔들림은 상태를 바꾸지 않는다', () => {
  for (const mode of ['min', 'peek', 'open'] as const) {
    assert.equal(nextSheetForSwipe(mode, 10), mode);
    assert.equal(nextSheetForSwipe(mode, -10), mode);
    assert.equal(nextSheetForSwipe(mode, 0), mode);
  }
  assert.equal(SHEET_SWIPE_THRESHOLD, 28);
});

test('장소 카드는 펼치기·접기·닫기를 한 번에 한 단계씩 처리한다', () => {
  assert.equal(placeSheetSwipe(false, -80, -0.25), 'expand');
  assert.equal(placeSheetSwipe(true, 70, 0.35), 'collapse');
  assert.equal(placeSheetSwipe(false, 70, 0.35), 'dismiss');
  assert.equal(placeSheetSwipe(true, -160, -1.1), 'settle');
});

test('짧고 빠른 스와이프만 인정하고 반대 방향으로 놓거나 작은 흔들림은 제자리에 둔다', () => {
  assert.equal(placeSheetSwipe(false, -14, -0.9), 'expand');
  assert.equal(placeSheetSwipe(false, -14, 0.9), 'settle');
  assert.equal(placeSheetSwipe(false, 8, 1.4), 'settle');
  assert.equal(placeSheetSwipe(true, 15, 0.2), 'settle');
});

test('손잡이 탭: open → peek → min → peek 로 자연스럽게 오간다', () => {
  assert.equal(nextSheetForTap('open'), 'peek');
  assert.equal(nextSheetForTap('peek'), 'min');
  assert.equal(nextSheetForTap('min'), 'peek');
  assert.equal(nextSheetForTap(nextSheetForTap(nextSheetForTap('open'))), 'peek');
});

test('상태별 렌더 판단과 접근성 문구', () => {
  assert.equal(sheetShowsList('open'), true);
  assert.equal(sheetShowsList('peek'), false);
  assert.equal(sheetShowsPreview('peek'), true);
  assert.equal(sheetShowsPreview('min'), false);
  assert.equal(sheetIsMinimal('min'), true);
  assert.equal(sheetIsMinimal('peek'), false);

  assert.equal(sheetToggleLabel('open'), '저장한 곳 목록 접기');
  assert.equal(sheetToggleLabel('peek'), '지도만 크게 보기');
  assert.equal(sheetToggleLabel('min'), '저장한 곳 미리보기 펼치기');
  assert.equal(SHEET_OPEN_PERCENT, 62);
});

test('지도 컨트롤 여백: 시트를 접을수록 지도를 더 쓴다', () => {
  assert.ok(mapControlsBottom('min', 20) < mapControlsBottom('peek', 20));
  assert.ok(mapControlsBottom('peek', 20) < mapControlsBottom('open', 20));
  assert.equal(mapControlsBottom('peek', 20), 210);
  assert.equal(mapControlsBottom('min', Number.NaN), 92);
});
