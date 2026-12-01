import test from 'node:test';
import assert from 'node:assert/strict';

import { attachNotice, decideSave, readCoordinate, undoNotice } from './saveFlow';
import { buildPlacePayload, formValuesFromDraft } from './shareInput';
import { findDuplicatePlace } from './duplicatePlace';
import type { Place } from '../api/types';

test('readCoordinate: 없음/일부/범위 밖/정상을 구분한다', () => {
  assert.equal(readCoordinate('', '').state, 'none');
  assert.equal(readCoordinate('37.5', '').state, 'partial');
  assert.match(readCoordinate('37.5', '').message ?? '', /함께/);
  assert.equal(readCoordinate('91', '127').state, 'invalid');
  assert.equal(readCoordinate('37.5', '127.1').state, 'ok');
  assert.equal(readCoordinate('37.5', '127.1').lat, 37.5);
});

test('시나리오 · 정상 저장: 이름과 좌표가 있으면 저장 준비 완료', () => {
  const decision = decideSave({ name: '어니언 성수', latText: '37.5445', lngText: '127.0557', duplicate: null, allowDuplicate: false });
  assert.equal(decision.kind, 'ready');
});

test('시나리오 · 위치 미확인 저장 차단: 좌표가 없으면 저장하지 않고 검색·수동 입력으로 안내', () => {
  const decision = decideSave({ name: '어니언 성수', latText: '', lngText: '', duplicate: null, allowDuplicate: false });
  assert.equal(decision.kind, 'blocked');
  if (decision.kind !== 'blocked') return;
  assert.deepEqual(decision.blockers, ['location']);
  assert.match(decision.message, /위치를 확인/);
  const guide = decision.solutions.join(' ');
  assert.match(guide, /후보 위치/);
  assert.match(guide, /좌표를 직접/);
});

test('시나리오 · 이름 누락도 저장 전에 막는다', () => {
  const decision = decideSave({ name: '  ', latText: '37.5', lngText: '127.1', duplicate: null, allowDuplicate: false });
  assert.equal(decision.kind, 'blocked');
  if (decision.kind === 'blocked') assert.deepEqual(decision.blockers, ['name']);
});

function existingPlace(overrides: Partial<Place> = {}): Place {
  return {
    id: 'old-1',
    canonical_place_key: null,
    name: '어니언 성수',
    region: '성수동',
    address: '서울 성동구 아차산로9길 8',
    category: '카페',
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat: 37.5445,
    lng: 127.0557,
    coord_accuracy: 'exact',
    source_url: 'https://www.instagram.com/reel/ABC/',
    source_text: null,
    station: null,
    source_platform: 'instagram',
    is_sample: false,
    created_at: '2026-08-01T10:00:00Z',
    updated_at: '2026-08-01T10:00:00Z',
    has_coords: true,
    coord_label: '상호 단위',
    ...overrides,
  };
}

test('시나리오 · 중복 저장 감지: 같은 링크면 기존 기록 카드로 돌린다', () => {
  const match = findDuplicatePlace([existingPlace()], {
    sourceUrl: 'https://www.instagram.com/p/ABC/',
    name: '어니언 성수',
    address: null,
    lat: 37.5445,
    lng: 127.0557,
  });
  assert.ok(match);
  const decision = decideSave({
    name: '어니언 성수',
    latText: '37.5445',
    lngText: '127.0557',
    duplicate: match,
    allowDuplicate: false,
  });
  assert.equal(decision.kind, 'duplicate');

  const override = decideSave({
    name: '어니언 성수',
    latText: '37.5445',
    lngText: '127.0557',
    duplicate: match,
    allowDuplicate: true,
  });
  assert.equal(override.kind, 'ready');
});

test('시나리오 · 정상 저장 payload: 서버 근거가 없는 필드는 비워 둔다', () => {
  const values = formValuesFromDraft({
    name: '어니언 성수',
    region: null,
    address: null,
    category: '카페',
    menus: [],
    lat: 37.5445,
    lng: 127.0557,
    coord_accuracy: 'exact',
  });
  const built = buildPlacePayload(values, { sourceUrl: 'https://www.instagram.com/reel/ABC/', sourcePlatform: 'instagram' });
  assert.ok(built.ok);
  if (!built.ok) return;
  assert.equal(built.payload.region, null);
  assert.equal(built.payload.address, null);
  assert.equal(built.payload.summary, null);
  assert.deepEqual(built.payload.menus, []);
  assert.equal(built.payload.lat, 37.5445);
  assert.equal(built.payload.coord_accuracy, 'exact');
});

test('안내 문구: 되돌리기·기존 기록 첨부 결과를 글로 남긴다', () => {
  assert.match(undoNotice('어니언 성수'), /어니언 성수.*되돌렸/);
  assert.match(undoNotice('  '), /되돌렸/);
  assert.match(attachNotice({ note: '메모' }), /추가했어요/);
  assert.match(attachNotice({}), /더할 링크나 메모가 없어요/);
});
