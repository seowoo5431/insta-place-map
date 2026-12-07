/**UI·타이포·다크모드 점검(2026-12-07) 회귀 테스트.

코드를 직접 읽어 규칙이 남아 있는지 확인한다(렌더링 없이 확인할 수 있는 계약만).
- 기본 테마는 화이트(`light`)이고, 설정에서 자동/어둡게를 고른다.
- 브랜드 바탕(흰 구글·노란 카카오) 위 글자·아이콘은 테마 토큰이 아니라 고정 어두운 색.
- 색을 안 준 글자·다크에서 흰 면이 남는 배지·겹침·이모지 넘침을 고친다.
- 화면 글자는 상한이 있는 `AppText` 를 쓰고, 화면 헤더 제목은 한 크기(토큰 title)다.
*/

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { DEFAULT_THEME_MODE } from '../services/themePreference';

const screen = (name: string) => readFileSync(new URL(`../screens/${name}.tsx`, import.meta.url), 'utf8');
const component = (name: string) => readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), 'utf8');

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => Number.parseInt(value.slice(i, i + 2), 16) / 255);
  const linear = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

test('기본 테마는 화이트이고 폰 다크모드를 따라가지 않는다', () => {
  assert.equal(DEFAULT_THEME_MODE, 'light');
});

test('구글·카카오 버튼 글자·아이콘은 브랜드 바탕 위에서 읽히는 고정색이다', () => {
  const source = screen('LoginScreen');
  assert.match(source, /const BRAND_ON_LIGHT = '#191F28'/);
  for (const line of ['kakaoText', 'googleText']) {
    const match = new RegExp(`${line}: \\{[^}]*color: BRAND_ON_LIGHT`).exec(source);
    assert.ok(match, `${line} 는 BRAND_ON_LIGHT 를 쓴다`);
    assert.doesNotMatch(source, new RegExp(`${line}: \\{[^}]*color: colors\\.ink`));
  }
  assert.match(source, /provider === 'google'.*color=\{BRAND_ON_LIGHT\}/);
  assert.match(source, /provider === 'kakao'.*color=\{BRAND_ON_LIGHT\}/);
  // 흰 바탕·노란 바탕 어디서도 AA(4.5:1)를 넘는다.
  assert.ok(contrast('#191F28', '#FFFFFF') >= 4.5);
  assert.ok(contrast('#191F28', '#FEE500') >= 4.5);
});

test('로그인 제목은 32px에 맞는 줄 높이를 쓴다', () => {
  assert.match(screen('LoginScreen'), /title: \{[^}]*fontSize: 32[^}]*lineHeight: 40/);
});

