import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { previewSheetSizing, safeHeight } from './previewSheetLayout';

/**
 * 2026-12-13 하단 시트 오류 회귀 검사.
 *
 * 서우 님 제보(실제 `0.2.0 (1210)` 스크린샷): 지도 이름표(오문창순대국밥)를 눌렀더니
 * 하단 시트에 가게 이름·사진 없이 `[내 지도에 담기] / [폴더 골라 담기] / [길찾기]` 버튼만 떴다.
 *
 * 두 가지를 잠근다.
 *  1. 측정값이 0·NaN·비정상 컨테이너여도 **머리말이 들어가는 높이**를 항상 확보한다.
 *  2. 담기 버튼은 이름표 카드 **안**에 있고, 푸터는 펼쳤을 때만 쓴다(버튼만 남을 수 없다).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('측정 전(0)에도 접힌 시트는 머리말이 통째로 들어가는 높이를 확보한다', () => {
  const sizing = previewSheetSizing({
    availableHeight: 786, headerHeight: 0, footerHeight: 0, footerInCompact: false,
    fallbackAvailableHeight: 480,
  });
  assert.equal(Number.isFinite(sizing.compactHeight), true);
  assert.ok(sizing.compactHeight >= 76, `접힌 높이 ${sizing.compactHeight}`);
  assert.ok(sizing.fullHeight >= sizing.compactHeight);
  assert.ok(sizing.travel >= 0);
  assert.ok(Number.isFinite(sizing.hideProgress) && sizing.hideProgress > 1);
});

test('NaN·Infinity·음수 측정값은 기본값으로 바꿔 시트가 사라지지 않는다', () => {
  for (const broken of [Number.NaN, Number.POSITIVE_INFINITY, -40, null, undefined]) {
    const sizing = previewSheetSizing({
      availableHeight: broken, headerHeight: broken, footerHeight: broken, footerInCompact: true,
      fallbackAvailableHeight: 480,
    });
    for (const [name, value] of Object.entries(sizing)) {
      assert.equal(Number.isFinite(value), true, `${name}=${value} (입력 ${String(broken)})`);
    }
    assert.ok(sizing.compactHeight >= 120, `접힌 높이 ${sizing.compactHeight}`);
    assert.ok(sizing.fullHeight >= sizing.compactHeight);
  }
});

test('측정된 머리말(사진 띠 + 이름 줄)은 잘리지 않고 그대로 접힌 높이가 된다', () => {
  // CompactPhotoStrip 100 + 이름 줄 60 + 카드 gap 등 ≈ 178
  const sizing = previewSheetSizing({
    availableHeight: 786, headerHeight: 178, footerHeight: 148, footerInCompact: false,
    fallbackAvailableHeight: 480,
  });
  assert.ok(sizing.compactHeight >= 178, `접힌 높이 ${sizing.compactHeight}`);
  // 접힌 상태에서 푸터를 쓰지 않으므로 머리말 + 숨 쉼 여백(24)만큼만 차지한다(그 위로 펼친다).
  // 2026-12-17 AI 테스터(현식, XXXL): 8px 여백에서는 주소 마지막 줄이 시트 밑변에 붙어 잘렸다.
  assert.equal(sizing.compactHeight, 178 + 24);
  assert.ok(sizing.fullHeight > sizing.compactHeight);
});

test('푸터를 접힌 상태에 남기는 경우에도 머리말 + 푸터가 함께 들어간다', () => {
  const sizing = previewSheetSizing({
    availableHeight: 786, headerHeight: 178, footerHeight: 148, footerInCompact: true,
    fallbackAvailableHeight: 480,
  });
  assert.equal(sizing.compactHeight, 178 + 148);
  assert.ok(sizing.fullHeight >= sizing.compactHeight);
});

test('컨테이너가 아주 작아도 펼친 높이가 접힌 높이보다 작아지지 않는다(음수 travel 금지)', () => {
  const sizing = previewSheetSizing({
    availableHeight: 150, headerHeight: 400, footerHeight: 200, footerInCompact: true,
    fallbackAvailableHeight: 480,
  });
  assert.ok(sizing.compactHeight <= 150);
  assert.ok(sizing.fullHeight >= sizing.compactHeight);
  assert.equal(sizing.travel >= 0, true);
});

test('safeHeight 는 0·NaN 을 기본값으로 되돌린다', () => {
  assert.equal(safeHeight(0, 64), 64);
  assert.equal(safeHeight(Number.NaN, 64), 64);
  assert.equal(safeHeight(120, 64), 120);
});

test('시트는 계산된 높이만 쓰고, 푸터는 펼쳤을 때만 보인다', () => {
  const sheet = read('components/PlacePreviewSheet.tsx');
  assert.match(sheet, /previewSheetSizing\(/);
  assert.match(sheet, /const compactHeight = sizing\.compactHeight/);
  assert.match(sheet, /const travel = sizing\.travel/);
  // 기본값이 '접힌 상태에서 푸터 숨김'이어야 버튼만 남지 않는다.
  assert.match(sheet, /keepFooterCollapsed = false/);

  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /keepFooterCollapsed=\{false\}/);
  // 지도 이름표 카드 안에 담기·폴더·길찾기 버튼이 함께 있다.
  assert.match(home, /<CompactSymbolActions saving=\{saving\} error=\{error\}/);
  assert.match(home, /label="내 지도에 담기"/);
  assert.match(home, /label="폴더 골라 담기"/);
  assert.match(home, /label="길찾기"/);
  // 컨테이너 높이가 비정상이면 화면 기준으로 계산한다.
  assert.match(home, /availableHeight=\{mapHeight > 200 \? mapHeight : Math\.max\(320, screenHeight - 76\)\}/);
});
