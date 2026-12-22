import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SHEET_OPEN_PERCENT,
  SHEET_SWIPE_THRESHOLD,
  collapseSheet,
  expandSheet,
  mapControlsBottom,
  mapControlsVisible,
  nextSheetForSwipe,
  nextSheetForTap,
  placeSheetSwipe,
  sheetShowsList,
  sheetShowsPreview,
  sheetToggleLabel,
  searchSheetHeight,
  swipeIntent,
} from './homeSheet';

/**
 * 홈 하단 시트 2단계 회귀 검사 (2026-12-21 서우 님 지시).
 *
 * "접은카드 2동작으로 끝나게끔만들어줘. 최소로접은 카드는 필요없지않아?
 * 3단계가아니라 카드는 1번만펼쳐도되는유아이로바꿔"
 *
 * 예전 3단계(min 최소 접힘 → peek 가로 카드 → open 전체 목록)에서 최소 접힘을 없애고,
 * 기본 접힘(peek, 가로 미리보기 카드가 보이는 상태) ↔ 전체 목록(open) 2단계만 남긴다.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

test('swipeIntent: 28px 문턱값, 그 안은 탭으로 본다', () => {
  assert.equal(swipeIntent(0), 'none');
  assert.equal(swipeIntent(28), 'none');
  assert.equal(swipeIntent(-28), 'none');
  assert.equal(swipeIntent(29), 'down');
  assert.equal(swipeIntent(-29), 'up');
  assert.equal(swipeIntent(Number.NaN), 'none');
  assert.equal(swipeIntent(100, Number.NaN), 'down');
});

test('2단계: 아래로 밀면 open → peek 한 번에, peek 아래로는 없다', () => {
  assert.equal(collapseSheet('open'), 'peek');
  assert.equal(collapseSheet('peek'), 'peek');

  assert.equal(nextSheetForSwipe('open', 60), 'peek');
  assert.equal(nextSheetForSwipe('peek', 60), 'peek');
  assert.equal(nextSheetForSwipe('peek', 200), 'peek');
});

test('2단계: 위로 밀면 peek → open 한 번에, open에서 멈춘다', () => {
  assert.equal(expandSheet('peek'), 'open');
  assert.equal(expandSheet('open'), 'open');

  assert.equal(nextSheetForSwipe('peek', -60), 'open');
  assert.equal(nextSheetForSwipe('open', -200), 'open');
});

test('작은 흔들림은 상태를 바꾸지 않는다', () => {
  for (const mode of ['peek', 'open'] as const) {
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

test('손잡이·접기 버튼 탭: open ↔ peek 를 한 번에 오간다(2단계)', () => {
  assert.equal(nextSheetForTap('open'), 'peek');
  assert.equal(nextSheetForTap('peek'), 'open');
  // 연속으로 눌러도 두 상태만 돈다.
  assert.equal(nextSheetForTap(nextSheetForTap('open')), 'open');
  assert.equal(nextSheetForTap(nextSheetForTap(nextSheetForTap('open'))), 'peek');
});

test('상태별 렌더 판단과 접근성 문구 — 기본(peek)에서 가로 미리보기 카드를 보여 준다', () => {
  assert.equal(sheetShowsList('open'), true);
  assert.equal(sheetShowsList('peek'), false);
  assert.equal(sheetShowsPreview('peek'), true);
  assert.equal(sheetShowsPreview('open'), false);

  assert.equal(sheetToggleLabel('open'), '저장한 곳 목록 접기');
  assert.equal(sheetToggleLabel('peek'), '저장한 곳 목록 펼치기');
  assert.equal(SHEET_OPEN_PERCENT, 62);
});

test('지도 컨트롤 여백: 기본 접힘은 가로 카드 높이(190) 위에, 펼침은 그보다 위에 둔다', () => {
  assert.ok(mapControlsBottom('peek', 20) < mapControlsBottom('open', 20));
  assert.equal(mapControlsBottom('peek', 20), 210);
  assert.equal(mapControlsBottom('peek', Number.NaN), 190);
  assert.equal(mapControlsBottom('open', Number.NaN), 260);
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
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet: 'peek' }), true);
  // 펼친 카드는 화면을 덮으므로 숨긴다.
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: true, sheet: 'peek' }), false);
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: true, sheet: 'open' }), false);
  // 카드가 없을 때는 목록 시트가 실제로 지도를 덮는 open 에서만 숨긴다.
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'open' }), false);
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'peek' }), true);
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

// ── 2026-12-21 2단계 개편 회귀 ───────────────────────────────────────────────

test('3단계의 흔적이 남아 있지 않다: 시트 유틸·홈 화면에 min/minimal 단계가 없다', () => {
  const util = read('utils/homeSheet.ts');
  const home = read('screens/HomeScreen.tsx');
  // 타입과 전이 모두 peek·open 둘만 쓴다.
  assert.match(util, /export type SheetMode = 'peek' \| 'open';/);
  assert.equal(/['"]min['"]/.test(util), false, 'homeSheet 에 min 단계가 남아 있다');
  assert.equal(/sheetIsMinimal|minimalEmpty|sheetMin\b/.test(home), false, 'HomeScreen 에 최소 접힘 단계가 남아 있다');
  assert.equal(/changeSheet\('min'\)/.test(home), false, 'HomeScreen 이 min 으로 내려간다');
});

test('기본 상태는 가로 미리보기 카드가 보이는 peek — 화면을 열자마자 peek 이다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /useState<SheetMode>\('peek'\)/);
  assert.match(home, /useRef<SheetMode>\('peek'\)/);
  // 기본(peek)에서 가로 미리보기 카드(+N·전체 N곳)를 그린다.
  assert.match(home, /: expanded \? \(/);
  assert.match(home, /<View style=\{styles\.peekRow\}>/);
  assert.match(home, /<Text style=\{styles\.peekMoreText\}>\+\{places\.length - 2\}<\/Text>/);
  assert.match(home, /전체 \{total\}곳/);
});

test('펼침·접기 버튼과 지도 빈 곳 탭은 2단계 안에서만 돈다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 헤더의 동그란 버튼: open 이면 접기(chevron-down), peek 이면 펼치기(chevron-up).
  assert.match(home, /onClose=\{showMapSearch \? exitMapSearch : toggleSheet\}/);
  assert.match(home, /closeLabel=\{showMapSearch \? '검색 닫기' : expanded \? '목록 접기' : '목록 펼치기'\}/);
  assert.match(home, /closeIcon=\{showMapSearch \? 'close' : expanded \? 'chevron-down' : 'chevron-up'\}/);
  // 지도 빈 곳 탭은 펼친 목록만 기본 접힘으로 내린다(이미 기본 접힘이면 아무 일도 없다).
  assert.match(home, /if \(sheet === 'open'\) changeSheet\('peek'\);/);
  // 핀·이름표를 눌러 카드를 열 때도 min 이 아니라 기본 접힘으로 내린다.
  assert.match(home, /if \(fromMap\) changeSheet\('peek'\)/);
  // 안드로이드 뒤로가기는 펼침만 한 번 접는다.
  assert.match(home, /if \(sheet === 'open'\) \{\n\s*sheetRef\.current = 'peek';\n\s*setSheet\('peek'\);\n\s*return true;\n\s*\}/);
});

test('검색을 닫으면 기본 접힘으로 돌아오고, 검색 중에는 펼친 상태를 지킨다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-23 성능: 지도 콜백으로 고정하도록 useCallback 으로 바뀌어 꼬리(의존성 배열)까지 내준다.
  assert.match(home, /const exitMapSearch = useCallback\(\(\) => \{[\s\S]{0,200}?changeSheet\('peek'\);\n\s*\}, \[[^\]]*\]\);/);
  assert.match(home, /if \(mapSearchingRef\.current\) \{\n\s*changeSheet\('open'\);/);
});
