import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 출시 전 QA(2026-12-06)에서 고친 작은 결함들의 회귀 검사.
 *
 * 화면 상태(훅) 안에서만 일어나는 일이라 렌더 테스트 대신, 고친 코드가 다시 되돌아가지
 * 않았는지 소스로 고정한다(다른 화면 감사 테스트와 같은 방식).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const read = (relative: string) => readFileSync(`${SRC}${relative}`, 'utf8');

test('AppImage: uri 가 바뀌면 실패 상태를 되돌린다', () => {
  const text = read('components/AppImage.tsx');
  assert.match(text, /useEffect\(\(\) => \{\s*setFailed\(false\);\s*\}, \[uri\]\)/);
});

test('usePlaces: 가격 필터·검색어가 켜지면 오프라인 캐시(무필터)를 깔지 않는다', () => {
  const text = read('hooks/usePlaces.ts');
  const isBase = /const isBase =[\s\S]{0,400}?;/.exec(text)?.[0] ?? '';
  assert.match(isBase, /filter\.priceFilter/);
  assert.match(isBase, /!query/);
});

test('HomeScreen: "지금 영업 중"은 60곳에서 끊지 않고 20곳씩 끝까지 받는다', () => {
  const text = read('screens/HomeScreen.tsx');
  assert.doesNotMatch(text, /\.slice\(0, 60\)/);
  assert.match(text, /HOURS_BATCH_SIZE = 20/);
  assert.match(text, /start \+= HOURS_BATCH_SIZE/);
});

