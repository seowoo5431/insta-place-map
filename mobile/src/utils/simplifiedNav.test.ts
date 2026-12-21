/**
 * 쏙핀식 단순화(2026-12-07) 계약 검사.
 *
 * 서우 님 확정: 핵심 4종(링크·검색 저장 / 내 지도 / 폴더·공동 초대 / 다녀왔어요)과
 * 광고·4,900원 인앱결제·로그인만 남기고, 파티·둘러보기·랭킹·AI 코스·추천코드·캡처
 * 일괄·리캡·위젯/라이브 활동·테마 지도·주변 행사·근처 알림 화면과 진입점을 모두 뺀다.
 *
 * 화면 파일이 몰래 돌아오거나, 지도·폴더·설정에 그 입구가 다시 붙으면 여기서 먼저 실패한다.
 *
 * 2026-12-15: 동선만은 서우 님이 다시 요청해 돌아왔다(작은 알약 입구 하나 + `RouteScreen`).
 * 2026-12-14: 파티도 같은 원칙으로 돌아왔다 — 시트 머리말의 작은 알약 하나 +
 *   단순한 두 화면(`PartyListScreen`·`PartyRoomScreen`). 예전 `PartyScreen`(1,843줄)은 없다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));

const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');
const app = () => readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');

const REMOVED_SCREENS = [
  'PartyScreen', 'ExploreScreen', 'RankingScreen', 'RoutePlannerScreen', 'RecommendationScreen',
  'CaptureBatchScreen', 'RecapScreen', 'ThemeScreen', 'ReminderSettingsScreen',
];

test('뺀 화면 파일과 그 진입점이 저장소에 없다', () => {
  for (const name of REMOVED_SCREENS) {
    assert.equal(existsSync(path.join(SRC, 'screens', `${name}.tsx`)), false, `${name} 이 아직 있다`);
    assert.ok(!app().includes(name), `App.tsx 가 ${name} 을 참조한다`);
  }
});

test('하단 탭은 지도·폴더·담기·내 정보 네 칸뿐이다', () => {
  const source = app();
  const start = source.indexOf('{showTabs ? (\n        <View style={[styles.tabBar');
  const bar = source.slice(start, source.indexOf('<PlaceDetailScreen', start) > -1 ? start + 4000 : start + 4000);
  for (const label of ['지도', '폴더', '담기', '내 정보']) {
    assert.match(bar, new RegExp(`label="${label}"|>${label}<`), `탭에 ${label} 이 없다`);
  }
  assert.doesNotMatch(source, /type Tab = [^;]*'explore'/);
  assert.doesNotMatch(source, /setTab\('explore'\)/);
});

test('지도·폴더 화면에 둘러보기·캡처·AI 코스·주변 행사 입구가 없다', () => {
  const home = read('screens/HomeScreen.tsx');
  for (const copy of ['함께 고르기', '둘러보기', '캡처로 담기', 'AI 코스', '주변 행사', '내 추천코드']) {
    assert.ok(!home.includes(copy), `HomeScreen 에 '${copy}' 입구가 남아 있다`);
  }
  // 2026-12-14: 파티는 시트 머리말의 알약 하나로만 돌아왔다(다른 옛 입구는 그대로 없다).
  assert.ok(!/onOpenExplore|onOpenCapture|onOpenCourse|onOpenNearbyEvents/.test(home));
});

/**
 * 2026-12-15 서우 님 요청: "간단하고 깔끔하고 빠른 맛집 동선"을 다시 붙인다.
 * 단순화 때 뺜던 동선은 **시트 머리말의 작은 알약 하나**로만 돌아온다(화면마다 입구를
 * 늘어놓지 않는다). 아래 검사는 그 입구가 하나뿐인지, 동선 화면이 연결됐는지를 본다.
 */
