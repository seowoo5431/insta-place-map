import test from 'node:test';
import assert from 'node:assert/strict';

import type { Place } from '../api/types';
import {
  buildAttachPatch,
  describeDuplicate,
  distanceMeters,
  DUPLICATE_RADIUS_M,
  findDuplicatePlace,
  hasPatchContent,
  mergeNote,
  normalizeForCompare,
} from './duplicatePlace';

function place(overrides: Partial<Place> = {}): Place {
  return {
    id: 'p1',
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

test('findDuplicatePlace: 같은 링크만으로는 중복이 아니다(한 영상에 서로 다른 가게)', () => {
  // 한 릴스에서 두 번째 가게를 골랐을 때, 첫 가게를 '이미 저장한 곳'으로 접으면 안 된다.
  assert.equal(
    findDuplicatePlace([place()], {
      name: '다른 이름',
      address: null,
      lat: null,
      lng: null,
    }),
    null,
  );
});

test('findDuplicatePlace: 링크가 같고 이름 + 주소도 같으면 중복', () => {
  const match = findDuplicatePlace([place()], {
    name: '어니언 성수',
    address: '서울 성동구 아차산로9길 8',
    lat: null,
    lng: null,
  });
  assert.ok(match);
  assert.equal(match.reason, 'name_address');
  assert.match(describeDuplicate(match), /이름·주소/);
});

test('findDuplicatePlace: 이름 + 주소가 같으면 중복', () => {
  const match = findDuplicatePlace([place({ source_url: null })], {
    name: '어니언 성수',
    address: '서울 성동구 아차산로9길 8',
    lat: null,
    lng: null,
  });
  assert.ok(match);
  assert.equal(match.reason, 'name_address');
});

test('findDuplicatePlace: 주소 표기가 달라도 이름 + 150m 안이면 중복', () => {
  const nearby = place({ source_url: null, address: '서울 성동구 성수동2가 315-54' });
  const match = findDuplicatePlace([nearby], {
    name: '어니언성수',
    address: '아차산로9길 8',
    lat: 37.5448,
    lng: 127.056,
  });
  assert.ok(match);
  assert.equal(match.reason, 'name_nearby');
  assert.ok((match.distanceM ?? Infinity) <= DUPLICATE_RADIUS_M);
});

test('findDuplicatePlace: 이름이 다르거나 멀면 중복이 아니다', () => {
  assert.equal(
    findDuplicatePlace([place({ source_url: null })], {
      name: '다른 카페',
      address: null,
      lat: 37.5445,
      lng: 127.0557,
    }),
    null,
  );
  assert.equal(
    findDuplicatePlace([place({ source_url: null, lat: 37.6, lng: 127.1 })], {
      name: '어니언 성수',
      address: null,
      lat: 37.5445,
      lng: 127.0557,
    }),
    null,
  );
  assert.equal(
    findDuplicatePlace([], { name: '어니언 성수', address: null, lat: null, lng: null }),
    null,
  );
});

test('distanceMeters: 같은 점은 0, 위도 0.001도는 약 111m', () => {
  assert.equal(distanceMeters({ lat: 37.5, lng: 127 }, { lat: 37.5, lng: 127 }), 0);
  const d = distanceMeters({ lat: 37.5, lng: 127 }, { lat: 37.501, lng: 127 });
  assert.ok(d > 100 && d < 120, String(d));
});

test('mergeNote: 기존 메모를 지우지 않고 덧붙인다', () => {
  assert.equal(mergeNote('평일 조용함', '주말 웨이팅'), '평일 조용함\n주말 웨이팅');
  assert.equal(mergeNote('평일 조용함', '평일 조용함'), '평일 조용함');
  assert.equal(mergeNote(null, '메모'), '메모');
  assert.equal(mergeNote('기존', null), '기존');
});

test('buildAttachPatch: 기존 링크·메모를 덮어쓰지 않고 빈 칸만 채운다', () => {
  const existing = place({ source_url: null, source_text: null, note: '예전 메모' });
  const patch = buildAttachPatch(existing, {
    sourceUrl: 'https://www.instagram.com/reel/NEW/',
    sourceText: '캡션',
    note: '새 메모',
  });
  assert.equal(patch.source_url, 'https://www.instagram.com/reel/NEW/');
  assert.equal(patch.source_text, '캡션');
  assert.equal(patch.note, '예전 메모\n새 메모');
  assert.equal(hasPatchContent(patch), true);

  const filled = place({ source_url: 'https://a.example/1', note: '이미 있는 메모' });
  const second = buildAttachPatch(filled, { sourceUrl: 'https://b.example/2', note: '이미 있는 메모' });
  assert.equal(second.source_url, undefined);
  assert.equal(second.note, undefined);
  assert.equal(hasPatchContent(second), false);
});

test('normalizeForCompare: 공백·괄호·문장부호를 지운다', () => {
  assert.equal(normalizeForCompare(' 어니언(성수) '), normalizeForCompare('어니언 성수'));
  assert.equal(normalizeForCompare('A-B.C'), normalizeForCompare('abc'));
});
