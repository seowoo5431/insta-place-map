import test from 'node:test';
import assert from 'node:assert/strict';
import { canUseNativeMap, hasUsableCoordinates, MAP_SETUP_NOTICE } from './mapAvailability';
import { locationDraftChanged } from './locationFix';

test('지도: Android와 iOS 모두 설정과 네이버 네이티브 모듈이 있어야 연다', () => {
  for (const platform of ['ios', 'android']) {
    assert.equal(canUseNativeMap(platform, true, true), true);
    assert.equal(canUseNativeMap(platform, true, false), false);
    assert.equal(canUseNativeMap(platform, false, true), false);
  }
  assert.equal(canUseNativeMap('web', true, true), false);
  assert.match(MAP_SETUP_NOTICE, /네이버 지도/);
});

test('지도: 0 좌표는 허용하고 NaN·무한대·범위 밖·없는 좌표는 제외한다', () => {
  assert.equal(hasUsableCoordinates({ lat: 0, lng: 0 }), true);
  assert.equal(hasUsableCoordinates({ lat: 37.5, lng: 127 }), true);
  for (const lat of [null, undefined, NaN, Infinity, 91, -91, '37']) {
    assert.equal(hasUsableCoordinates({ lat, lng: 127 }), false);
  }
  assert.equal(hasUsableCoordinates({ lat: 37, lng: 181 }), false);
});

const original = { name: '시험 장소', address: '서울', lat: 37, lng: 127 };
const draft = { name: '시험 장소', address: '서울', latText: '37.0', lngText: '127' };

test('위치 수정: 주소만 바꿔도 미저장 변경으로 판단한다', () => {
  assert.equal(locationDraftChanged(original, draft), false);
  assert.equal(locationDraftChanged(original, { ...draft, address: '대전' }), true);
  assert.equal(locationDraftChanged(original, { ...draft, name: '다른 장소' }), true);
});

test('위치 수정: 좌표 수정·불완전 입력을 보존하고 빈 좌표는 같은 빈 값으로 본다', () => {
  assert.equal(locationDraftChanged(original, { ...draft, latText: '38' }), true);
  assert.equal(locationDraftChanged(original, { ...draft, latText: '' }), true);
  assert.equal(locationDraftChanged(original, { ...draft, latText: '잘못된 값' }), true);
  assert.equal(locationDraftChanged({ ...original, lat: null, lng: null }, { ...draft, latText: '', lngText: '' }), false);
});
