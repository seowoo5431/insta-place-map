import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 2026-12-21 서우 님(23:40 스크린샷 IMG_9903): "그리고 이화면에서 스크롤이.밑으로안내려가"
 *
 * 동선 화면의 `가게 추가` 시트(RouteAddPicker)는 `maxHeight` 만 있는 absolute 시트다.
 * ScrollView 에 flexShrink 가 없으면 내용 높이만큼 늘어난 채 시트 밖으로 잘리고,
 * ScrollView 자체는 넘치지 않아 스크롤이 생기지 않는다(다이아몬드횟집 아래로 안 내려감).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('가게 추가 시트의 목록은 시트 높이 안에서 줄어들 수 있게 flexShrink 를 가진다', () => {
  const picker = read('components/RouteAddPicker.tsx');
  // 2026-12-23 성능: ScrollView + 전체 map → FlatList 가상화로 바꿨고, 줄어드는 스타일은 그대로다.
  assert.match(picker, /<FlatList\s+style=\{styles\.scroll\}/, 'FlatList 에 scroll 스타일을 준다');
  assert.match(picker, /scroll: \{ flexShrink: 1, minHeight: 0 \}/, '내용이 아니라 목록 자신이 줄어들어야 스크롤된다');
  assert.match(picker, /nestedScrollEnabled/, '안드로이드에서도 시트 안 목록이 스크롤된다');
  assert.match(picker, /keyboardShouldPersistTaps="handled"/);
  // 예전에는 contentContainerStyle 안에 flexShrink 가 있어 아무 효과가 없었다.
  assert.doesNotMatch(picker, /list: \{[^}]*flexShrink: 1/);
});

test('맨 마지막 항목과 ＋ 버튼까지 올라오도록 목록 아래 여백과 바닥 안전영역을 확보한다', () => {
  const picker = read('components/RouteAddPicker.tsx');
  assert.match(picker, /list: \{ paddingBottom: spacing\.xl, gap: 2 \}/, '마지막 행 아래 숨 쉴 여백');
  assert.match(
    picker,
    /paddingBottom: keyboardHeight > 0 \? spacing\.md : insets\.bottom \+ spacing\.md/,
    '시트 바닥에 홈 인디케이터 안전영역을 더한다',
  );
  assert.match(picker, /const insets = useSafeAreaInsets\(\);/);
});

test('시트 높이는 화면·키보드에 맞춰 상한을 두고, 시트 윗선을 부모에 알려 지도 버튼이 겹치지 않는다', () => {
  const picker = read('components/RouteAddPicker.tsx');
  const screen = read('screens/RouteScreen.tsx');
  assert.match(picker, /maxHeight: maxSheet/);
  assert.match(picker, /onSheetInsetChange\?\.\(keyboardHeight \+ measuredHeight\)/);
  assert.match(screen, /<RouteAddPicker/);
  assert.match(screen, /onSheetInsetChange=\{setPickerInset\}/);
});
