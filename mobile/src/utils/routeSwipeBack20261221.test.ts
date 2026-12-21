import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-21 서우 님 `0.2.0 (1571)` 실기기 피드백(IMG_9897) 회귀 검사.
 *
 * 동선 화면에서 지도를 왼쪽에서 오른쪽으로 끌면 최상위 `EdgeSwipeBack` 이 그 끌기를 가로채
 * 화면이 카드처럼 밀리며 홈으로 나갔다. 동선 화면은 가장자리 스와이프 래퍼 없이 바로 띄워
 * 지도 끌기를 지도에 넘기고, 닫기는 위쪽 `<` 버튼으로만 하게 잠근다.
 * Android 기기 뒤로가기(`useAndroidBack`)는 그대로 남는다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('동선 화면은 iOS 가장자리 스와이프 뒤로가기 래퍼로 감싸지 않는다', () => {
  const app = read('../App.tsx');
  const start = app.indexOf('{routeOpen ? (');
  const end = app.indexOf(') : partyCode ? (', start);
  assert.ok(start >= 0 && end > start, '동선 화면 분기를 찾지 못했다');
  const routeBlock = app.slice(start, end);

  assert.doesNotMatch(routeBlock, /<EdgeSwipeBack\b/, '지도 가로 끌기가 뒤로가기로 가로채진다');
  assert.match(routeBlock, /<ScreenEnter variant="push">/);
  assert.match(routeBlock, /<RouteScreen\b/);
  assert.match(routeBlock, /onClose=\{handleCloseRoute\}/);
  assert.match(app, /const handleCloseRoute = useCallback\(\(\) => setRouteOpen\(null\), \[\]\);/);
});

test('동선 화면 닫기는 위쪽 뒤로 버튼과 Android 기기 뒤로가기 모두 유지한다', () => {
  const screen = read('screens/RouteScreen.tsx');
  assert.match(
    screen,
    /accessibilityLabel="동선 닫기" onPress=\{onClose\}/,
    '상단 `<` 버튼으로 동선을 닫을 수 있어야 한다',
  );
  assert.match(
    screen,
    /if \(travelOpen\) \{\s*setTravelOpen\(false\);\s*return true;\s*\}\s*onClose\(\);\s*return true;/,
    'Android 뒤로가기는 이동 콘솔·가게 추가 시트를 먼저 닫고 동선 화면을 닫는다',
  );
});
