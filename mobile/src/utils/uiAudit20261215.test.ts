import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mapControlsVisible } from './homeSheet';

/**
 * 2026-12-15 전체 UI·버튼 전수 점검 회차.
 *
 * 실기기 `0.2.0 (1218)` 스크린숏(IMG_9822)에서 **오른쪽 지도 도구 버튼 3개**(전체 핀 보기 ·
 * 지점 골라 저장 · 내 위치)가 아예 보이지 않았다. 알약이 카드 윗변에서 58px 떠 있던 것으로 보아
 * `previewHeight`(카드 높이 실측)는 정상이었고, `showMapControls={!previewExpanded && sheet !== 'open'}`
 * 의 `sheet !== 'open'` 만 거짓이 되어 버튼을 그리지 않은 것이 원인이었다.
 *
 * 카드는 목록·검색에서 열 수 있고, 그 경로는 시트 상태를 `min` 으로 되돌리지 않는다
 * (`openSavedPreview` 는 `fromMap` 일 때만 `changeSheet('peek')` 로 기본 접힘). 그래서 목록을 펼쳐 둔 채
 * 가게를 누르면 `hasPreview && sheet === 'open'` 이 되고, 이때 목록 시트는 그려지지 않는데도
 * 도구 버튼이 숨었다 — 화면에는 지도와 카드만 있어 사용자에게는 "버튼이 사라진" 것으로 보였다.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

test('지도 도구 버튼: 카드가 뜨면 시트 상태와 무관하게 보이고, 펼친 카드에서만 숨는다', () => {
  // 카드가 목록(sheet=open)·검색에서 열린 흔한 상태 — 반드시 보여야 한다(1218 누락의 원인).
  assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet: 'open' }), true);
  // 2026-12-21 2단계 개편: 최소 접힘(min)은 없어졌고 기본 접힘은 peek 하나다.
  for (const sheet of ['peek'] as const) {
    assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: false, sheet }), true);
    // 카드가 없으면 펼친 목록(open)에서만 숨는다(목록 시트가 지도를 실제로 덮는다).
    assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet }), true);
  }
  assert.equal(mapControlsVisible({ hasPreview: false, previewExpanded: false, sheet: 'open' }), false);
  // 펼친 카드는 화면을 덮으므로 상태와 상관없이 숨긴다.
  for (const sheet of ['peek', 'open'] as const) {
    assert.equal(mapControlsVisible({ hasPreview: true, previewExpanded: true, sheet }), false);
  }
});

test('홈 화면은 시트 상태만으로 도구 버튼을 숨기지 않는다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /showMapControls=\{mapControlsVisible\(\{ hasPreview, previewExpanded, sheet \}\)\}/);
  // 옛 식(시트 상태만 보던 조건)이 남아 있으면 1218 과 같은 누락이 다시 생긴다.
  assert.doesNotMatch(home, /showMapControls=\{!previewExpanded && sheet !== 'open'\}/);
  assert.doesNotMatch(home, /showMapControls=\{sheet !== 'open'\}/);
});

test('지도 도구 버튼은 세 개 모두 한 자리(엄지 닿는 오른쪽 아래)에 쌓인다', () => {
  const map = read('components/PlaceMap.tsx');
  // 세 버튼: 전체 핀 보기 · 지점 골라 저장(있을 때) · 내 위치.
  assert.match(map, /accessibilityLabel="전체 핀 보기"/);
  assert.match(map, /accessibilityLabel=\{pickingPoint \? '지점 고르기 취소' : '지도에서 지점 골라 저장'\}/);
  // 2026-12-21: 한 번 누르면 내 위치 따라가기, 다시 누르면 나침반(Face), 다시 누르면 끄기.
  assert.match(map, /trackingMode === 'Face'\s*\? '나침반 추적 끄기'/);
  assert.match(map, /here \? '내 위치로 이동\(지도에 현재 위치 표시 중\)' : '내 위치로 이동'/);
  // 네이버 지도(네이티브 뷰) 위에 오도록 합성 순서를 숫자로 고정한다.
  assert.match(map, /controls: \{ position: 'absolute', right: spacing\.screen, alignItems: 'flex-end', gap: spacing\.sm, zIndex: 3 \}/);
  // 버튼 하나의 크기는 44px 원 — 애플 손가락 목표(44pt) 이상(2026-12-17 AI 테스터: 42pt 지적).
  assert.match(map, /width: 44,\n\s*height: 44,\n\s*borderRadius: 22,/);
});

test('미리보기 카드가 떠 있으면 도구 버튼은 카드 윗변 위에 놓인다(카드에 가리지 않는다)', () => {
  const home = read('screens/HomeScreen.tsx');
  // 카드 높이 실측 + 여백 → 버튼 바닥 여백.
  assert.match(home, /const mapControlsInset = hasPreview\n\s*\? Math\.round\(previewHeight \|\| 130\) \+ spacing\.sm/);
  // 카드가 자리를 잡기 전(실측 0)에도 최소 130px 을 비워 카드 뒤로 숨지 않게 한다.
  assert.match(home, /previewHeight \|\| 130/);
  // 2026-12-19: 지도 위 '이 지역 다시 찾기' 알약(areaPill)은 제거했고, 도구 버튼만 자기 자리를 지킨다.
  assert.doesNotMatch(home, /areaPill/);
  assert.match(home, /controlsBottom=\{mapControlsInset\}/);
});

test('도구 버튼 조건이 바뀌어도 카드·시트 계산은 한 곳에서만 한다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 시트 상태 → 버튼 여백은 `mapControlsInset` 한 곳에서만 만든다(두 곳에서 어긋나면 버튼이
  // 시트 뒤로 숨거나 알약이 붕 뜬다).
  const direct = home.match(/mapControlsBottom\(/g) ?? [];
  assert.equal(direct.length, 1, 'mapControlsBottom 은 mapControlsInset 안에서만 부른다');
  assert.match(home, /const mapControlsInset = hasPreview/);
  assert.match(home, /mapControlsVisible/);
});
