import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { searchSheetHeight, searchSheetKeyboardOverlap } from './homeSheet';

/**
 * 2026-12-09 UI·검색창 전체 점검 11건 수정 회귀 검사.
 *
 * 숫자로 고정할 수 있는 것은 계산으로(검색 시트 높이), 화면 배치는 소스 구조로 확인한다.
 * 실제 기기 픽셀은 여기서 볼 수 없으므로, 고친 자리가 다시 예전 코드로 돌아가지 않게만 잠근다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

// iPhone 14급 실측에 가까운 값: 화면 844, 시트 컨테이너(탭바·배너 위) 651, 검색바+칩 153.
const SCREEN = 844;
const CONTAINER = 651;
const TOP_BAR = 153;
const KEYBOARD = 336;

test('A-1: 검색 시트 높이는 화면이 아니라 시트 컨테이너 기준으로 잡는다', () => {
  const plain = searchSheetHeight({ screenHeight: SCREEN, containerHeight: CONTAINER, topBarHeight: TOP_BAR });
  assert.equal(plain, Math.round(CONTAINER * 0.74)); // 482
  // 시트 윗변이 검색바·필터 칩(153) 아래에서 시작한다 → 검색창을 덮지 않는다.
  assert.ok(CONTAINER - plain > TOP_BAR, `시트 윗변 ${CONTAINER - plain} > 칩 아래 ${TOP_BAR}`);
});

test('A-1: 키보드는 시트 컨테이너 아래(탭바·배너)를 덮는 만큼만 보정한다', () => {
  const overlap = searchSheetKeyboardOverlap({ screenHeight: SCREEN, containerHeight: CONTAINER, keyboardHeight: KEYBOARD });
  assert.equal(overlap, KEYBOARD - (SCREEN - CONTAINER)); // 336 - 193 = 143
  // 키보드가 없으면 비울 것도 없다.
  assert.equal(searchSheetKeyboardOverlap({ screenHeight: SCREEN, containerHeight: CONTAINER, keyboardHeight: 0 }), 0);
  // 컨테이너가 화면과 같으면(탭바 없음) 키보드 전체가 가린다.
  assert.equal(searchSheetKeyboardOverlap({ screenHeight: 844, containerHeight: 844, keyboardHeight: 300 }), 300);

  const raised = searchSheetHeight({
    screenHeight: SCREEN, containerHeight: CONTAINER, topBarHeight: TOP_BAR, keyboardHeight: KEYBOARD,
  });
  // 키보드가 떠도 윗변이 검색바·칩을 넘지 않는다(예전에는 134px 잘렸다).
  assert.ok(CONTAINER - raised >= TOP_BAR + 8);
  assert.ok(raised >= plainWithoutKeyboard());
});

/** 키보드 없는 기준 높이(482). */
function plainWithoutKeyboard(): number {
  return searchSheetHeight({ screenHeight: SCREEN, containerHeight: CONTAINER, topBarHeight: TOP_BAR });
}

test('A-1: 검색 시트 높이는 컨테이너를 넘지 않고, 이상한 값에도 음수를 내지 않는다', () => {
  assert.ok(searchSheetHeight({ screenHeight: 844, containerHeight: 651, topBarHeight: 153, keyboardHeight: 900 }) <= 651);
  assert.equal(searchSheetHeight({ screenHeight: Number.NaN, keyboardHeight: 100 }), 0);
  assert.equal(searchSheetHeight({ screenHeight: 800, containerHeight: Number.NaN, keyboardHeight: 0 }), 592);
});

test('A-1·A-2: 홈 검색 시트는 컨테이너 높이·상단 바를 넘겨 계산하고, 검색 중에는 펼친 채로 둔다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /containerHeight: sheetContainerHeight/);
  assert.match(home, /topBarHeight,/);
  assert.match(home, /paddingBottom: searchKeyboardOverlap/);
  assert.match(home, /onLayout=\{\(event\) => setTopBarHeight\(/);
  // A-2: 손잡이 탭·드래그가 검색 결과를 0px로 접지 않는다.
  assert.match(home, /if \(mapSearchingRef\.current\) \{\n\s*changeSheet\('open'\);/);
});

test('B-1·B-2: 펼친 시트는 지도 도구 버튼을 숨기고, 알약은 시트 윗변에 붙는다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-15: `sheet !== 'open'` 만 보던 식은 카드가 목록에서 열린 상태(sheet=open)에서
  // 도구 버튼 3개를 통째로 숨겼다. 지금은 `mapControlsVisible` 한 곳에서 판단한다.
  assert.match(home, /showMapControls=\{mapControlsVisible\(\{ hasPreview, previewExpanded, sheet \}\)\}/);
  // 카드 높이에 도구 여백을 이중 가산하던 식이 남아 있지 않다.
  assert.doesNotMatch(home, /\(hasPreview \? previewHeight : 0\) \+ mapControlsBottom/);
  // 2026-12-15: 알약은 도구 버튼 높이(42px)를 더하지 않고, 시트·카드 윗변 + 12px 에 붙는다.
  assert.match(home, /const areaPillBottomPx = areaPillBottom\(\{/);
  assert.doesNotMatch(home, /mapControlsInset \+ 42/);
  // 시트가 실제로 차지하는 높이를 onLayout 으로 남겨 알약 계산에 넘긴다.
  assert.match(home, /setSheetHeight\(\(current\) => \(current === height \? current : height\)\)/);
  // 검색 시트가 키보드만큼 올라와도 알약이 검색바·칩 줄을 덮지 않는다.
  assert.match(home, /const areaPillCeiling = mapHeight > 0 && topBarHeight > 0/);
  assert.match(home, /bottom: areaPillBottomOffset/);
});

test('B-3: 전체화면 지도는 모서리를 깎지 않는다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /wrapper: \{ flex: 1 \}/);
});

test('C-1·C-2: 상세 사진 출처 줄을 카드가 자르지 않고, 하단 여백은 110px 이 아니다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.doesNotMatch(detail, /heroCard: \{ borderRadius[^}]*overflow: 'hidden'/);
  assert.doesNotMatch(detail, /insets\.bottom \+ 110/);
  // 2026-12-12 쏙핀식 하단 액션 바가 생겨, 스크롤 끝 여백은 바 높이에서 계산한 상수로 비운다.
  assert.match(detail, /const ACTION_BAR_CLEARANCE = 48 \+ 28 \+ 16/);
  assert.match(detail, /paddingBottom: insets\.bottom \+ ACTION_BAR_CLEARANCE/);
});

test('D-1: 로그인 화면 법적 링크는 홈 인디케이터 위로 띄운다', () => {
  const login = read('screens/LoginScreen.tsx');
  assert.match(login, /paddingBottom: insets\.bottom \+ spacing\.xl/);
});

test('E-1: 미니지도 핀은 고리 정중앙에 온다', () => {
  const mini = read('components/CoordinatePreviewMap.tsx');
  assert.match(mini, /pin: \{ position: 'absolute', alignSelf: 'center', top: '50%', marginTop: -11 \}/);
});

test('E-2: 폴더 탭 검색줄은 44px 지우기 버튼이 답답하지 않은 높이다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /feedSearch: \{ minHeight: 52/);
});

test('A-3: 하단 담기 탭에서도 링크로 담기·직접 검색 탭을 오갈 수 있다', () => {
  const sheet = read('components/PasteLinkSheet.tsx');
  assert.doesNotMatch(sheet, /api && initialSearchQuery !== null \? \(/);
  assert.match(sheet, /\{api \? \(\n\s*<SegmentedControl/);
});
