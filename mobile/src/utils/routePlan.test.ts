import test from 'node:test';
import assert from 'node:assert/strict';
import type { RoutePlan, RouteStop } from '../api/types';

import {
  ROUTE_MAX_STOPS,
  buildRouteInput,
  canPlanRoute,
  formatDistance,
  formatDuration,
  legLabel,
  moveRouteItem,
  polylineCoordinates,
  routeLineAtProgress,
  routeHeadline,
  routeInOrder,
  routeSelectionNotice,
} from './routePlan';

test('경로를 드러낼 때 지난 경유지와 현재 구간의 순서를 유지한다', () => {
  const points = [
    { latitude: 37, longitude: 127 },
    { latitude: 37, longitude: 128 },
    { latitude: 38, longitude: 128 },
  ];
  assert.deepEqual(routeLineAtProgress([], 0.5), []);
  assert.deepEqual(routeLineAtProgress(points, 0), points.slice(0, 1));
  assert.deepEqual(routeLineAtProgress(points, 0.5), points.slice(0, 2));
  assert.deepEqual(routeLineAtProgress(points, 0.75), [...points.slice(0, 2), { latitude: 37.5, longitude: 128 }]);
  assert.equal(routeLineAtProgress(points, 1), points);
});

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

test('수동으로 순서를 바꾸면 핀, 연결선, 거리와 외부 길찾기가 함께 갱신된다', () => {
  const stops: RouteStop[] = ['A', 'B', 'C'].map((name, index) => ({
    name, place_id: name, order: index + 1, lat: 37.55, lng: index === 0 ? 127 : index === 1 ? 127.03 : 127.01,
    region: null, address: null, category: '카페', route_links: null,
    cumulative_distance_m: 0, cumulative_duration_min: 0,
    segment_from_prev: { distance_m: 0, distance_label: null, duration_min: 0 },
  }));
  const plan: RoutePlan = {
    mode: 'walk', mode_label: '도보', mode_hint: '', start: null,
    stops, legs: [], polyline: [], optimized: false, warning: '', generated_at: '',
    total: { distance_m: 0, distance_label: '', duration_min: 0, stop_count: 3, return_to_start: false, return_leg: null },
  };
  const edited = routeInOrder(plan, moveRouteItem(stops, 2, 0));
  assert.deepEqual(edited.stops.map((stop) => [stop.place_id, stop.order]), [['C', 1], ['A', 2], ['B', 3]]);
  assert.deepEqual(edited.polyline, [[37.55, 127.01], [37.55, 127], [37.55, 127.03]]);
  assert.equal(edited.stops[0]?.route_links, null);
  assert.match(edited.stops[1]?.route_links?.kakao.app ?? '', /sp=37\.55,127\.01&ep=37\.55,127&by=foot$/);
  const naver = new URL(edited.stops[2]?.route_links?.naver.app ?? '');
  assert.equal(naver.pathname, '/walk');
  assert.equal(naver.searchParams.get('sname'), 'A');
  assert.equal(naver.searchParams.get('dname'), 'B');
  assert.ok(edited.total.distance_m > routeInOrder(plan, moveRouteItem(stops, 2, 1)).total.distance_m);
  assert.strictEqual(moveRouteItem(stops, 0, -1), stops);
  assert.deepEqual(stops.map((stop) => stop.place_id), ['A', 'B', 'C']);

  const fixedStart = { lat: 37.56, lng: 127, label: '현재 위치' };
  const roundTrip = routeInOrder({ ...plan, mode: 'car', start: fixedStart, total: { ...plan.total, return_to_start: true } }, edited.stops);
  assert.deepEqual(roundTrip.polyline[0], [fixedStart.lat, fixedStart.lng]);
  assert.deepEqual(roundTrip.polyline.at(-1), roundTrip.polyline[0]);
  assert.equal(roundTrip.legs[0]?.from_order, null);
  assert.match(roundTrip.stops[0]?.route_links?.kakao.app ?? '', /by=car$/);
  assert.ok(roundTrip.total.return_leg?.distance_m);
});
