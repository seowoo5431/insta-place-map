/**
 * 2026-12-18 AI 테스터(`run 50061262734` — 소라·민지)가 찾은 5종 수정.
 *
 * 화면을 띄우지 않고도 회귀를 잡도록, 고친 자리를 소스와 순수 함수로 확인한다. 실제 손으로
 * 눌러 본 결과는 다음 TestFlight 빌드에서 확인해야 하므로 여기서는 "그 코드가 그대로 있는지"만
 * 고정한다.
 *
 *  1) 동선 입구는 늘 보인다 — 담은 곳 2곳 미만에서도 알약이 사라지지 않고, 폴더 탭에도 입구를 둔다.
 *  2) `첫 폴더 만들기` 는 빈 `내 폴더` 화면을 거치지 않고 만들기 폼을 바로 연다.
 *  3) 폴더 이름을 저장하면 아래 액션 바(공유·수정·삭제)도 닫히고, 새 폴더는 색이 미리 골라져 있다.
 *  4) `지도만 크게 보기`(시트 ✕)를 지도 도구 버튼이 덮지 않는다 — 실측 시트 높이를 쓴다.
 *  5) 상세의 공유는 이름 있는 `같이 가자` 알약이고, 큰 글씨에서도 하단 바가 메모·장소 관리를 가리지 않는다.
 *
 * 그리고 소라가 겪은 **가짜 오프라인 오탐**(온라인인데 "인터넷 연결이 잠깐 끊겼어요")을
 * 실제 요청으로 확인한다: 잠깐 실패는 한 번 더 보내고, 그래도 실패하면 연결 확인으로 말을 나눈다.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApiClient, type HttpResponseLike, type RequestInitLike } from '../api/client';
import { ERROR_COPY } from './userCopy';
import {
  ROUTE_MIN_PLACES,
  routeEntryAccessibilityLabel,
  routeEntryHint,
  routeEntryLabel,
  routeEntryReady,
} from './routeEntry';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');
const appSource = () => readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');

// 1) 동선 입구 -------------------------------------------------------------- //
test('동선은 담은 곳 2곳부터이고, 그 전에는 무엇이 모자란지 한 줄로 알려 준다', () => {
  assert.equal(ROUTE_MIN_PLACES, 2);
  assert.equal(routeEntryReady(0), false);
  assert.equal(routeEntryReady(1), false);
  assert.equal(routeEntryReady(2), true);
  assert.equal(routeEntryReady(9), true);
  // 숫자가 이상해도(음수·NaN) 입구를 숨기지 않는다.
  assert.equal(routeEntryReady(Number.NaN), false);
  assert.equal(routeEntryReady(-3), false);

  assert.match(routeEntryHint(0), /담은 곳 2곳부터/);
  assert.match(routeEntryHint(0), /먼저 담아/);
  assert.match(routeEntryHint(1), /1곳만 더/);
  assert.equal(routeEntryHint(2), '');

  assert.equal(routeEntryLabel(1), '동선');
  assert.equal(routeEntryLabel(2), '동선 짜기');
  assert.match(routeEntryAccessibilityLabel('전체 장소', 3), /전체 장소 3곳으로 동선 짜기/);
  assert.match(routeEntryAccessibilityLabel(null, 0), /담은 곳 2곳부터/);
});

test('지도 시트의 동선 알약은 담은 곳 수와 상관없이 그려진다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 예전: `{places.length >= 2 ? (<PressableScale ...동선...) : null}` — 1곳이면 입구가 사라졌다.
  assert.equal(home.includes('{places.length >= 2 ? ('), false, '동선 알약을 개수로 숨기면 안 된다');
  assert.match(home, /routeEntryAccessibilityLabel\(/);
  assert.match(home, /routeEntryHint\(places\.length\)/);
  // 폴더 탭에도 입구를 둔다(민지는 폴더 탭에서도 못 찾았다).
  assert.match(home, /style=\{styles\.savedUtilityText\}>동선 짜기<\/Text>/);
  assert.match(home, /onOpenRoute\(places, '전체 장소'\)/);
});

// 2) `첫 폴더 만들기` 1탭 직행 ----------------------------------------------- //
test('`첫 폴더 만들기` 는 만들기 폼을 바로 연다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /onOpenFolders\(\{ create: true \}\)/);
  // 폴더 관리 버튼은 그대로 관리 화면을 연다(두 버튼이 같은 곳으로 가면 안 된다).
  assert.match(home, /accessibilityLabel="폴더 관리" onPress=\{\(\) => onOpenFolders\(\)\}/);

  const folders = read('screens/FoldersScreen.tsx');
  assert.match(folders, /startCreating\?: boolean;/);
  assert.match(folders, /useState<FolderEditor \| null>\(\(\) => \(startCreating \? blankEditor\(\) : null\)\)/);

  // App 이 create 플래그를 폴더 화면까지 넘기고, 닫을 때 되돌린다.
  const app = appSource();
  assert.match(app, /const handleOpenFolders = useCallback\(\(options\?: \{ create\?: boolean \}\) => \{/);
  assert.match(app, /setFoldersStartCreating\(Boolean\(options\?\.create\)\)/);
  assert.match(app, /startCreating=\{foldersStartCreating\}/);
  assert.match(app, /setFoldersStartCreating\(false\)/);
});

// 3) 폴더 수정 뒤 액션 바 닫힘 + 색 선택 ------------------------------------ //
test('폴더 이름을 저장하면 아래 액션 바도 닫힌다', () => {
  const folders = read('screens/FoldersScreen.tsx');
  const save = folders.slice(folders.indexOf('function save() {'), folders.indexOf('function requestDelete'));
  assert.match(save, /const renaming = Boolean\(editor\.id\)/);
  assert.match(save, /if \(renaming\) setExpandedId\(null\)/);
  // 저장한 폴더 이름이 보드·시트에 바로 반영되는 흐름은 그대로다.
  assert.match(save, /replaceFolder\(editor\.id \? await api\.updateFolder/);
});

test('새 폴더는 대표 색이 미리 골라져 있고, 고른 색 이름이 보인다', () => {
  const folders = read('screens/FoldersScreen.tsx');
  assert.match(folders, /function blankEditor\(\): FolderEditor \{/);
  assert.match(folders, /color: DEFAULT_FOLDER_COLOR/);
  assert.match(folders, /대표 색\{editor\.color \? ` · \$\{FOLDER_COLOR_LABELS\[editor\.color\]\}` : ''\}/);
  // 색 버튼은 44pt 이상이고, 골라진 색은 체크 + 테두리로 보인다.
  assert.match(folders, /colorChoice: \{ width: 44, height: 44/);
  assert.match(folders, /accessibilityState=\{\{ selected: on \}\}/);
});

// 4) `지도만 크게 보기` 겹침 -------------------------------------------------- //
test('지도 도구 버튼은 실측 시트 높이 위에 놓인다(큰 글씨에서 ✕ 를 덮지 않는다)', () => {
  const home = read('screens/HomeScreen.tsx');
  const start = home.indexOf('const mapControlsInset');
  const block = home.slice(start, start + 420);
  assert.match(block, /: Math\.max\(mapControlsBottom\(sheet, 0\), Math\.round\(sheetHeight\) \+ spacing\.sm\)/);
  // 미리보기 카드가 떠 있을 때는 카드 높이를 그대로 쓴다(옛 동작 유지).
  assert.match(block, /Math\.round\(previewHeight \|\| 130\) \+ spacing\.sm/);
  // 시트 높이는 onLayout 실측값이다.
  assert.match(home, /setSheetHeight\(\(current\) => \(current === height \? current : height\)\)/);
});

// 5) `같이 가자` 이름 + 하단 바 여백 ----------------------------------------- //
test('상세의 공유는 이름이 보이는 `같이 가자` 알약이다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /accessibilityLabel="같이 가자 — 이곳 공유하기"/);
  assert.match(detail, /<Text kind="tight" style=\{styles\.actionShareText\}>같이 가자<\/Text>/);
  assert.match(detail, /actionShare: \{\s*minHeight: 48,/);
  // 1탭 공유·길게 눌러 설정은 그대로다.
  assert.match(detail, /onPress=\{\(\) => void shareTogether\(\)\} onLongPress=\{\(\) => setShareOpen\(true\)\}/);
});

test('하단 바가 커지면(큰 글씨) 스크롤 끝 여백도 그만큼 늘어난다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /const \[actionBarHeight, setActionBarHeight\] = useState\(0\)/);
  assert.match(detail, /const actionBarExtra = Math\.max\(/);
  assert.match(detail, /onLayout=\{\(event\) => \{\s*const height = Math\.round\(event\.nativeEvent\.layout\.height\);/);
  assert.match(detail, /paddingBottom: insets\.bottom \+ ACTION_BAR_CLEARANCE \+ actionBarExtra/);
  // 바 높이를 재기 전(0)에는 기존 고정 여백 그대로다.
  assert.match(detail, /const ACTION_BAR_CLEARANCE = 48 \+ 28 \+ 16/);
});

// 가짜 오프라인 오탐 --------------------------------------------------------- //
function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

function stubClient(handler: (url: string, init: RequestInitLike) => Promise<HttpResponseLike>) {
  const calls: { url: string; method: string }[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000/',
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      return handler(url, init);
    },
  });
  return { api, calls };
}

test('잠깐 실패한 저장은 한 번 더 보내 스스로 회복한다(소라의 폴더 이름 수정)', async () => {
  let attempt = 0;
  const { api, calls } = stubClient(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('Network request failed');
    return jsonResponse({ id: 'f1', title: '대전 맛집', place_count: 0, items: [] });
  });

  const folder = await api.updateFolder('f1', { title: '대전 맛집' });
  assert.equal(folder.title, '대전 맛집');
  // 본문을 다시 보내도 같은 결과인 PATCH 는 두 번까지 보낸다.
  assert.equal(calls.filter((call) => call.url.endsWith('/api/folders/f1')).length, 2);
});

test('두 번 다 실패했지만 연결은 살아 있으면 "인터넷이 끊겼다"고 말하지 않는다', async () => {
  const { api } = stubClient(async (url) => {
    if (url.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
    throw new Error('Network request failed');
  });

  await assert.rejects(
    () => api.updateFolder('f1', { title: '대전 맛집' }),
    (error: unknown) => {
      const typed = error as { code?: string; message?: string };
      assert.equal(typed.code, 'transient_network');
      assert.equal(typed.message, ERROR_COPY.transient);
      assert.match(String(typed.message), /연결이 잠깐 흔들렸어요/);
      return true;
    },
  );
});

test('연결 확인까지 실패하면 그때만 연결을 확인하라고 안내한다', async () => {
  const { api } = stubClient(async () => {
    throw new Error('Network request failed');
  });

  await assert.rejects(
    () => api.meta(),
    (error: unknown) => {
      const typed = error as { code?: string; message?: string };
      assert.equal(typed.code, 'network_error');
      assert.match(String(typed.message), /인터넷 연결이 잠깐 끊겼어요/);
      return true;
    },
  );
});

test('두 번 저장될 수 있는 POST 는 다시 보내지 않는다', async () => {
  const { api, calls } = stubClient(async () => {
    throw new Error('Network request failed');
  });

  await assert.rejects(() => api.createFolder({ title: '새 폴더' }));
  assert.equal(calls.filter((call) => call.method === 'POST').length, 1);
});