test('동선은 시트 머리말의 작은 입구 하나로만 돌아왔다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-18 AI 테스터(민지): 시트 머리말의 알약이 담은 곳 2곳 미만에서는 통째로 숨겨져
  // 동선 입구가 화면 어디에도 없었다. 입구는 늘 두고, 폴더 탭 보조 줄에 한 곳 더 둔다.
  // 그래서 호출은 prop 선언·구조 분해 + 두 자리(시트 머리말 알약·폴더 탭) = 4번이다.
  assert.equal(home.match(/onOpenRoute/g)?.length, 4, 'HomeScreen 의 동선 입구는 시트 알약 하나와 폴더 탭 한 곳뿐이어야 한다');
  assert.match(home, /style={styles\.routePill}/);
  assert.match(home, /style=\{styles\.savedUtilityText\}>동선 짜기<\/Text>/);
  assert.match(app(), /<RouteScreen/);
});

test('설정에는 추천코드·나의 기록·위젯 설정이 없고, 밝기와 광고 제거는 남아 있다', () => {
  const account = read('screens/AccountScreen.tsx');
  for (const copy of ['내 추천코드', '친구 코드 등록', '나의 기록', '7일 패스', '위젯', '라이브 활동']) {
    assert.ok(!account.includes(copy), `AccountScreen 에 '${copy}' 가 남아 있다`);
  }
  assert.match(account, /화면 밝기/);
  assert.match(account, /광고 제거/);
  assert.match(account, /AI 분석 무료/);
});

test('남은 핵심 동선은 그대로 연결돼 있다', () => {
  const source = app();
  // 링크·검색 저장 → 분석함/장소 확인
  assert.match(source, /<AnalysisInboxScreen/);
  assert.match(source, /<ShareConfirmScreen/);
  assert.match(source, /<PasteLinkSheet/);
  // 내 지도·폴더·공동 초대
  assert.match(source, /<HomeScreen/);
  assert.match(source, /<FoldersScreen/);
  assert.match(source, /<ShareMapScreen/);
  assert.match(source, /<SharedMapScreen/);
  assert.match(source, /<SharedFolderScreen/);
  assert.match(source, /<SharedPlaceScreen/);
  // 광고·인앱결제·계정
  assert.match(source, /<AdBannerSlot/);
  assert.match(source, /<AdFreeSheet/);
  assert.match(source, /<AiQuotaSheet/);
  assert.match(source, /<AccountScreen/);
  assert.match(source, /<SplashIntro/);
});

test('위젯·라이브 활동 JS와 공유 대기 큐가 분리돼 있다', () => {
  assert.equal(existsSync(path.join(SRC, 'services', 'widgetBridge.ts')), false);
  assert.equal(existsSync(path.join(SRC, 'utils', 'widgetSnapshot.ts')), false);
  assert.equal(existsSync(path.join(SRC, 'services', 'liveActivity.ts')), false);
  const queue = read('services/shareQueue.ts');
  assert.match(queue, /peekPendingShares/);
  assert.match(queue, /removePendingShares/);
  assert.ok(!queue.includes('setSnapshot'));
  assert.match(app(), /from '\.\/src\/services\/shareQueue'/);
});

test('화면 목록은 남긴 화면만 갖는다', () => {
  const screens = readdirSync(path.join(SRC, 'screens')).filter((name) => name.endsWith('.tsx')).sort();
  assert.deepEqual(screens, [
    'AccountScreen.tsx', 'AnalysisInboxScreen.tsx', 'FoldersScreen.tsx', 'HomeScreen.tsx',
    'LoginScreen.tsx', 'PartyListScreen.tsx', 'PartyRoomScreen.tsx', 'PlaceDetailScreen.tsx',
    'RouteScreen.tsx', 'ShareConfirmScreen.tsx', 'ShareMapScreen.tsx',
    'SharedFolderScreen.tsx', 'SharedMapScreen.tsx', 'SharedPlaceScreen.tsx',
  ]);
});
