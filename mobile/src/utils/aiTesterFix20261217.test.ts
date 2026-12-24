/**
 * 2026-12-17 AI 테스터 2차(`run 50038262157`·`run 50044969053`)가 발굴한 11종 수정.
 *
 * 페르소나는 민지·소라(아이폰 16/16 Pro), 지은(아이폰 16), 현식(아이폰 16 Pro Max, XXXL).
 * 화면을 띄우지 않고도 회귀를 잡도록, 고친 자리를 소스로 확인한다. 실제 손으로 눌러 본 결과는
 * 다음 TestFlight 빌드에서 확인해야 하므로 여기서는 "그 코드가 그대로 있는지"만 고정한다.
 *
 *  1) 저장 완료 화면의 '폴더에 담기·되돌리기·계속 저장하기'를 고정 푸터로 옮긴다.
 *  2) `SSOK 목록` 을 걷어 내고 폴더 숫자의 뜻을 맞춘다.
 *  3) XXXL 에서 접힌 카드 주소가 잘리지 않게 시트 높이에 여백을 두고, 펼친 카드는
 *     스크롤 아래를 액션 바 높이만큼 더 비운다.
 *  4) 사용 방법을 닫은 직후 '담기' 시트가 스스로 열리지 않게 하고, 뒤 화면을 접근성에서 숨긴다.
 *  5) 첫 지도는 서울이 아니라 내 위치에서 연다.
 *  6) 직접 검색 결과에 주소를 보여 준다.
 *  7) 광고 배너는 화면 밖(탭 바 위)에 있고, 시트 내용이 배너 자리로 넘치지 않게 시트 안에서 자른다.
 *  8) 접힌 '담은 곳' 시트에도 빈 상태 안내를 둔다.
 *  9) 한국어 화면의 영어 라벨(`Map`)과 접근성 이름 불일치를 고친다.
 * 10) 44pt 미만 터치 영역을 넓힌다.
 * 11) 게스트 진입의 반쯤 회색 화면과 6초 느린 경고를 고친다.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { previewSheetSizing } from './previewSheetLayout';
import { EXTRACT_SLOW_MS } from './extractStatus';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

// 1) 저장 완료 화면 --------------------------------------------------------- //
test('저장 완료 화면의 보조 행동은 스크롤 밖 고정 푸터에 있다', () => {
  const confirm = read('screens/ShareConfirmScreen.tsx');
  // 푸터 안에 세 버튼이 있고, 본문(스크롤)에는 더 이상 없다.
  // 13차 P1-2로 다중 선택 중에는 같은 푸터에 '선택한 N곳 담기'가 함께 선다.
  const footer = confirm.slice(confirm.indexOf('styles.footer,'));
  for (const label of ['폴더에 담기', '방금 저장 되돌리기', '계속 저장하기']) {
    assert.ok(footer.includes(`label="${label}"`) || footer.includes(`'${label}'`), `${label} 이 푸터에 없다`);
  }
  assert.match(confirm, /footerActions: \{[^}]*flexWrap: 'wrap'/);
});

// 2) 폴더 문구·숫자 -------------------------------------------------------- //
test('폴더 화면 부제에 SSOK 이 남아 있지 않고, 숫자가 무엇인지 밝힌다', () => {
  for (const file of ['screens/FoldersScreen.tsx', 'screens/HomeScreen.tsx']) {
    const source = read(file);
    assert.equal(source.includes('SSOK 목록 ·'), false, `${file}: SSOK 목록이 남아 있다`);
    // 2026-12-21 글자 다이어트: 장식성 문구를 빼고 숫자만 간단히 보여 준다.
    assert.doesNotMatch(source, /테마별 모음/);
    assert.match(source, /폴더/);
    assert.match(source, /곳/);
  }
  assert.match(read('screens/FoldersScreen.tsx'), /`폴더 \$\{folders\.length\} · /);
  assert.match(read('screens/HomeScreen.tsx'), /폴더 \{folders\.length\} · \{total\}곳/);
});

// 3) 큰 글씨 카드 ---------------------------------------------------------- //
test('접힌 카드 시트는 마지막 줄이 잘리지 않게 아래 여백을 남긴다', () => {
  const roomy = previewSheetSizing({
    availableHeight: 786, headerHeight: 178, footerHeight: 0, footerInCompact: false,
    fallbackAvailableHeight: 480,
  });
  // 머리말 + 24px(한 줄이 통째로 들어가는 여백)
  assert.equal(roomy.compactHeight, 178 + 24);
  // 시트 밖으로 내용이 넘치지 않게 시트 안에서 자른다.
  assert.match(read('components/PlacePreviewSheet.tsx'), /panel: \{[\s\S]{0,320}overflow: 'hidden'/);
});

test('펼친 카드는 액션 바 높이 + 여백만큼 스크롤 아래를 비운다', () => {
  const sheet = read('components/PlacePreviewSheet.tsx');
  assert.match(sheet, /marginBottom: footer \? footerHeight \+ spacing\.sm : spacing\.md/);
  assert.match(sheet, /scrollIndicatorInsets=\{\{ bottom: footer \? footerHeight : 0 \}\}/);
});

// 4) 사용 방법 ------------------------------------------------------------- //
test('사용 방법을 닫은 직후 담기 시트가 스스로 열리지 않는다', () => {
  const app = readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');
  assert.match(app, /const guideClosedAt = useRef\(0\)/);
  assert.match(app, /if \(Date\.now\(\) - guideClosedAt\.current < 400\) return;/);
  // 안내에서 '복사한 링크로 담아보기'로 이어지는 길은 막지 않는다.
  assert.match(app, /guideClosedAt\.current = 0;\s*openAdd\(\);/);
});

test('사용 방법 뒤쪽 화면은 접근성에서 숨기고, 제목은 어절 단위로 끊는다', () => {
  const app = readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');
  assert.match(app, /importantForAccessibility=\{share\.isActive \|\| selected \|\| guideOpen \? 'no-hide-descendants' : 'auto'\}/);
  const guide = read('components/OnboardingGuide.tsx');
  assert.match(guide, /lineBreakStrategyIOS="hangul-word"/);
  assert.match(guide, /accessibilityViewIsModal/);
});

// 5) 첫 지도 위치 ---------------------------------------------------------- //
test('저장한 곳도 마지막 위치도 없으면 첫 지도는 내 위치에서 연다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /const centeredOnMe = useRef\(false\)/);
  assert.match(map, /if \(initialCamera \|\| rememberedCamera \|\| points\.length > 0 \|\| movedAt\.current\) return;/);
  assert.match(map, /zoom: 14,/);
  // 서울 고정값은 '핀이 하나도 없고 위치도 모를 때'의 마지막 기본값으로만 남는다.
  assert.match(map, /fitRegionToPoints\(points, \{ padding: 1\.6, minDelta: 0\.02 \}\) \?\? SEOUL/);
});

// 6) 직접 검색 결과 -------------------------------------------------------- //
test('직접 검색 결과 줄에 주소가 함께 보인다', () => {
  const panel = read('components/PlaceSearchPanel.tsx');
  assert.match(panel, /const address = \(item\.road_address \|\| item\.address \|\| ''\)\.trim\(\)/);
  assert.match(panel, /<Text kind="tight" style=\{styles\.rowAddress\} numberOfLines=\{1\}>\{address\}<\/Text>/);
  // 마지막 줄이 홈 인디케이터에 붙지 않게 아래를 비운다.
  assert.match(panel, /listContent: \{ gap: spacing\.xs, paddingBottom: spacing\.md \}/);
});

// 7) 광고 배너 ------------------------------------------------------------- //
test('광고 배너는 탭 바 위 화면 밖에 있고, 시트가 그 자리로 넘치지 않는다', () => {
  const app = readFileSync(join(mobileRoot, 'App.tsx'), 'utf8');
  // 배너는 화면 컨테이너(tabContent) 다음, 탭 바 앞의 세로 흐름에 있다(겹치지 않는다).
  const banner = app.indexOf('<AdBannerSlot');
  const tabBar = app.indexOf('styles.tabBar');
  assert.ok(banner > 0 && tabBar > banner, '배너가 탭 바 뒤에 있지 않다');
  assert.match(read('components/PlacePreviewSheet.tsx'), /overflow: 'hidden'/);
});

// 8) 빈 담은 곳 ------------------------------------------------------------ //
test('접힌 담은 곳 시트도 빈 상태에서 담는 방법을 알려 준다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 2026-12-21 2단계 개편: 최소 접힘(min)의 빈 한 줄이 사라지고, 기본 접힘에서 빈 상태 안내를 그대로 보여 준다.
  assert.match(home, /<Text style=\{styles\.emptyTitle\}>아직 저장한 장소가 없어요<\/Text>/);
  assert.match(home, /<Text style=\{styles\.emptyCtaText\}>첫 장소 담기<\/Text>/);
  assert.equal(home.includes('minimalEmpty'), false);
});

// 9) 영어 잔재·접근성 이름 ------------------------------------------------- //
test('한국어 화면의 영어 라벨과 접근성 이름 불일치를 고쳤다', () => {
  assert.match(read('components/PlaceMap.tsx'), /accessibilityLabel="지도"/);
  const login = read('screens/LoginScreen.tsx');
  assert.match(login, /accessibilityLabel="둘러보기"/);
  assert.equal(login.includes('accessibilityLabel="로그인 없이 둘러보기"'), false);
});

// 10) 44pt 터치 영역 ------------------------------------------------------- //
test('44pt 미만이던 터치 영역을 넓혔다', () => {
  assert.match(read('components/PlaceMap.tsx'), /control: \{[\s\S]{0,160}width: 44,\n\s*height: 44,/);
  assert.match(read('screens/HomeScreen.tsx'), /handleArea: \{[^}]*minHeight: 44/);
  assert.match(read('screens/HomeScreen.tsx'), /previewCollapse: \{[\s\S]{0,160}height: 44/);
  assert.match(read('components/LegalLinks.tsx'), /link: \{ minHeight: 44/);
  assert.match(read('components/TagEditor.tsx'), /hitSlop=\{\{ top: 8, bottom: 8 \}\}/);
});

// 11) 게스트 진입·느린 경고 ------------------------------------------------ //
test('게스트 진입은 버튼을 회색으로 굳히지 않고 무엇을 하는지 글로 알린다', () => {
  const login = read('screens/LoginScreen.tsx');
  assert.match(login, /busy && busy !== 'guest' \? styles\.inactive : null/);
  assert.match(login, /지도 여는 중…/);
});

test('느린 분석 경고는 정상 속도(6~7초)에서 뜨지 않는다', () => {
  assert.equal(EXTRACT_SLOW_MS >= 12000, true);
});
