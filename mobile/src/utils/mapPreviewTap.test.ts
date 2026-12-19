import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  metersBetween,
  normalizePlaceName,
  retryFailedMapSymbol,
  sameMapPlace,
  shouldDismissPreview,
} from './mapPreviewTap';

/**
 * 지도 탭으로 미리보기 카드 내리기 검사(2026-12-12).
 *
 * 서우 님: "지도 눌렀을때 카드가 안내려가는 오류가 있는거같아".
 * 핀 둘레를 조금만 눌러도 네이버 지도는 **이름표(심볼) 탭**으로 보내는데, 그때 앱은 카드를
 * 닫는 대신 같은 장소 카드를 다시 열어 카드가 그대로 있는 것처럼 보였다. 빈 곳 탭은 언제나,
 * 이름표 탭은 지금 카드의 장소일 때만 내린다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(`${SRC}${relative}`, 'utf8');
}

const PLACE = { name: '성심당 본점', latitude: 36.3275, longitude: 127.4273 };

test('이름은 공백·괄호를 걷어 내고 비교한다', () => {
  assert.equal(normalizePlaceName(' 성심당  본점 '), '성심당본점');
  assert.equal(normalizePlaceName('성심당(본점)'), '성심당본점');
  assert.equal(normalizePlaceName(null), '');
});

test('거리는 미터로 계산한다(같은 자리는 0)', () => {
  assert.equal(metersBetween(PLACE, PLACE), 0);
  // 위도 0.001도 ≈ 111m
  const near = metersBetween(PLACE, { ...PLACE, latitude: PLACE.latitude + 0.001 });
  assert.ok(near > 100 && near < 120, `거리 ${near}m`);
  // 좌표가 없으면 같은 곳으로 보지 않는다.
  assert.equal(metersBetween(PLACE, { name: '성심당 본점' }), Infinity);
});

test('같은 장소: 이름이 같고 40m 안일 때만', () => {
  assert.equal(sameMapPlace(PLACE, { name: '성심당 본점', latitude: 36.32755, longitude: 127.4273 }), true);
  assert.equal(sameMapPlace(PLACE, { name: '성심당 본점', latitude: 36.329, longitude: 127.4273 }), false);
  assert.equal(sameMapPlace(PLACE, { name: '성심당 대전역점', latitude: 36.3275, longitude: 127.4273 }), false);
  assert.equal(sameMapPlace(null, PLACE), false);
  assert.equal(sameMapPlace(PLACE, { name: null, latitude: 36.3275, longitude: 127.4273 }), false);
});

test('빈 곳 탭은 언제나, 이름표 탭은 같은 장소일 때만 카드를 내린다', () => {
  assert.equal(shouldDismissPreview('background', { hasPreview: true, sameAsPreview: false }), true);
  assert.equal(shouldDismissPreview('symbol', { hasPreview: true, sameAsPreview: true }), true);
  assert.equal(shouldDismissPreview('symbol', { hasPreview: true, sameAsPreview: false }), false);
  // 내릴 카드가 없으면 아무 일도 없다.
  assert.equal(shouldDismissPreview('background', { hasPreview: false, sameAsPreview: false }), false);
  assert.equal(shouldDismissPreview('symbol', { hasPreview: false, sameAsPreview: true }), false);
});

test('홈 지도는 빈 곳·이름표 탭을 같은 규칙으로 카드 닫기에 연결한다', () => {
  const home = read('/screens/HomeScreen.tsx');
  // 빈 곳 탭.
  assert.match(home, /if \(dismissPreviewOnMapTap\('background'\)\) return;/);
  // 이름표 탭: 지금 카드의 장소면 닫고, 아니면 그 장소 카드를 연다.
  assert.match(home, /if \(dismissPreviewOnMapTap\('symbol', event\)\) return;[\s\S]{0,240}?changeSheet\('min'\);[\s\S]{0,80}?openSymbol\(event\);/);
  // 펼친 카드도 한 번에 내린다(예전에는 첫 탭이 접기만 해서 "안 내려간다"로 보였다).
  const start = home.indexOf('onPressBackground={(point) => {');
  const background = start >= 0 ? home.slice(start, start + 900) : '';
  assert.ok(background.length > 0, 'onPressBackground 핸들러를 찾지 못했다');
  assert.match(background, /if \(dismissPreviewOnMapTap\('background'\)\) return;/);
  assert.doesNotMatch(background, /previewExpanded\) setPlaceCardExpanded\(false\)/);
  // 닫힘 애니메이션의 끝 신호를 못 받아도 카드가 남지 않게 한 번 더 지운다.
  assert.match(home, /const requestPreviewClose = useCallback\(\(\) => \{\s*setPreviewClosing\(true\);\s*clearCloseFallback\(\);/);
  assert.match(home, /closeFallback\.current = setTimeout\(\(\) => \{\s*closeFallback\.current = null;\s*closePreview\(\);\s*\}, 700\)/);
  // 새 카드를 열 때 남아 있던 안전장치 타이머를 끈다(새 카드가 곧바로 닫히지 않게).
  assert.match(home, /const openSavedPreview = \(place: Place, fromSearch = false, fromMap = false\) => \{\s*clearCloseFallback\(\);/);
  assert.match(home, /const openSymbol = \(event: MapSymbolTap\) => \{\s*clearCloseFallback\(\);/);
});

test('지도는 빈 곳 탭(onTapMap)과 이름표 탭(onTapSymbol)을 모두 넘긴다', () => {
  const map = read('/components/PlaceMap.tsx');
  assert.match(map, /onTapMap=\{\(tap\) => onPressBackground\?\.\(\{ latitude: tap\.latitude, longitude: tap\.longitude \}\)\}/);
  assert.match(map, /onTapSymbol=\{onTapSymbol\}/);
  // 드래그·줌은 탭 이벤트가 아니므로 카드가 닫히지 않는다.
  assert.match(read('/screens/HomeScreen.tsx'), /onRegionIdle=\{rememberBounds\}/);
});


test('a failed map symbol alone can retry once with a fresh request identity', () => {
  const tap = { caption: '삼성스토어', latitude: 36.3, longitude: 127.4 };
  const failed = { tap, error: '잠시 문제가 생겼어요.' };
  const retry = retryFailedMapSymbol(failed, tap, false);
  assert.deepEqual(retry, tap);
  assert.notEqual(retry, tap);
  for (const active of [retry, null, { ...tap }]) assert.equal(retryFailedMapSymbol(failed, active, false), null);
  assert.equal(retryFailedMapSymbol(failed, tap, true), null);
  assert.equal(retryFailedMapSymbol({ tap }, tap, false), null);
  assert.equal(retryFailedMapSymbol(null, tap, false), null);
});

test('compact symbol error shows its own lookup retry while the top error continues to reload the list', () => {
  const home = read('/screens/HomeScreen.tsx');
  assert.match(home, /onRetry=\{!savedPreview && !symbolPlace && symbol\?\.error && !previewClosing \? retrySymbolLookup : undefined\}/);
  assert.match(home, /activeSymbol\.current = tap;\s*setSymbol\(\{ tap \}\);/);
  assert.match(home, /장소 정보 다시 불러오기[^\n]*onPress=\{onRetry\}/);
  assert.match(home, /<ErrorNotice message=\{error\} onRetry=\{reload\}/);
  assert.match(home, /getMapSymbol\(symbolTap, \{ includePhoto: true, signal: controller.signal \}\)/);
  assert.match(home, /if \(controller\.signal\.aborted \|\| activeSymbol\.current !== symbolTap\) return;/);
});
