import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { colors as light } from '../theme/tokens';
import { darkColors } from '../theme/dark';

/**
 * 2026-12-12 쏙핀 스타일 UI 개편 회귀 검사.
 *
 * 서우 님 지시: "그러면이제 유아이를 쏙핀처럼 만들어줘".
 * 쏙핀(ssokpin.com·App Store)의 실제 화면에서 가져온 네 가지 결을 소스 구조로 잠근다.
 *  1. 지도 하단 시트는 [색 점·폴더 이름·개수] + 부제 + `···`·`✕` 머리말을 쓴다.
 *  2. 목록은 회색 카드 상자가 아니라 흰 줄 + 헤어라인이다.
 *  3. 폴더는 'SSOK 목록'처럼 흰 카드 + 헤어라인 + `N개 장소` + 공유 칩이다.
 *  4. 상세는 하단 액션 바(담기·길찾기·공유), 담기 화면은 가운데 제목 머리말이다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function hex(value: string): [number, number, number] {
  const raw = value.replace('#', '');
  return [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16)) as [number, number, number];
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const high = Math.max(luminance(hex(a)), luminance(hex(b)));
  const low = Math.min(luminance(hex(a)), luminance(hex(b)));
  return (high + 0.05) / (low + 0.05);
}

test('지도 시트 머리말은 쏙핀처럼 제목·개수·····✕를 한 줄에 둔다(색 점은 2026-12-22 언슬롭 1차에서 제거)', () => {
  const header = read('components/SsokSheetHeader.tsx');
  // 제목 + 개수 배지. 장식 색 점은 없다.
  assert.equal(/dotColor|styles\.dot/.test(header), false, '장식 색 점이 남아 있다');
  assert.match(header, /styles\.count\}/);
  // `···`와 `✕`는 헤어라인 테두리의 동그란 버튼.
  assert.match(header, /name="ellipsis-horizontal"/);
  assert.match(header, /round: \{[\s\S]{0,200}borderWidth: StyleSheet\.hairlineWidth/);
  // 부제 한 줄.
  assert.match(header, /styles\.subtitle\}/);

  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /<SsokSheetHeader/);
  assert.match(home, /title=\{showMapSearch \? '장소 검색' : mapFolder\?\.title \?\? '담은 곳'\}/);
  // 보조 기능은 `···`를 눌렀을 때만 펼친다(지도가 넓게 보이게).
  assert.match(home, /sheetMenuOpen \? \(/);
});

test('필터 칩은 흰 알약 + 헤어라인, 고른 칩만 잉크 면으로 반전한다', () => {
  // 2026-12-17 손맛 개편: 칩 면은 StatePill 이 켜짐/꺼짐 색을 이어 그린다(면·경계·글자).
  const pill = read('components/StatePill.tsx');
  assert.match(pill, /offFace: colors\.surface,/);
  assert.match(pill, /onFace: colors\.ink,/);
  assert.match(pill, /offBorder: colors\.line,/);
  assert.match(pill, /onBorder: colors\.ink,/);
  // 반전 칩 글자는 채움 위 글자 토큰(낮 흰색·밤 차콜)을 쓴다.
  assert.match(pill, /onText: colors\.onPrimary,/);
  // 지도 화면은 그 칩을 그대로 쓴다(면을 화면에서 다시 칠하지 않는다).
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /<StatePill[\s\S]{0,400}on=\{on\}/);
  // 두 테마 모두 4.5:1 이상.
  for (const palette of [light, darkColors]) {
    const ratio = contrast(palette.onPrimary, palette.ink);
    assert.ok(ratio >= 4.5, `칩 반전 글자 대비 ${ratio.toFixed(2)}:1`);
  }
});

test('장소 목록은 카드 상자를 벗고 흰 줄 + 헤어라인으로 그린다', () => {
  const card = read('components/PlaceCard.tsx');
  assert.match(card, /card: \{[\s\S]{0,200}backgroundColor: colors\.surface/);
  assert.match(card, /borderBottomWidth: StyleSheet\.hairlineWidth/);
  assert.equal(/backgroundColor: colors\.card/.test(card), false, '회색 카드 면이 남아 있다');
  // 폴더 색 막대와 사진은 그대로(2026-12-08 결정 유지).
  assert.match(card, /folderBar/);
  assert.match(card, /PHOTO_LIST_WIDTH/);
  // 저장 탭 목록도 같은 결.
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /savedRow: \{[\s\S]{0,200}backgroundColor: colors\.surface/);
});

test('폴더 카드는 SSOK 목록처럼 흰 카드·헤어라인·N개 장소·공유 칩을 갖는다', () => {
  const board = read('components/FolderBoard.tsx');
  assert.match(board, /card: \{[\s\S]{0,300}backgroundColor: colors\.surface,[\s\S]{0,200}borderColor: colors\.line/);
  assert.match(board, /const countLabel = `\$\{card\.place_count\}개 장소`/);
  assert.match(board, /shareChip/);
  assert.match(board, /folderCardSubtitle/);
  // 공유 칩은 공유 핸들러를 준 화면에서만 그린다(지도 화면은 만들 수 없다).
  assert.match(board, /onShare \? \(\n\s*<PressableScale/);
  assert.match(read('screens/FoldersScreen.tsx'), /onShare=\{\(card\) => \{/);
});

test('상세는 쏙핀식 하단 액션 바(담기·길찾기·공유)를 둔다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /actionBar: \{[\s\S]{0,300}position: 'absolute'/);
  assert.match(detail, /accessibilityLabel="폴더에 담기"/);
  assert.match(detail, /accessibilityLabel="길찾기"/);
  assert.match(detail, /accessibilityLabel="같이 가자 — 이곳 공유하기"/);
  // 스크롤 끝 여백은 바 높이에서 계산한다(손으로 고른 110px 금지).
  assert.match(detail, /const ACTION_BAR_CLEARANCE = 48 \+ 28 \+ 16/);
});

test('담기(공유) 화면 머리말은 ✕ 왼쪽·가운데 제목이다', () => {
  const confirm = read('screens/ShareConfirmScreen.tsx');
  assert.match(confirm, /장소 저장하기/);
  assert.match(confirm, /headerText: \{ flex: 1, gap: 2, alignItems: 'center' \}/);
  assert.match(confirm, /closeSpacer: \{ width: touchSize/);
});
