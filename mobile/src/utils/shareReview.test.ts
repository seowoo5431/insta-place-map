import test from 'node:test';
import assert from 'node:assert/strict';
import { formValuesForCandidate, formValuesFromDraft, singleLocatedCandidate } from './shareInput';

const previous = () => formValuesFromDraft({ name: '이전 가게', region: '이전 동네', address: '이전 주소', lat: 37.5, lng: 127, coord_accuracy: 'exact', note: '직접 쓴 메모' });

test('다른 후보의 위치가 아직 없으면 이전 장소의 주소·좌표를 섞지 않는다', () => {
  const next = formValuesForCandidate(previous(), { name: '새 가게', region: null, address: null, lat: null, lng: null, precision: null });
  assert.equal(next.name, '새 가게'); assert.equal(next.region, ''); assert.equal(next.address, '');
  assert.equal(next.latText, ''); assert.equal(next.lngText, ''); assert.equal(next.coordAccuracy, null);
  assert.equal(next.note, '직접 쓴 메모');
});

test('선택한 후보의 이름·주소·지도 좌표를 한 묶음으로 적용한다', () => {
  const next = formValuesForCandidate(previous(), { name: '새 가게', region: '성수', address: '새 주소', lat: 37.54, lng: 127.05, precision: 'exact' });
  assert.equal(next.name, '새 가게'); assert.equal(next.region, '성수'); assert.equal(next.address, '새 주소');
  assert.equal(next.latText, '37.54'); assert.equal(next.lngText, '127.05'); assert.equal(next.coordAccuracy, 'exact');
});

test('한쪽만 있거나 범위를 벗어난 좌표는 지도와 저장에 사용하지 않는다', () => {
  for (const coords of [{ lat: 37, lng: null }, { lat: 91, lng: 127 }, { lat: 37, lng: Number.NaN }]) {
    const next = formValuesForCandidate(previous(), { name: '새 가게', region: null, address: null, precision: 'exact', ...coords });
    assert.equal(next.latText, ''); assert.equal(next.lngText, '');
  }
});

test('동명이점 검색은 첫 결과를 임의 선택하지 않고 단일 유효 후보만 바로 미리본다', () => {
  const a = { name: '가게 A', lat: 37.5, lng: 127 };
  const b = { name: '가게 B', lat: 37.6, lng: 127.1 };
  assert.equal(singleLocatedCandidate([a, b]), null);
  assert.equal(singleLocatedCandidate([]), null);
  assert.equal(singleLocatedCandidate([{ ...a, lat: null }]), null);
  assert.equal(singleLocatedCandidate([a]), a);
});
