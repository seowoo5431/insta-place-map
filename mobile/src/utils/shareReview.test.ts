import test from 'node:test';
import assert from 'node:assert/strict';
import { formValuesForCandidate, formValuesFromDraft, recoverySearchQuery, shareLocationReviewMessage, singleLocatedCandidate } from './shareInput';

test('공유 복구 검색은 주소 또는 근거가 있는 상호와 동네를 사용한다', () => {
  const extract = { draft: { name: '어니언', region: '성수동' }, signals: { name_source: 'marker' } };
  assert.equal(recoverySearchQuery(extract), '어니언 성수동');
  assert.equal(recoverySearchQuery({ ...extract, draft: { ...extract.draft, address: '서울 성동구 아차산로9길 8' } }), '서울 성동구 아차산로9길 8');
  assert.equal(recoverySearchQuery({ ...extract, signals: { name_source: 'fallback' } }), '');
  assert.equal(recoverySearchQuery({ ...extract, draft: { name: '이름 미확인', region: '성수동' } }), '');
});

test('여러 장소와 주소가 있으면 복구 검색어를 임의로 고르지 않는다', () => {
  const draft = { name: '어니언', address: '서울 성동구 아차산로9길 8' };
  assert.equal(recoverySearchQuery({ draft, signals: { name_source: 'marker', multiple_addresses: true } }), '');
  assert.equal(recoverySearchQuery({ draft, signals: { name_source: 'marker' }, candidates: [{ name: '다른 가게' }] }), '');
  assert.equal(recoverySearchQuery(null), '');
  assert.equal(recoverySearchQuery({ draft, signals: { name_source: 'marker', location_review_reason: 'address_conflict' } }), '');
  assert.equal(recoverySearchQuery({ draft, signals: { name_source: 'marker', location_review_reason: 'multiple_matches' } }), '어니언');
});

test('장소 검토 안내가 주소 충돌·여러 장소·본문 제한·대략적 위치를 구분한다', () => {
  const signals = { has_url: true, is_instagram: false, has_json_ld: false, fetched_source: 'web_og', text_length: 30, name_source: 'marker' };
  const draft = { name: '어니언', coord_accuracy: 'approx' as const };
  assert.match(shareLocationReviewMessage({ draft, signals: { ...signals, location_review_reason: 'address_conflict' } }, true) ?? '', /주소가 달라요/);
  assert.match(shareLocationReviewMessage({ draft, signals: { ...signals, location_review_reason: 'multiple_matches' } }, true) ?? '', /이름이 비슷한 가게/);
  assert.match(shareLocationReviewMessage({ draft, signals, candidates: [{ name: '다른 가게' }] }, false) ?? '', /후보가 여러 곳/);
  assert.match(shareLocationReviewMessage({ draft, signals: { ...signals, fetched_source: 'web_blocked' } }, true) ?? '', /설명을 충분히 읽지 못했어요/);
  assert.match(shareLocationReviewMessage({ draft, signals }, true) ?? '', /동네까지만/);
  assert.equal(shareLocationReviewMessage({ draft, signals }, false), null);
});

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
