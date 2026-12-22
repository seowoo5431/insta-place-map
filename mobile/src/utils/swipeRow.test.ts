import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SWIPE_ACTIONS_WIDTH,
  SWIPE_ACTION_WIDTH,
  SWIPE_START_THRESHOLD,
  swipeRowReveal,
  swipeRowSettle,
  swipeRowShouldCapture,
} from './swipeRow';

/**
 * 2026-12-21 서우 님 추가 지시 회귀 검사.
 *
 * 1) 홈 화면 펼친 `담은 곳` 목록 행을 왼쪽으로 밀면 `폴더`·`삭제` 두 액션이 나온다.
 *    세로 스크롤(FlatList)과 충돌하지 않게 가로 이동이 세로보다 확실히 클 때만 잡는다.
 * 2) 동선은 따로 `최적 순서`를 누르지 않아도 추가·제거 시 기본 최적 순서가 적용된다.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const readMobile = (relative: string) => readFileSync(join(mobileRoot, relative), 'utf8');

test('스와이프 크기: 액션 두 개(폴더·삭제)가 76px씩 합쳐 152px 을 드러낸다', () => {
  assert.equal(SWIPE_ACTION_WIDTH, 76);
  assert.equal(SWIPE_ACTIONS_WIDTH, SWIPE_ACTION_WIDTH * 2);
  assert.equal(SWIPE_ACTIONS_WIDTH, 152);
  assert.equal(SWIPE_START_THRESHOLD, 8);
});

test('세로 스크롤과 충돌하지 않는다: 가로 이동이 세로의 1.2배보다 커야 스와이프로 잡는다', () => {
  // 세로 스크롤: dx 가 작고 dy 가 크면 행 스와이프를 잡지 않는다.
  assert.equal(swipeRowShouldCapture(-30, -80, false), false);
  assert.equal(swipeRowShouldCapture(-40, -40, false), false);
  assert.equal(swipeRowShouldCapture(0, -120, false), false);
  // 가로 스와이프: dx 가 dy 보다 확실히 크면 잡는다.
  assert.equal(swipeRowShouldCapture(-60, -20, false), true);
  assert.equal(swipeRowShouldCapture(-30, 5, false), true);
  // 닫힌 행은 왼쪽으로 미는 동작만 잡는다(오른쪽 스와이프는 무시).
  assert.equal(swipeRowShouldCapture(40, 5, false), false);
  // 열린 행은 오른쪽으로 밀어 닫는 동작도 잡는다.
  assert.equal(swipeRowShouldCapture(40, 5, true), true);
  // 작은 흔들림·잘못된 값은 무시.
  assert.equal(swipeRowShouldCapture(-8, 0, false), false);
  assert.equal(swipeRowShouldCapture(-20, Number.NaN, false), false);
  assert.equal(swipeRowShouldCapture(Number.NaN, 0, true), false);
});

test('드래그 위치는 0(닫힘)~-152(열림) 안에 가둔다', () => {
  assert.equal(swipeRowReveal(-50, false), -50);
  assert.equal(swipeRowReveal(-500, false), -SWIPE_ACTIONS_WIDTH);
  assert.equal(swipeRowReveal(30, false), 0);
  assert.equal(swipeRowReveal(30, true), -SWIPE_ACTIONS_WIDTH + 30);
  assert.equal(swipeRowReveal(-20, true), -SWIPE_ACTIONS_WIDTH);
  assert.equal(swipeRowReveal(500, true), 0);
  assert.equal(swipeRowReveal(Number.NaN, false), 0);
  assert.equal(swipeRowReveal(Number.NaN, true), -SWIPE_ACTIONS_WIDTH);
});

test('손을 떼면 절반을 넘거나 빠르게 튕긴 쪽으로 붙는다', () => {
  // 닫힌 행: 절반 넘게 밀면 열림, 조금 밀면 닫힘.
  assert.equal(swipeRowSettle(-100, 0, false), true);
  assert.equal(swipeRowSettle(-20, 0, false), false);
  // 짧게 밀어도 왼쪽으로 빠르게 튕기면 열림.
  assert.equal(swipeRowSettle(-10, -1.2, false), true);
  // 열린 행: 오른쪽으로 절반 넘게 밀거나 빠르게 닫으면 닫힘.
  assert.equal(swipeRowSettle(100, 0, true), false);
  assert.equal(swipeRowSettle(30, 1.0, true), false);
  // 열린 행을 살짝 흔들면 그대로 열려 있다.
  assert.equal(swipeRowSettle(10, 0, true), true);
  assert.equal(swipeRowSettle(0, 0, true), true);
});

test('행 컴포넌트: 오른쪽에 폴더·삭제 액션을 두고 가로 드래그로만 움직인다', () => {
  const row = readMobile('src/components/SwipeablePlaceRow.tsx');
  assert.match(row, /swipeRowShouldCapture\(gesture\.dx, gesture\.dy, open\)/);
  assert.match(row, /onMoveShouldSetPanResponderCapture/);
  assert.match(row, /swipeRowReveal\(gesture\.dx, open\)/);
  assert.match(row, /swipeRowSettle\(gesture\.dx, gesture\.vx, open\)/);
  assert.match(row, /<Text kind="tight" style=\{styles\.folderText\}>폴더<\/Text>/);
  assert.match(row, /<Text kind="tight" style=\{styles\.deleteText\}>삭제<\/Text>/);
  assert.match(row, /accessibilityLabel=\{`\$\{place\.name\} 폴더에 담기`\}/);
  assert.match(row, /accessibilityLabel=\{`\$\{place\.name\} 삭제`\}/);
});

test('홈 펼친 목록: 한 행만 열리고, 다른 행 탭·스크롤·접기에서 닫힌다', () => {
  const home = readMobile('src/screens/HomeScreen.tsx');
  assert.match(home, /const \[swipeOpenId, setSwipeOpenId\] = useState<string \| null>\(null\)/);
  assert.match(home, /extraData=\{swipeOpenId\}/);
  assert.match(home, /onScrollBeginDrag=\{\(\) => \{ if \(swipeOpenId\) setSwipeOpenId\(null\); \}\}/);
  assert.match(home, /open=\{swipeOpenId === place\.id\}/);
  // 2026-12-23 성능: 행마다 새 콜백을 만들지 않고 고정 핸들러를 SavedMapRow 에 넘긴다.
  assert.match(home, /const handleSwipeOpenChange = useCallback\(\(placeId: string, next: boolean\) => \{\n\s*setSwipeOpenId\(next \? placeId : \(current\) => \(current === placeId \? null : current\)\);/);
  assert.match(home, /onOpenChange=\{handleSwipeOpenChange\}/);
  // 열린 행이나 다른 행을 탭하면 상세 대신 먼저 닫는다.
  assert.match(home, /if \(swipeOpenId\) \{ setSwipeOpenId\(null\); return; \}\n\s*openSavedPreview\(place\);/);
  // 목록이 접히면 열린 행을 닫는다.
  assert.match(home, /if \(!expanded\) setSwipeOpenId\(null\);/);
  // 스와이프 폴더: 기존 BulkFolderSheet 를 한 곳 분량으로 연다.
  assert.match(home, /const handleRowFolder = useCallback\(\(place: Place\) => \{\n\s*setSwipeOpenId\(null\);\n\s*setRowFolderPlace\(place\);\n\s*\}, \[\]\);/);
  assert.match(home, /onFolder=\{handleRowFolder\}/);
  assert.match(home, /visible=\{Boolean\(rowFolderPlace\)\}/);
  assert.match(home, /placeIds=\{rowFolderPlace \? \[rowFolderPlace\.id\] : \[\]\}/);
});

test('스와이프 삭제: 한 번 확인한 뒤 기존 삭제 흐름(5초 되돌리기 포함)으로 넘긴다', () => {
  const home = readMobile('src/screens/HomeScreen.tsx');
  const app = readMobile('App.tsx');
  assert.match(home, /const deleteSwipePlace = useCallback\(\(place: Place\) => \{/);
  assert.match(home, /confirmAction\(\{\n\s*title: `\$\{place\.name\} 장소를 지울까요\?`/);
  assert.match(home, /if \(onRequestDelete\) \{\n\s*onRequestDelete\(place\);\n\s*return;\n\s*\}/);
  assert.match(home, /onDelete=\{deleteSwipePlace\}/);
  // App 이 기존 5초 되돌리기 삭제(handleDeleteRequest)를 그대로 넘긴다.
  assert.match(app, /onRequestDelete=\{handleDeleteRequest\}/);
});

test('폴더·삭제 액션: 76px 풀높이 블록이 행 오른쪽 끝에 나란히 붙는다(2026-12-22 개편)', () => {
  const row = readMobile('src/components/SwipeablePlaceRow.tsx');
  // 0.2.0 (1621) 스크린샷: 버튼이 20px 세로 알약으로 찌그러졌다. 원인은 PressableScale 이 style 을
  // 안쪽 Animated.View 에 넣어 flex:1 이 바깥 터치 영역에 닿지 않은 것 — 폭은 containerStyle 로 준다.
  const slots = row.match(/containerStyle=\{\s*styles\.actionSlot\s*\}/g) ?? [];
  const deleteSlots = row.match(/containerStyle=\{\[styles\.actionSlot, styles\.deleteSlot\]\}/g) ?? [];
  assert.equal(slots.length + deleteSlots.length, 2, '두 버튼 모두 바깥 터치 영역에 actionSlot(고정 폭)을 준다');
  assert.match(row, /actionSlot: \{ width: SWIPE_ACTION_WIDTH \}/);
  assert.match(row, /import \{[\s\S]*SWIPE_ACTION_WIDTH[\s\S]*\} from '\.\.\/utils\/swipeRow'/);
  // 두 블록이 합쳐 SWIPE_ACTIONS_WIDTH 를 정확히 채우고, 행 높이를 꽉 채워 오른쪽 끝에 붙는다.
  assert.match(row, /actions: \{\n\s*position: 'absolute',\n\s*right: 0,\n\s*top: 0,\n\s*bottom: 0,\n\s*width: SWIPE_ACTIONS_WIDTH,/);
  const actionsBlock = row.slice(row.indexOf('actions: {'), row.indexOf('actionSlot:'));
  assert.doesNotMatch(actionsBlock, /padding|gap|margin/i, '액션 컨테이너에 여백·간격을 두지 않는다(풀블리드)');
  // 안쪽 면은 터치 영역을 꽉 채우고, 둥근 모서리 없이 가운데 정렬.
  assert.match(row, /action: \{\n\s*flex: 1,\n\s*alignItems: 'center',\n\s*justifyContent: 'center',\n\s*gap: 8,/);
  assert.doesNotMatch(row, /borderRadius/);
  // 두 블록 사이 2px 흰 틈.
  assert.match(row, /deleteSlot: \{ borderLeftWidth: 2, borderLeftColor: colors\.surface \}/);
  // 2026-12-22 언슬롭 1차: 폴더는 중립 회색 면 + 잉크 글씨, 삭제는 단색 danger + 흰 글씨.
  assert.match(row, /folderAction: \{ backgroundColor: colors\.surfaceMuted \}/);
  assert.match(row, /deleteAction: \{ backgroundColor: colors\.danger \}/);
  assert.match(row, /folderText: \{ \.\.\.typography\.small, color: colors\.ink, fontFamily: fontFamily\.bold \}/);
  assert.match(row, /deleteText: \{ \.\.\.typography\.small, color: colors\.onPrimary, fontFamily: fontFamily\.bold \}/);
  assert.match(row, /<Ionicons name="folder-outline" size=\{20\} color=\{colors\.ink\} \/>/);
  assert.match(row, /<Ionicons name="trash-outline" size=\{20\} color=\{colors\.onPrimary\} \/>/);
  // 밀려난 행 본문은 불투명 흰 면이라 뒤 주소가 비쳐 보이지 않는다.
  assert.match(row, /wrap: \{ position: 'relative', overflow: 'hidden', backgroundColor: colors\.surface \}/);
  assert.match(row, /content: \{ backgroundColor: colors\.surface \}/);
});

test('폴더 상세 시트: 삭제는 형제 버튼과 같은 높이의 연한 빨강 알약으로 낮춰 조화를 맞춘다', () => {
  const folders = readMobile('src/screens/FoldersScreen.tsx');
  // 폴더 상세 시트의 액션은 모두 같은 size="sm" 이고 삭제는 Button 기본 danger(연한 빨강 배경 + 빨강 글씨).
  assert.match(folders, /<Button label="삭제" variant="danger" size="sm" disabled=\{busy\} onPress=\{\(\) => requestDelete\(memberFolder\)\} \/>/);
  const sheetActions = folders.slice(folders.indexOf('styles.detailActions'));
  const rowEnd = sheetActions.indexOf('detailList');
  const row = sheetActions.slice(0, rowEnd);
  for (const label of ['동선', '공유', '수정', '삭제']) {
    assert.match(row, new RegExp(`label="${label}"[^>]*size="sm"`), `${label} 버튼이 형제와 같은 높이다`);
  }
  // 삭제 확인 경고창과 실제 삭제 흐름은 그대로다.
  assert.match(folders, /confirmAction\(\{\n\s*title: '폴더를 삭제할까요\?'/);
  assert.match(folders, /await api\.deleteFolder\(folder\.id\)/);
  // 액션 줄은 시트 머리·목록과 같은 좌우 여백을 쓴다.
  assert.match(folders, /detailActions: \{ paddingHorizontal: spacing\.screen/);
});

test('동선 최적화 기본 적용: 추가·제거가 최적화 함수를 거치고, 수동 최적 순서 버튼도 남는다', () => {
  const edit = readMobile('src/utils/routeEdit.ts');
  assert.match(edit, /function optimizeKeepingStart/);
  assert.match(edit, /case 'remove':[\s\S]{0,400}?optimizeKeepingStart\(remaining, state\.stops\[0\]\?\.id\)/);
  assert.match(edit, /case 'add':[\s\S]{0,500}?optimizeKeepingStart\(next, state\.stops\[0\]\?\.id\)/);
  // 수동 위·아래 바꾸기는 최적화를 부르지 않는다(사용자가 바꾼 순서 유지).
  assert.match(edit, /case 'moveUp':[\s\S]{0,160}?return \{ stops: swap\(state\.stops, index, index - 1\), notice: null \};/);
  assert.match(edit, /case 'moveDown':[\s\S]{0,200}?return \{ stops: swap\(state\.stops, index, index \+ 1\), notice: null \};/);
  // 동선 화면의 수동 `최적 순서` 버튼은 그대로다.
  const screen = readMobile('src/screens/RouteScreen.tsx');
  assert.match(screen, /accessibilityLabel="최적 순서로 다시 정렬"/);
  assert.match(screen, /dispatch\(\{ type: 'optimize' \}\)/);
  assert.match(screen, /<Text style=\{styles\.footerSecondaryText\}>최적 순서<\/Text>/);
});