test('색을 지정하지 않던 순번과 다크에서 흰 면이 남던 배지를 고쳤다', () => {
  assert.match(screen('PartyScreen'), /planOrder: \{[^}]*color: colors\.inkSoft/);
  assert.match(screen('ShareConfirmScreen'), /foundMark: \{ backgroundColor: colors\.mintSoft \}/);
  const ranking = screen('RankingScreen');
  assert.doesNotMatch(ranking, /#E9EEF5|#F4EBE1/);
  assert.match(ranking, /rankBadge2: \{ backgroundColor: colors\.surfaceMuted \}/);
  assert.match(ranking, /rankBadge3: \{ backgroundColor: colors\.peanutSoft \}/);
});

test('Explore 카드 이름이 담기(+) 버튼 밑으로 들어가지 않는다', () => {
  assert.match(screen('ExploreScreen'), /placeCardBody: \{[^}]*paddingRight: 34/);
});

test('CaptureBatch 헤더 높이를 재서 본문 여백을 맞춘다(고정 72px 아님)', () => {
  const source = screen('CaptureBatchScreen');
  assert.match(source, /const \[headerHeight, setHeaderHeight\]/);
  assert.match(source, /onLayout=\{\(event\) => \{[\s\S]{0,120}setHeaderHeight/);
  assert.match(source, /paddingTop: headerHeight \+ 8/);
  assert.doesNotMatch(source, /paddingTop: insets\.top \+ 72/);
});

test('이모지 배지는 글자 배율을 따라 커지지 않는다', () => {
  const board = component('FolderBoard');
  assert.match(board, /placeholderEmoji\}[^>]*allowFontScaling=\{false\}/);
  assert.match(board, /emojiBadgeText\}[^>]*allowFontScaling=\{false\}/);
  assert.match(screen('PartyScreen'), /themeEmoji[^>]*allowFontScaling=\{false\}/);
  assert.match(screen('ExploreScreen'), /themeEmoji[^>]*allowFontScaling=\{false\}/);
  assert.match(screen('RecapScreen'), /badgeEmoji[^>]*allowFontScaling=\{false\}/);
});

test('하단 광고 바 버튼은 큰 글씨에서 줄어들거나 한 줄로 줄어든다', () => {
  const banner = component('AdBannerSlot');
  assert.match(banner, /cleanButton: \{[^}]*flexShrink: 1/);
  assert.match(banner, /cleanButtonText[^>]*numberOfLines=\{1\}/);
});

test('모든 화면의 글자는 상한이 있는 AppText 를 쓴다', () => {
  const screens = [
    'PartyScreen', 'RoutePlannerScreen', 'ShareConfirmScreen', 'ExploreScreen', 'CaptureBatchScreen',
    'RecapScreen', 'SharedMapScreen', 'ShareMapScreen', 'RankingScreen', 'SharedPlaceScreen',
    'SharedFolderScreen', 'FoldersScreen', 'ReminderSettingsScreen', 'AnalysisInboxScreen',
    'ThemeScreen', 'RecommendationScreen', 'LoginScreen',
  ];
  for (const name of screens) {
    const source = screen(name);
    assert.match(source, /import \{ AppText as Text \} from '\.\.\/components\/AppText';/, name);
    assert.doesNotMatch(source, /import \{[^}]*\bText\b[^}]*\} from 'react-native';/, name);
  }
});

test('화면 헤더 제목은 한 크기(토큰 title)이고 상한 display 를 쓴다', () => {
  // 헤더 제목 스타일(headerTitle)은 모두 토큰 title(21/700)이다.
  for (const name of ['PlaceDetailScreen', 'SharedPlaceScreen', 'SharedMapScreen', 'PartyScreen']) {
    assert.match(screen(name), /headerTitle: \{ \.\.\.typography\.title/, name);
  }
  // 헤더 Text 에는 상한(display 1.3배)을 건다 — 제목이 1.6배로 커지면 헤더 줄을 넘는다.
  const headers: Record<string, RegExp> = {
    ExploreScreen: /accessibilityRole="header" style=\{styles\.title\} kind="display"/,
    RecapScreen: /accessibilityRole="header" style=\{styles\.title\} kind="display"/,
    RankingScreen: /accessibilityRole="header" style=\{styles\.title\} kind="display"/,
    RecommendationScreen: /accessibilityRole="header" style=\{styles\.title\} kind="display"/,
    ThemeScreen: /style=\{styles\.title\} kind="display"/,
    PlaceDetailScreen: /styles\.headerTitle[^>]*kind="display"/,
    SharedPlaceScreen: /styles\.headerTitle[^>]*kind="display"/,
    SharedMapScreen: /styles\.headerTitle[^>]*kind="display"/,
    RoutePlannerScreen: /style=\{styles\.title\} kind="display"/,
    PartyScreen: /styles\.headerTitle[^>]*kind="display"/,
  };
  for (const [name, pattern] of Object.entries(headers)) assert.match(screen(name), pattern, name);
  // 화면 제목 스타일은 같은 토큰을 쓴다(헤더가 16·17·27px로 갈리지 않는다).
  for (const name of ['ExploreScreen', 'RecapScreen', 'ThemeScreen', 'RankingScreen', 'RecommendationScreen']) {
    assert.match(screen(name), /^ {2}title: \{ \.\.\.typography\.title/m, name);
  }
});

test('RoutePlanner 는 자체 타입 스케일 대신 앱 토큰을 쓴다', () => {
  const source = screen('RoutePlannerScreen');
  assert.match(source, /const type = typography;/);
  assert.doesNotMatch(source, /fontSize: 21, lineHeight: 29, letterSpacing: -0\.25/);
  assert.doesNotMatch(source, /labelStyle=\{styles\.buttonLabel\}/);
});
