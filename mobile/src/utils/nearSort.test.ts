import test from 'node:test';
import assert from 'node:assert/strict';

import type { Place } from '../api/types';
import { SORT_LABELS, distanceBadge, distanceLabel, distanceMeters, mapCenter, sortByDistance } from './nearSort';

function place(id: string, lat: number | null, lng: number | null, extra: Partial<Place> = {}): Place {
  return {
    id,
    canonical_place_key: null,
    name: id,
    region: null,
    address: null,
    category: '기타',
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat,
    lng,
    coord_accuracy: lat === null ? null : 'approx',
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: '2026-12-01T10:00:00+09:00',
    updated_at: '2026-12-01T10:00:00+09:00',
    has_coords: lat !== null && lng !== null,
    coord_label: '',
    ...extra,
  };
}

const HERE = { lat: 37.5445, lng: 127.0557 };

test('distanceMeters: 같은 점은 0, 성수→시청은 2km 안팎', () => {
  assert.equal(distanceMeters(HERE, HERE), 0);
  const toCityHall = distanceMeters(HERE, { lat: 37.5665, lng: 126.978 });
  assert.ok(toCityHall > 6_000 && toCityHall < 9_000, String(toCityHall));
});

test('distanceLabel: 서버(app/services/geo.py)와 같은 표기', () => {
  assert.equal(distanceLabel(0), '10m'); // 0m는 '곧 도착' 느낌으로 10m
  assert.equal(distanceLabel(324), '320m');
  assert.equal(distanceLabel(1_440), '1.4km');
  assert.equal(distanceLabel(12_400), '12km');
  assert.equal(distanceLabel(null), null);
});

test('sortByDistance: 가까운 순 + 좌표 없는 곳은 맨 뒤', () => {
  const sorted = sortByDistance([place('먼 곳', 37.5665, 126.978), place('가까운 곳', 37.5445, 127.0557), place('좌표 없음', null, null)], HERE);
  assert.deepEqual(sorted.map((item) => item.name), ['가까운 곳', '먼 곳', '좌표 없음']);
  assert.equal(sorted[0]?.distance_label, '10m');
  assert.equal(sorted[2]?.distance_m, null);
});

test('sortByDistance: 위치를 못 받으면 거리 없이 순서를 지킨다', () => {
  const sorted = sortByDistance([place('a', 37.5, 127.0), place('b', null, null)], null);
  assert.deepEqual(sorted.map((item) => item.name), ['a', 'b']);
  assert.equal(sorted[0]?.distance_m, null);
  assert.equal(sorted[0]?.distance_label, null);
});

test('sortByDistance: 서버가 준 거리를 그대로 쓴다(두 번 계산하지 않는다)', () => {
  const sorted = sortByDistance([place('서버 거리', 37.5, 127.0, { distance_m: 120, distance_label: '120m' })], HERE);
  assert.equal(sorted[0]?.distance_m, 120);
  assert.equal(sorted[0]?.distance_label, '120m');
});

test('distanceBadge: 라벨이 없으면 거리 숫자로 만든다', () => {
  assert.equal(distanceBadge({ distance_m: 320, distance_label: '320m' }), '320m');
  assert.equal(distanceBadge({ distance_m: 1400, distance_label: null }), '1.4km');
  assert.equal(distanceBadge({ distance_m: null, distance_label: null }), null);
});

test('mapCenter: 좌표가 있는 장소들의 가운데', () => {
  assert.equal(mapCenter([place('a', null, null)]), null);
  const center = mapCenter([place('a', 37.0, 127.0), place('b', 37.2, 127.2)]);
  assert.ok(center && Math.abs(center.lat - 37.1) < 1e-9 && Math.abs(center.lng - 127.1) < 1e-9);
});

test('SORT_LABELS: 화면 문구', () => {
  assert.deepEqual(SORT_LABELS, {
    recent: '최신순', near: '가까운 순', rating: '별점 높은 순', name: '이름순',
  });
});
