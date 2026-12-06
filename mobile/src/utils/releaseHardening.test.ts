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

test('PartyScreen: 캘린더는 멤버용 서명 주소를 우선 쓰고, 공유 문구가 없어도 안전하다', () => {
  const text = read('screens/PartyScreen.tsx');
  assert.match(text, /party\.calendar_url \|\| api\.partyCalendarUrl/);
  assert.match(text, /party\.share_text \?\? party\.title/);
});

test('공유된 장소 딥링크 화면이 붙어 있다', () => {
  const app = readFileSync(`${SRC}../App.tsx`, 'utf8');
  assert.match(app, /parseSharedPlaceDeepLink/);
  assert.match(app, /<SharedPlaceScreen/);
});

test('라이브 활동은 네이티브 결과를 정직하게 옮긴다', () => {
  const service = read('services/liveActivity.ts');
  assert.match(service, /liveActivityResultOf\(result\)/);
  const swift = readFileSync(`${SRC}../modules/ttangkong-widget/ios/TtangkongLiveActivityModule.swift`, 'utf8');
  assert.doesNotMatch(swift, /try\? Activity\.request/);
  assert.match(swift, /return "unavailable"/);
});
