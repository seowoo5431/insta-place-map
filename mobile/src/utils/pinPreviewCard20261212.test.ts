import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { colors as light } from '../theme/tokens';
import { darkColors } from '../theme/dark';

/**
 * 2026-12-12 작은 미리보기 카드 회귀 검사.
 *
 * 서우 님 지시: "핀눌럿을때 지도아래작은카드부터먼저뜨게".
 * 핀을 누르면 지도를 크게 가리지 않는 작은 카드(사진 썸네일·이름·카테고리/영업 상태·한 줄 주소·✕)가
 * 먼저 뜨고, 카드 본문을 누르면 전체 상세로 간다. 사진·메뉴·영업시간과 다녀왔어요·길찾기는
 * 펼쳤을 때만 보인다. 지도에서 핀을 누르면 목록 시트는 최소(min)로 내려간다.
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

test('핀을 누르면 접힌 동안은 작은 카드(CompactPreviewCard)가 머리말을 맡는다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 접힌 상태(!previewExpanded)에서만 작은 카드를 쓰고, 펼치면 기존 머리말로 돌아간다.
  assert.match(home, /header=\{savedPreview && !previewExpanded \? \(\s*<CompactPreviewCard/);
  assert.match(home, /\) : \(\s*<PreviewHeader/);
  // 작은 카드는 사진 썸네일 + 이름 + 카테고리·영업 상태 + 주소 + 펼치기·닫기만 담는다.
  const card = home.slice(home.indexOf('function CompactPreviewCard'), home.indexOf('function PreviewHeader'));
  assert.match(card, /<PeekPlaceImage place=\{place\} baseUrl=\{api\.baseUrl\} size=\{56\} \/>/);
  assert.match(card, /styles\.compactName/);
  assert.match(card, /const meta = \[place\.category\, openingLabel\]\.filter\(Boolean\)\.join\(' · '\)/);
  assert.match(card, /const address = place\.address \|\| place\.region \|\| ''/);
  assert.match(card, /name="close"/);
  assert.match(card, /name="chevron-up"/);
  // 본문을 누르면 전체 상세(onSelectPlace), `∧`는 펼치기, `✕`는 닫기.
  assert.match(card, /onPress=\{onDetail\}/);
  assert.match(card, /onPress=\{onExpand\}/);
  assert.match(card, /onPress=\{onClose\}/);
  // 큰 히어로 사진·메뉴·전화번호는 작은 카드에 넣지 않는다.
  assert.equal(/previewHero|<PreviewMenus|<PreviewPhone/.test(card), false, '작은 카드에 큰 카드 조각이 들어갔다');
  // 영업 상태는 상세 카드와 같은 캐시를 쓴다(두 번 부르지 않는다).
  assert.match(card, /useOpeningHours\(api, place\.is_sample \? null : place\.id\)/);
  assert.match(card, /describeOpeningHours\(hours\)/);
});

test('작은 카드의 글자는 낮·밤 모두 4.5:1 이상이다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /compactName: \{ \.\.\.typography\.heading, color: colors\.ink/);
  assert.match(home, /compactMeta: \{ \.\.\.typography\.caption, color: colors\.inkSoft/);
  assert.match(home, /compactAddress: \{ \.\.\.typography\.caption, color: colors\.inkFaint/);
  for (const palette of [light, darkColors]) {
    for (const token of [palette.ink, palette.inkSoft, palette.inkFaint]) {
      const ratio = contrast(token, palette.surface);
      assert.ok(ratio >= 4.5, `작은 카드 글자 대비 ${ratio.toFixed(2)}:1 (${token} / ${palette.surface})`);
    }
  }
});

test('접힌 작은 카드에서는 다녀왔어요·길찾기 푸터를 밀어 숨긴다', () => {
  const sheet = read('components/PlacePreviewSheet.tsx');
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-13: 저장한 장소·지도 이름표 모두 접힌 상태에서는 푸터를 쓰지 않는다.
  // (이름표 카드의 담기 버튼은 카드 안으로 옴 — `previewSheetLayout20261213.test.ts` 가 잠근다.)
  assert.match(home, /keepFooterCollapsed=\{false\}/);
  assert.match(sheet, /const footerInCompact = Boolean\(footer\) && keepFooterCollapsed/);
  // 높이 계산은 `previewSheetSizing` 한 곳(모든 수치를 검사해 머리말 높이를 확보한다).
  assert.match(sheet, /previewSheetSizing\(\{/);
  assert.match(sheet, /const compactHeight = sizing\.compactHeight/);
  // 푸터는 마운트해 둔 채 아래로 밀어 화면 밖에 두고(펼 때 튀지 않게), 접힌 동안 접근성에서도 숨긴다.
  assert.match(sheet, /const footerRest = keepFooterCollapsed \? 0 : footerHeight \+ spacing\.sm/);
  assert.match(sheet, /outputRange: \[0, footerRest, footerHeight \+ spacing\.lg\]/);
  assert.match(sheet, /const footerHidden = Boolean\(footer\) && !keepFooterCollapsed && !expanded/);
  assert.match(sheet, /accessibilityElementsHidden=\{footerHidden\}/);
});

test('지도에서 핀을 누르면 목록 시트를 기본 접힘(peek)으로 내린다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-23 성능: 지도·목록 콜백이 고정되도록 useCallback 으로 감쌌다.
  assert.match(home, /const openSavedPreview = useCallback\(\(place: Place, fromSearch = false, fromMap = false\) =>/);
  // 2026-12-21 2단계 개편: 최소 접힘(min)은 없어지고 기본 접힘(peek)이 가장 낮은 단계다.
  assert.match(home, /if \(fromMap\) changeSheet\('peek'\)/);
  // 지도 핀·지점 탭은 fromMap=true 로 부른다(검색 결과에서 고른 경우는 결과를 지킨다).
  // 2026-12-17: 핀을 누른 손끝 반응(선택 진동)만 앞에 붙고 호출 규칙은 그대로다.
  // 2026-12-23 성능: 같은 호출을 useCallback(handleMapSelect)으로 고정해 PlaceMap 에 넘긴다.
  assert.match(home, /const handleMapSelect = useCallback\(\(place: Place\) => \{\s*hapticLight\('select'\);\s*openSavedPreview\(place, false, true\);\s*\}, \[openSavedPreview\]\)/);
  assert.match(home, /onSelect=\{handleMapSelect\}/);
  // 이름표 탭: 카드가 떠 있는 같은 장소면 내리고(2026-12-12), 다른 곳이면 그 장소 카드를 연다.
  assert.match(home, /if \(dismissPreviewOnMapTap\('symbol', event\)\) return;[\s\S]{0,240}?changeSheet\('peek'\);[\s\S]{0,80}?openSymbol\(event\);/);
});

test('펼치면 기존 큰 카드(사진·메뉴·영업시간)가 그대로 이어진다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 작은 카드의 `∧`는 기존 확장 모드로 넘긴다.
  assert.match(home, /onExpand=\{\(\) => setPlaceCardExpanded\(true\)\}/);
  // 펼친 본문은 그대로 PinPreviewCard(사진 갤러리·메뉴·전화·영업시간·폴더 담기).
  assert.match(home, /details=\{savedPreview \? \(\s*<PinPreviewCard/);
  // 상세 화면으로 가는 길도 남아 있다(작은 카드 본문·펼친 카드 버튼).
  assert.match(home, /onDetail=\{\(\) => onSelectPlace\(savedPreview\)\}/);
});
