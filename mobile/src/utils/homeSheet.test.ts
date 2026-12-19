import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AREA_PILL_GAP,
  SHEET_OPEN_PERCENT,
  SHEET_SWIPE_THRESHOLD,
  areaPillBottom,
  showAreaSearchPill,
  collapseSheet,
  expandSheet,
  mapControlsBottom,
  mapControlsVisible,
  nextSheetForSwipe,
  nextSheetForTap,
  placeSheetSwipe,
  sheetIsMinimal,
  sheetShowsList,
  sheetShowsPreview,
  sheetToggleLabel,
  searchSheetHeight,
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
  // 2026-12-14: 머리말 둘째 줄(부제 + 파티·동선 알약)만큼 접힌 시트가 높아졌다.
  assert.equal(mapControlsBottom('min', Number.NaN), 124);
});

/**
 * 지도 도구 버튼 노출(2026-12-15).
 *
 * 실기기 `0.2.0 (1218)` 스크린숏: 목록에서 가게를 눌러 미리보기 카드가 뜬 화면에서 오른쪽
 * 도구 버튼 3개(전체 핀 보기·지점 골라 저장·내 위치)가 아예 보이지 않았다. 알약이 카드 윗변에서
 * 58px 떠 있던 것으로 보아 `previewHeight`(카드 높이)는 정상이었고, `sheet !== 'open'` 조건만
 * 거짓이 되어 버튼을 그리지 않은 것이었다 — 카드가 뜨면 목록 시트는 그려지지 않는데도
 * `sheet` 는 `open` 인 채로 남기 때문이다.
 */
test('지도 도구 버튼: 카드가 떠 있으면 시트 상태와 상관없이 지도 위에 남는다', () => {
  // 카드가 목록·검색에서 열리면 sheet 는 open 인 채로 남는다 — 그래도 보여야 한다.
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet: 'open' }), true);
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet: 'min' }), true);
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet: 'peek' }), true);
  // 펼친 카드는 화면을 덮으므로 숨긴다.
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: true, sheet: 'min' }), false);
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: true, sheet: 'open' }), false);
  // 카드가 없을 때는 목록 시트가 실제로 지도를 덮는 open 에서만 숨긴다.
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'open' }), false);
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'peek' }), true);
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'min' }), true);
});

/**
 * '이 지역 다시 찾기' 알약(2026-12-15).
 * 실기기 `0.2.0 (1218)` 에서 미리보기 카드가 뜼을 때 알약이 시트 윗변에서 58px 위에 붕 떴다
 * (`previewHeight + 8` + `42` + `8`). 알약은 이제 상태와 상관없이 시트 윗변 + 12px 이다.
 */
test('다시 찾기 알약: 늘 지금 시트(미리보기 카드) 윗변 + 12px 에 붙는다', () => {
  assert.equal(AREA_PILL_GAP, 12);

  // 미리보기 카드(실기기 1218 실측 189px) — 도구 버튼 42px 을 더하지 않는다.
  assert.equal(areaPillBottom({ mode: 'min', hasPreview: true, previewHeight: 189, sheetHeight: 124 }), 201);
  // 카드가 없으면 시트 실측 높이를 쓴다(min·peek).
  assert.equal(areaPillBottom({ mode: 'min', hasPreview: false, sheetHeight: 124 }), 136);
  assert.equal(areaPillBottom({ mode: 'peek', hasPreview: false, sheetHeight: 190 }), 202);
  // 펼친 시트는 실측이 있으면 실측(62% + 아래 여백), 없으면 openSheetTop 을 쓴다.
  assert.equal(areaPillBottom({ mode: 'open', hasPreview: false, sheetHeight: 536 }), 548);
  assert.equal(areaPillBottom({ mode: 'open', hasPreview: false, openSheetTop: 528 }), 540);
  // 미리보기 카드가 떠 있으면 시트 상태(min·peek·open)와 상관없이 카드 기준이다.
  for (const mode of ['min', 'peek', 'open'] as const) {
    assert.equal(areaPillBottom({ mode, hasPreview: true, previewHeight: 189, sheetHeight: 536, openSheetTop: 528 }), 201);
  }
});

test('다시 찾기 알약: 실측이 아직 없거나 이상해도 화면 밖으로 나가지 않는다', () => {
  // 측정 전(0)에는 예전과 같은 fallback(도구 여백)으로 돌아간다.
  assert.equal(areaPillBottom({ mode: 'min', hasPreview: false, sheetHeight: 0 }), 124 + AREA_PILL_GAP);
  assert.equal(areaPillBottom({ mode: 'peek', hasPreview: false }), 190 + AREA_PILL_GAP);
  assert.equal(areaPillBottom({ mode: 'open', hasPreview: false }), AREA_PILL_GAP);
  // NaN·음수도 0 으로 보아 여백만 남긴다.
  assert.equal(areaPillBottom({ mode: 'min', hasPreview: true, previewHeight: Number.NaN }), AREA_PILL_GAP);
  assert.equal(areaPillBottom({ mode: 'min', hasPreview: false, sheetHeight: -40 }), 124 + AREA_PILL_GAP);
  // 옛 식(도구 버튼 42px 이중 가산)보다 항상 42px 이상 낮다 — 알약이 떠 보이지 않는다.
  const card = 189;
  assert.ok(areaPillBottom({ mode: 'min', hasPreview: true, previewHeight: card }) <= card + AREA_PILL_GAP);
});

test('searchSheetHeight: 키보드가 뜨면 그만큼 시트를 올려 결과를 가리지 않는다', () => {
  const plain = searchSheetHeight({ screenHeight: 800 });
  assert.equal(plain, 592); // 800 * 0.74
  const short = searchSheetHeight({ screenHeight: 640, short: true });
  assert.equal(short, 416); // 640 * 0.65
  const withKeyboard = searchSheetHeight({ screenHeight: 800, keyboardHeight: 300 });
  assert.equal(withKeyboard, 800 - 12); // 기본 + 300 이 천장에 닿는다
  const mid = searchSheetHeight({ screenHeight: 1000, topInset: 44, keyboardHeight: 100 });
  assert.equal(mid, 740 + 100);
});

test('searchSheetHeight: 천장(상태바·헤더 여백)을 넘지 않고 이상한 값에 음수를 내지 않는다', () => {
  assert.equal(searchSheetHeight({ screenHeight: 700, topInset: 40, keyboardHeight: 900 }), 700 - 40 - 12);
  assert.equal(searchSheetHeight({ screenHeight: Number.NaN, keyboardHeight: 100 }), 0);
  assert.equal(searchSheetHeight({ screenHeight: 800, keyboardHeight: -50 }), 592);
});


test('다시 찾기: 장소 카드를 열면 카운트·활성 필터와 관계없이 가린다', () => {
  const map = { hasPreview: false, showMapSearch: false, active: true, count: 1 };
  assert.equal(showAreaSearchPill(map), true);
  assert.equal(showAreaSearchPill({ ...map, hasPreview: true }), false);
  assert.equal(showAreaSearchPill({ ...map, hasPreview: true, bboxFilter: '1,2,3,4' }), false);
  assert.equal(showAreaSearchPill({ ...map, count: 0, bboxFilter: '1,2,3,4' }), true);
  assert.equal(showAreaSearchPill({ ...map, count: 0 }), false);
  assert.equal(showAreaSearchPill({ ...map, showMapSearch: true }), false);
  assert.equal(showAreaSearchPill({ ...map, active: false }), false);
  assert.equal(showAreaSearchPill({ ...map, folderId: 'folder' }), false);
});
