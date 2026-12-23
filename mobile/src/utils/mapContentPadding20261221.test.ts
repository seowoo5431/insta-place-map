import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MIN_VISIBLE_MAP_HEIGHT,
  mapContentPadding,
  shouldRecenterMyLocation,
  visibleCenterRatio,
  visibleMapBottomInset,
} from './mapContentPadding';

/**
 * 2026-12-21 서우 님(23:39): "화살표 넘겨서 다음 저장된 장소로 움직일 때 그 장소가 가운데에 나오게 위치조정좀 해"
 *
 * 홈 지도는 위쪽을 검색바·필터 칩이, 아래쪽을 미리보기 카드가 덮는다.
 * Naver Maps SDK 의 mapPadding(contentInset)은 패딩을 제외한 콘텐츠 영역의 중심을 카메라 위치로 삼으므로
 * 위·아래 패딩을 함께 줘야 핀이 실제로 보이는 지도 띠의 정가운데 온다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

test('보이는 지도 띠의 정가운데 = 위 패딩 + (지도 높이 - 위 패딩 - 아래 패딩) / 2', () => {
  const padding = mapContentPadding({ top: 160, bottom: 560, height: 800 });
  assert.equal(padding.top, 160);
  assert.equal(padding.bottom, 560);
  assert.equal(padding.visibleTop, 160);
  assert.equal(padding.visibleBottom, 240);
  assert.equal(padding.centerY, 200, '핀은 검색바(160)와 카드 윗선(240) 사이의 정가운데(200)에 온다');
  assert.equal(visibleCenterRatio(padding, 800), 0.25);
});

test('위 패딩이 빠지면(예전 아래 패딩만) 카메라가 보이는 띠보다 위를 가리킨다', () => {
  const old = mapContentPadding({ top: 0, bottom: 560, height: 800 });
  const fixed = mapContentPadding({ top: 160, bottom: 560, height: 800 });
  assert.equal(old.centerY, 120, '예전에는 검색바(0~160) 뒤쪽을 가리켰다');
  assert.ok((fixed.centerY ?? 0) > (old.centerY ?? 0) + 70);
  assert.equal(fixed.centerY, 200);
});

test('아래 패딩이 없으면 화면 정가운데, 값이 비정상이면 0으로 본다', () => {
  const plain = mapContentPadding({ top: 0, bottom: 0, height: 800 });
  assert.equal(plain.centerY, 400);
  assert.equal(plain.top, 0);
  assert.equal(plain.bottom, 0);

  const dirty = mapContentPadding({
    top: Number.NaN,
    bottom: -120 as number,
    height: 800,
  });
  assert.equal(dirty.top, 0);
  assert.equal(dirty.bottom, 0);

  const missing = mapContentPadding({});
  assert.equal(missing.top, 0);
  assert.equal(missing.bottom, 0);
  assert.equal(missing.centerY, null);
});

test('높이를 아직 모르면 패딩만 정리해 넘기고 중심은 모른다(null)', () => {
  const pending = mapContentPadding({ top: 150.4, bottom: 210.6, height: 0 });
  assert.equal(pending.top, 150);
  assert.equal(pending.bottom, 211);
  assert.equal(pending.centerY, null);
  assert.equal(visibleCenterRatio(pending, 0), null);
});

test('위·아래가 겹쳐도 최소 보이는 띠는 남기고 비율을 지킨다', () => {
  const padding = mapContentPadding({ top: 700, bottom: 500, height: 800 });
  assert.ok((padding.visibleBottom ?? 0) - (padding.visibleTop ?? 0) >= MIN_VISIBLE_MAP_HEIGHT - 1);
  assert.ok(padding.top + padding.bottom <= 800 - MIN_VISIBLE_MAP_HEIGHT + 1);
  assert.ok(padding.bottom >= 0);
  const ratio = visibleCenterRatio(padding, 800);
  assert.ok(ratio != null && ratio > 0.5 && ratio < 1, '보이는 띠는 화면 아래쪽에 남는다');
});

test('PlaceMap: 위·아래 패딩을 함께 mapPadding 으로 넘기고 선택이 바뀔 때 카메라가 그 좌표를 가리킨다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /import \{ mapContentPadding, shouldRecenterMyLocation \} from '\.\.\/utils\/mapContentPadding';/);
  assert.match(map, /topInset\?: number;/);
  assert.match(map, /topInset = 0,/);
  assert.match(map, /mapContentPadding\(\{ top: topInset, bottom: bottomInset, height: mapSize\.height \}\)/);
  // 2026-12-23 성능: 같은 객체를 매 렌더 새로 만들지 않게 useMemo 로 한 번만 만든다.
  assert.match(map, /const mapPadding = useMemo\(\s*\(\) => \(\{ top: contentPadding\.top, bottom: contentPadding\.bottom \}\),\s*\[contentPadding\.top, contentPadding\.bottom\],\s*\);/);
  assert.match(map, /mapPadding=\{mapPadding\}/);
  assert.doesNotMatch(map, /mapPadding=\{\{ bottom: bottomInset \?\? 0 \}\}/, '아래 패딩만 주던 예전 코드가 남아 있지 않다');
  // 화살표로 다음 장소를 넘기면 selectedId 가 바뀌고, 같은 줌을 유지한 채 그 좌표로 카메라가 이동한다.
  assert.match(map, /const keepZoom = !focusOnPinChange && lastSelection\.current !== null;/);
  assert.match(map, /map\.animateCameraTo\(\{ latitude: place\.lat, longitude: place\.lng, duration: duration\(240\) \}\);/);
});

test('HomeScreen: 홈 지도의 위 패딩으로 검색바·필터 칩 높이(topBarHeight)를, 아래 패딩으로 시트/카드 높이를 넘긴다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /const mapBottomInset = visibleMapBottomInset\(\{ hasPreview, previewHeight, sheetHeight \}\);/);
  assert.match(home, /bottomInset=\{mapBottomInset\}/);
  assert.match(home, /topInset=\{showMapChrome \? topBarHeight : 0\}/);
});

test('보이는 지도 아래 높이: 미리보기 카드가 있으면 카드 높이, 없으면 기본 홈 시트 높이를 쓴다', () => {
  assert.equal(visibleMapBottomInset({ hasPreview: true, previewHeight: 210.4, sheetHeight: 300 }), 210);
  assert.equal(visibleMapBottomInset({ hasPreview: false, previewHeight: 210, sheetHeight: 471 }), 471);
  // 접힘(peek) → 펼침(open)으로 시트가 커지면 아래 패딩도 그만큼 커진다.
  assert.ok(visibleMapBottomInset({ hasPreview: false, sheetHeight: 471 }) > visibleMapBottomInset({ hasPreview: false, sheetHeight: 190 }));
  // 아직 측정 전이거나 비정상 값이면 0.
  assert.equal(visibleMapBottomInset({ hasPreview: true, previewHeight: 0, sheetHeight: 300 }), 0);
  assert.equal(visibleMapBottomInset({ hasPreview: false, previewHeight: 210, sheetHeight: Number.NaN }), 0);
  assert.equal(visibleMapBottomInset({ hasPreview: false, previewHeight: 210, sheetHeight: -50 }), 0);
});

test('시트가 펼쳐져 지도 패딩이 바뀌면 내 위치를 따라가는 중(Follow·Face)일 때만 다시 가운데로 맞춘다', () => {
  assert.equal(shouldRecenterMyLocation('Follow', true), true);
  assert.equal(shouldRecenterMyLocation('Face', true), true);
  assert.equal(shouldRecenterMyLocation('Follow', false), false, '내 위치 좌표를 아직 모르면 맞출 수 없다');
  assert.equal(shouldRecenterMyLocation('None', true), false, '따라가지 않을 때는 사용자가 보던 지도를 움직이지 않는다');
  assert.equal(shouldRecenterMyLocation('NoFollow', true), false);
  assert.equal(shouldRecenterMyLocation(null, true), false);

  const map = read('components/PlaceMap.tsx');
  // contentInset 변경 뒤 새 가시 영역의 가운데로 카메라를 다시 옮기고 추적 모드를 되살린다.
  assert.match(map, /cameraFocusRef\.current !== 'me'/);
  assert.match(map, /shouldRecenterMyLocation\(trackingModeRef\.current, true\)/);
  assert.match(map, /map\.animateCameraTo\(\{ latitude: here\.latitude, longitude: here\.longitude, duration: duration\(240\) \}\);/);
  assert.match(map, /applyTrackingMode\(mode\);/);
  // 내 위치 버튼으로 이동하면 카메라 초점을 'me' 로 기억한다.
  assert.match(map, /cameraFocusRef\.current = 'me';\s*applyTrackingMode\('Follow'\);/);
  // 장소 핀·검색 핀·전체 보기로 옮기면 초점을 'other' 로 바꿔 시트 변화가 카메라를 되돌리지 않게 한다.
  assert.match(map, /cameraFocusRef\.current = 'other';/);
});