test('HomeScreen: 지도 자동 맞춤 키에 영업중·가격·동네·세부업종이 들어간다', () => {
  const text = read('screens/HomeScreen.tsx');
  const key = /autoFitKey=\{`([^`]+)`\}/.exec(text)?.[1] ?? '';
  for (const token of ['openNow', 'priceFilter', 'regionFilter', 'subCategoryFilter']) {
    assert.ok(key.includes(token), `autoFitKey 에 ${token} 이 없다: ${key}`);
  }
});

test('IAP: 성공했을 때만 initialized 를 세우고, 동시 호출은 하나로 합친다', () => {
  const text = read('services/iap.ts');
  const body = /export async function initializeIap[\s\S]*?\n\}/.exec(text)?.[0] ?? '';
  assert.match(body, /if \(initialized\) return available;/);
  // 함수 첫 줄에서 바로 true 로 만들던 예전 코드가 돌아오면 실패한다.
  assert.doesNotMatch(body, /initialized = true;\s*\n\s*if \(inStoreClient/);
  assert.match(body, /if \(inFlight\) return inFlight;/);
  assert.match(body, /if \(available\) \{\s*initialized = true;/);
});

test('공유된 장소 딥링크 화면이 붙어 있다', () => {
  const app = readFileSync(`${SRC}../App.tsx`, 'utf8');
  assert.match(app, /parseSharedPlaceDeepLink/);
  assert.match(app, /<SharedPlaceScreen/);
});

// --------------------------------------------------------------------------- //
// 2026-12-08 UI·오류 전수 점검에서 고친 것들
// --------------------------------------------------------------------------- //

test('스낵바는 하단 탭 바(와 광고) 위로 띄운다', () => {
  const app = readFileSync(`${SRC}../App.tsx`, 'utf8');
  const snackbar = /<Snackbar[\s\S]{0,900}?\/>/.exec(app)?.[0] ?? '';
  // 탭 바가 보일 때 bottomOffset 을 주지 않으면 탭·담기 버튼을 덮어 누를 수 없다.
  assert.match(snackbar, /bottomOffset=\{showTabs \? 51 \+ spacing\.md/);
  assert.match(snackbar, /ADMOB_ENABLED && !adFree \? 96 : 0/);
});

test('5초 안에 여러 곳을 지워도 각각 되돌릴 수 있다', () => {
  const app = readFileSync(`${SRC}../App.tsx`, 'utf8');
  // 예전에는 pendingDelete(한 개)라 두 번째 삭제가 첫 번째 되돌리기를 덮었다.
  assert.match(app, /pendingDeletes = useRef\(new Map/);
  assert.match(app, /onAction: \(\) => undoDelete\(place\)/);
});

test('폴더를 나가거나 화면이 가려지면 다중 선택을 끝낸다', () => {
  const home = read('screens/HomeScreen.tsx');
  const close = /const closeSavedFolder = \(\) => \{[\s\S]*?\n  \};/.exec(home)?.[0] ?? '';
  assert.match(close, /setSelectedIds\(new Set\(\)\)/);
  assert.match(home, /if \(!active\) setSelectedIds\(new Set\(\)\)/);
  // 선택 바가 마지막 줄을 가리지 않게 아래 여백을 준다.
  assert.match(home, /savedContentSelecting: \{ paddingBottom: 108 \}/);
});

test('공유 링크 만들기는 배지 공개 스위치(includeVisits)를 즉시 반영한다', () => {
  const screen = read('screens/ShareMapScreen.tsx');
  const create = /const create = useCallback\([\s\S]*?\n  \);/.exec(screen)?.[0] ?? '';
  assert.match(create, /include_visits: includeVisits/);
  assert.match(create, /\}, \[api, description, effectiveTitle, includeNotes, includeVisits,/);
});

test('공유 코드 칸에는 8자 코드와 받은 링크를 모두 넣을 수 있다', () => {
  const folders = read('screens/FoldersScreen.tsx');
  assert.match(folders, /parseFolderDeepLink\(input\) \?\? parseFolderDeepLink\(buildFolderDeepLink\(input\)\)/);
  assert.match(folders, /maxLength=\{120\}/);
});

test('계정 통계를 못 읽으면 스피너 대신 안내와 재시도를 보여 준다', () => {
  const account = read('screens/AccountScreen.tsx');
  assert.match(account, /setMeError\(toUserMessage\(err\)\)/);
  assert.match(account, /통계를 불러오지 못했어요/);
  assert.match(account, /다시 불러오기/);
});

test('위젯 담기 링크와 초대 링크를 앱이 처리한다', () => {
  const app = readFileSync(`${SRC}../App.tsx`, 'utf8');
  assert.match(app, /\(\?:add\|capture\)/);
  // 2026-12-14: 파티 초대 링크는 그 방을 바로 연다(추천코드만 남은 예전 링크는 한 줄 안내).
  assert.match(app, /parsePartyDeepLink\(url\)/);
  assert.match(app, /parseInviteDeepLink/);
  assert.match(app, /추천코드 초대는 지금 쓰지 않아요/);
  assert.match(app, /parsePlaceDeepLink/);
});


test('계정 삭제·로그아웃 뒤 처음 요청한 계정의 장소 캐시만 정리한다', () => {
  const app = read('../App.tsx');
  const start = app.indexOf('  const resetToAnonymous = useCallback(');
  const end = app.indexOf('  const handleUserLoaded = useCallback', start);
  assert.ok(start >= 0 && end > start);
  const handlers = app.slice(start, end);
  assert.match(handlers, /resetToAnonymous = useCallback\(\(notice: string \| null, owner: string \| null\)/);
  assert.match(handlers, /clearPlaceCache\(AsyncStorage, api\.baseUrl, owner\)/);
  assert.doesNotMatch(handlers, /const owner = auth\.status/);
  assert.match(handlers, /const owner = sessionOwner;\s+await signOut\(api, storage\);\s+resetToAnonymous\(null, owner\)/);
  assert.match(handlers, /const owner = sessionOwner;\s+try \{\s+const result = await deleteAccount\(api, storage\);\s+if \(api\.getAccessToken\(\) === null\) resetToAnonymous\(deletionMessage\(result\), owner\)/);
});
