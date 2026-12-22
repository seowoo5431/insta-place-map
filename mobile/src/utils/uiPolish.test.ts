/**UI·타이포·다크모드 점검(2026-12-07) 회귀 테스트.

코드를 직접 읽어 규칙이 남아 있는지 확인한다(렌더링 없이 확인할 수 있는 계약만).
- 기본 테마는 화이트(`light`)이고, 설정에서 자동/어둡게를 고른다.
- 브랜드 바탕(흰 구글·노란 카카오) 위 글자·아이콘은 테마 토큰이 아니라 고정 어두운 색.
- 색을 안 준 글자·다크에서 흰 면이 남는 배지·겹침·이모지 넘침을 고친다.
- 화면 글자는 상한이 있는 `AppText` 를 쓰고, 화면 헤더 제목은 한 크기(토큰 title)다.

2026-12-07 쏙핀식 단순화로 파티·탐색·랭킹·추천·캡처·리캡·테마·리마인더·코스 화면을
걷어 내, 그 화면만 보던 검사는 지웠다. 남은 화면(지도·폴더·상세·공유·분석함·설정)에
같은 규칙이 그대로 적용된다.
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

test('로그인 제목은 display 토큰(27/34)을 그대로 쓴다', () => {
  assert.match(screen('LoginScreen'), /title: \{ \.\.\.typography\.display, color: colors\.ink/);
});

test('다크에서 흰 면이 남던 배지를 고쳤다', () => {
  assert.match(screen('ShareConfirmScreen'), /foundMark: \{ backgroundColor: colors\.mintSoft \}/);
});

test('폴더 보드에는 이모지 배지를 쓰지 않고 라인 아이콘만 둔다', () => {
  const board = component('FolderBoard');
  assert.equal(/placeholderEmoji\}|emojiBadgeText\}/.test(board), false, '이모지 배지가 남아 있다');
  assert.match(board, /<Ionicons name=\{card\.bookmark \? 'bookmark' : 'folder-open-outline'\} size=\{24\}/);
});

test('하단 광고 바 버튼은 큰 글씨에서 줄어들거나 한 줄로 줄어든다', () => {
  const banner = component('AdBannerSlot');
  assert.match(banner, /cleanButton: \{[^}]*flexShrink: 1/);
  assert.match(banner, /cleanButtonText[^>]*numberOfLines=\{1\}/);
});

test('모든 화면의 글자는 상한이 있는 AppText 를 쓴다', () => {
  const screens = [
    'ShareConfirmScreen', 'SharedMapScreen', 'ShareMapScreen', 'SharedPlaceScreen',
    'SharedFolderScreen', 'FoldersScreen', 'AnalysisInboxScreen',
    'LoginScreen', 'HomeScreen', 'PlaceDetailScreen', 'AccountScreen',
  ];
  for (const name of screens) {
    const source = screen(name);
    assert.match(source, /import \{ AppText as Text \} from '\.\.\/components\/AppText';/, name);
    assert.doesNotMatch(source, /import \{[^}]*\bText\b[^}]*\} from 'react-native';/, name);
  }
});

test('화면 헤더 제목은 한 크기(토큰 title)이고 상한 display 를 쓴다', () => {
  // 헤더 제목 스타일(headerTitle)은 모두 토큰 title(21/700)이다.
  for (const name of ['PlaceDetailScreen', 'SharedPlaceScreen', 'SharedMapScreen']) {
    assert.match(screen(name), /headerTitle: \{ \.\.\.typography\.title/, name);
  }
  // 헤더 Text 에는 상한(display 1.3배)을 건다 — 제목이 1.6배로 커지면 헤더 줄을 넘는다.
  const headers: Record<string, RegExp> = {
    PlaceDetailScreen: /styles\.headerTitle[^>]*kind="display"/,
    SharedPlaceScreen: /styles\.headerTitle[^>]*kind="display"/,
    SharedMapScreen: /styles\.headerTitle[^>]*kind="display"/,
  };
  for (const [name, pattern] of Object.entries(headers)) assert.match(screen(name), pattern, name);
});
