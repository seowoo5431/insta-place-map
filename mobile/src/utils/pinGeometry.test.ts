import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PIN_ANCHOR,
  PIN_DIAMETERS,
  PIN_LABEL_GAP,
  PIN_LABEL_HEIGHT,
  PIN_MARKER_BOX,
  PIN_RING,
  PIN_RING_ACTIVE,
  PIN_WITH_LABEL_HEIGHT,
  pinDiameter,
  pinGlyphSize,
  pinMarkerSize,
  pinRing,
  pinVisitedBadge,
  type PinShape,
} from './pinGeometry';

/**
 * 2026-12-12 지도 핀 개편 회귀 검사.
 *
 * 서우 님 지시: "핀 모양도 깔끔하게 수정해 주지".
 * - 꼬리(삼각형)를 없애고 동그라미 하나로 정리했다.
 * - 지도 SDK 마커 상자(`PIN_MARKER_BOX`)와 도식 지도가 같은 숫자를 쓰는지 잠근다.
 *   상자가 핀보다 작으면 선택된 핀이 잘리고, 도식 지도의 오프셋이 어긋나면 핀이 좌표에서 뜬다.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

const MODES: PinShape[] = ['dot', 'icon', 'photo'];

test('핀 지름은 단계마다 다르고, 선택하면 한 단계 커진다', () => {
  for (const mode of MODES) {
    const base = pinDiameter(mode, false);
    const active = pinDiameter(mode, true);
    assert.equal(base, PIN_DIAMETERS[mode].base);
    assert.equal(active, PIN_DIAMETERS[mode].active);
    assert.ok(active > base, `${mode}: 선택 핀이 더 크지 않다`);
  }
  // 줌 아웃 점은 작게, 사진 핀은 크게 — 지도가 좁아도 뭉치지 않는다.
  assert.ok(pinDiameter('dot', false) >= 12 && pinDiameter('dot', false) <= 14);
  assert.equal(pinDiameter('icon', false), 28);
  assert.equal(pinDiameter('photo', false), 34);
});

test('마커 스냅숏 상자는 그 단계의 가장 큰 핀을 담는다(선택 핀이 잘리지 않는다)', () => {
  for (const mode of MODES) {
    const box = pinMarkerSize(mode);
    assert.equal(box.width, box.height, `${mode}: 상자가 정사각이 아니다`);
    assert.equal(box.width, PIN_MARKER_BOX[mode]);
    assert.ok(box.width >= pinDiameter(mode, true), `${mode}: 선택 핀(${pinDiameter(mode, true)})이 상자(${box.width})보다 크다`);
  }
});

test('흰 테두리는 핀 안쪽에 들어간다', () => {
  for (const mode of MODES) {
    assert.ok(pinRing(mode, false) >= 2, `${mode}: 테두리가 너무 얇다`);
    assert.ok(pinRing(mode, false) < pinDiameter(mode, false) / 2);
    assert.equal(pinRing(mode, true), PIN_RING_ACTIVE);
    assert.ok(PIN_RING_ACTIVE <= 3);
  }
  assert.equal(PIN_RING.dot, 2);
});

test('좌표는 핀의 아래 끝 — 지도 SDK 앵커와 도식 지도 오프셋이 같은 기준을 쓴다', () => {
  assert.deepEqual(PIN_ANCHOR, { x: 0.5, y: 1 });
  // 도식 지도: 이름표 + 간격 + (가장 큰) 핀 상자 = 전체 높이.
  assert.equal(PIN_WITH_LABEL_HEIGHT, PIN_LABEL_HEIGHT + PIN_LABEL_GAP + PIN_MARKER_BOX.photo);
  assert.ok(PIN_WITH_LABEL_HEIGHT > 0);
});

test('다녀온 곳 배지는 점 모드에서 빼고, 나머지는 핀 안에 들어간다', () => {
  assert.equal(pinVisitedBadge('dot', false), 0);
  assert.equal(pinVisitedBadge('dot', true), 0);
  for (const mode of ['icon', 'photo'] as PinShape[]) {
    const badge = pinVisitedBadge(mode, false);
    assert.ok(badge >= 12 && badge <= 15, `${mode}: 배지 크기가 어색하다`);
    assert.ok(badge <= PIN_MARKER_BOX[mode] - 10, `${mode}: 배지가 핀 밖으로 나간다`);
    assert.ok(pinVisitedBadge(mode, true) >= badge);
  }
});

test('핀 글리프는 점(줌 아웃)과 사진 핀에서는 그리지 않는다', () => {
  assert.equal(pinGlyphSize('dot', false), 0);
  assert.ok(pinGlyphSize('dot', true) > 0, '선택된 점은 업종을 보여 준다');
  assert.equal(pinGlyphSize('photo', false), 0);
  assert.equal(pinGlyphSize('photo', true), 0);
  assert.ok(pinGlyphSize('icon', false) > 0);
  assert.ok(pinGlyphSize('icon', true) > pinGlyphSize('icon', false));
});

test('MapPin 은 꼬리(삼각형) 없이 동그라미 하나로 그리고, 배지는 핀 안쪽 아래에 붙인다', () => {
  const pin = read('components/MapPin.tsx');
  // 예전 꼬리: 투명 테두리로 만든 삼각형(borderTopWidth + borderLeftColor transparent).
  assert.doesNotMatch(pin, /borderTopWidth/, '삼각형 꼬리가 남아 있다');
  assert.doesNotMatch(pin, /borderLeftColor: 'transparent'/, '삼각형 꼬리가 남아 있다');
  assert.doesNotMatch(pin, /tail(Dot)?:/, '꼬리 스타일이 남아 있다');
  // 수치는 pinGeometry 한 곳에서 온다.
  assert.match(pin, /from '\.\.\/utils\/pinGeometry'/);
  assert.match(pin, /pinDiameter\(/, '핀 지름을 직접 적지 않고 pinGeometry 를 쓴다');
  assert.match(pin, /pinVisitedBadge\(/, '다녀온 곳 배지 크기도 pinGeometry 를 쓴다');
  // 체크 배지는 오른쪽 아래에 붙어 핀 밖으로 튀어나오지 않는다.
  assert.match(pin, /right: 0,\s*\n\s*bottom: 0,/, '다녀온 곳 배지가 핀 오른쪽 아래에 붙어 있지 않다');
  // 이름표는 테두리 없는 흰 캡슐 + 얇은 그림자.
  assert.match(pin, /capsuleText/);
  assert.doesNotMatch(pin, /borderColor: colors\.lineStrong/, '이름표에 회색 테두리가 남아 있다');
});

test('지도(PlaceMap)는 pinGeometry 의 앵커·상자를 그대로 쓴다', () => {
  const map = read('components/PlaceMap.tsx');
  assert.match(map, /anchor=\{PIN_ANCHOR\}/, '핀 앵커가 pinGeometry 의 기준과 어긋난다');
  assert.match(map, /pinMarkerSize\(mode\)/, '마커 상자 크기를 따로 적고 있다');
  assert.match(map, /from '\.\.\/utils\/pinGeometry'/);
  assert.doesNotMatch(map, /anchor=\{\{ x: 0\.5, y: 1 \}\}/, '앵커를 하드코딩했다');
});

test('도식 지도(SchematicMap)도 핀 아래 끝을 좌표에 맞춘다', () => {
  const schematic = read('components/SchematicMap.tsx');
  assert.match(schematic, /PIN_WITH_LABEL_HEIGHT/);
  assert.match(schematic, /height: PIN_WITH_LABEL_HEIGHT/);
  assert.match(schematic, /justifyContent: 'flex-end'/);
  assert.doesNotMatch(schematic, /PIN_TIP_OFFSETS/, '예전 단계별 오프셋이 남아 있다');
});
