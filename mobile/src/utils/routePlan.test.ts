import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROUTE_MAX_STOPS,
  buildRouteInput,
  canPlanRoute,
  formatDistance,
  formatDuration,
  legLabel,
  polylineCoordinates,
  routeHeadline,
  routeSelectionNotice,
} from './routePlan';

test('formatDuration: 분·시간 표기', () => {
  assert.equal(formatDuration(0), '0분');
  assert.equal(formatDuration(42), '42분');
  assert.equal(formatDuration(60), '1시간');
  assert.equal(formatDuration(75), '1시간 15분');
});

test('formatDistance: 1km 미만은 10m 단위, 이상은 km', () => {
  assert.equal(formatDistance(0), '10m');
  assert.equal(formatDistance(354), '350m');
  assert.equal(formatDistance(1_240), '1.2km');
  assert.equal(formatDistance(12_400), '12km');
});

test('routeHeadline: 곳·거리·수단·시간 한 줄', () => {
  const plan = { total: { stop_count: 3, distance_m: 2400, duration_min: 42 }, mode_label: '도보' };
  assert.equal(routeHeadline(plan as never), '3곳 · 2.4km · 도보 42분');
});

test('routeSelectionNotice: 2곳 미만이면 안내, 그 이상은 없음', () => {
  assert.match(routeSelectionNotice(0) ?? '', /2곳 이상/);
  assert.match(routeSelectionNotice(1) ?? '', /한 곳 더/);
  assert.equal(routeSelectionNotice(2), null);
  assert.match(routeSelectionNotice(ROUTE_MAX_STOPS + 1) ?? '', /12곳/);
});

test('canPlanRoute: 2~12곳만 허용', () => {
  assert.equal(canPlanRoute(1), false);
  assert.equal(canPlanRoute(2), true);
  assert.equal(canPlanRoute(ROUTE_MAX_STOPS), true);
  assert.equal(canPlanRoute(ROUTE_MAX_STOPS + 1), false);
});

test('buildRouteInput: 중복·빈 값을 빼고 기본값을 채운다', () => {
  assert.deepEqual(buildRouteInput(['pl_1', 'pl_1', '', 'pl_2']), {
    placeIds: ['pl_1', 'pl_2'],
    start: null,
    mode: 'walk',
    returnToStart: false,
  });
  assert.deepEqual(buildRouteInput(['a', 'b'], { mode: 'car', returnToStart: true }), {
    placeIds: ['a', 'b'],
    start: null,
    mode: 'car',
    returnToStart: true,
  });
});

test('polylineCoordinates: [lat,lng] 배열을 지도 좌표로, 깨진 값은 버린다', () => {
  assert.deepEqual(
    polylineCoordinates({ polyline: [[37.5, 127.0], [37.6, 127.1]] }),
    [
      { latitude: 37.5, longitude: 127.0 },
      { latitude: 37.6, longitude: 127.1 },
    ],
  );
  assert.deepEqual(polylineCoordinates({ polyline: [[37.5], [], [37.7, 127.2]] }), [
    { latitude: 37.7, longitude: 127.2 },
  ]);
});

test('legLabel: 출발지에서 첫 구간과 경유 구간 표기', () => {
  assert.equal(legLabel(null, 1, 320, 4), '출발 → 1 · 320m · 4분');
  assert.equal(legLabel(1, 2, 1200, 16), '1 → 2 · 1.2km · 16분');
});
