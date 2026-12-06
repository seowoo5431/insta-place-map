import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WIDGET_PLACE_LIMIT,
  WIDGET_SNAPSHOT_VERSION,
  buildWidgetSnapshot,
  widgetSnapshotKey,
  widgetSummaryText,
} from './widgetSnapshot';

const place = (id: string, name: string, createdAt: string, extra: { visited?: boolean; region?: string } = {}) => ({
  id,
  name,
  region: extra.region ?? '성수동',
  category: '카페',
  created_at: createdAt,
  visited: extra.visited ?? false,
});

test('#52 위젯 스냅숏은 최근 담은 4곳만, 이름·동네·방문 여부만 담는다', () => {
  const snapshot = buildWidgetSnapshot({
    ownerId: 'us_1',
    places: [
      place('a', '가게 A', '2026-12-01T10:00:00'),
      place('b', '가게 B', '2026-12-05T10:00:00', { visited: true }),
      place('c', '가게 C', '2026-12-03T10:00:00'),
      place('d', '가게 D', '2026-12-04T10:00:00'),
      place('e', '가게 E', '2026-12-02T10:00:00'),
      { id: 'blank', name: '   ', created_at: '2026-12-06T10:00:00' },
    ],
    total: 12,
    visited: 3,
    updatedAt: '2026-12-06T09:00:00.000Z',
  });
  assert.equal(snapshot.version, WIDGET_SNAPSHOT_VERSION);
  assert.equal(snapshot.total, 12);
  assert.equal(snapshot.visited, 3);
  assert.equal(snapshot.places.length, WIDGET_PLACE_LIMIT);
  assert.deepEqual(snapshot.places.map((item) => item.id), ['b', 'd', 'c', 'e']);
  assert.equal(snapshot.places[0]?.visited, true);
  assert.equal(snapshot.quickCaptureUrl, 'pinmap://add');
  assert.equal(snapshot.updatedAt, '2026-12-06T09:00:00.000Z');
  // 잠금화면에 보일 수 있는 정보라 메모·주소·좌표·사진은 담지 않는다.
  const json = JSON.stringify(snapshot);
  assert.doesNotMatch(json, /note|address|lat|lng|photo|url":"http/);
});

test('#52 계정별 저장 키가 다르고, 로그아웃(guest)과 섞이지 않는다', () => {
  const a = widgetSnapshotKey('https://pinmap-api.onrender.com/', 'us_1');
  const b = widgetSnapshotKey('https://pinmap-api.onrender.com', 'us_2');
  assert.notEqual(a, b);
  assert.match(a, /us_1$/);
  assert.match(widgetSnapshotKey('https://x.dev', null), /guest$/);
  assert.equal(widgetSnapshotKey('https://x.dev/', 'us_1'), widgetSnapshotKey('https://x.dev', 'us_1'));
});

test('#52 위젯 안내 문구는 장소가 없어도 실망시키지 않는다', () => {
  assert.match(widgetSummaryText(null), /아직 없어요/);
  const empty = buildWidgetSnapshot({ ownerId: null, places: [], total: 0, visited: 0 });
  assert.match(widgetSummaryText(empty), /담은 곳이 생기면/);
  const filled = buildWidgetSnapshot({ ownerId: null, places: [place('a', '가게', '2026-12-01')], total: 9, visited: 1 });
  assert.equal(widgetSummaryText(filled), '위젯에 최근 1곳 · 전체 9곳');
});
