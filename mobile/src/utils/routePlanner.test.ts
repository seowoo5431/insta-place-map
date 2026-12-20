import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ROUTE_MAX_STOPS,
  ROUTE_MIN_STOPS,
  bestInsertIndex,
  estimateMinutes,
  legBetween,
  pickRouteSeed,
  planRoute,
  routeDistanceLabel,
  routeLegLabel,
  routeMetrics,
  routePolyline,
  routeShortfallNotice,
  routeTotalLabel,
  usableStops,
  type RouteStopLike,
} from './routePlanner';

/** 대전 성심당 근처를 기준으로 쓴 가짜 장소. 좌표는 실제 주소가 아니라 거리 계산용 값이다. */
function stop(id: string, name: string, lat: number, lng: number): RouteStopLike {
  return { id, name, lat, lng };
}

const A = stop('a', '성심당 본점', 36.3276, 127.4272);
const B = stop('b', '성심당 롯데백화점', 36.3512, 127.3774);
const C = stop('c', '태평소국밥', 36.3258, 127.4392);
const D = stop('d', '오씨칼국수', 36.3301, 127.4315);

test('최근접 이웃: 출발점에서 가까운 곳부터 잇는다', () => {
  const plan = planRoute([A, C, B], { startId: 'a' });
  assert.equal(plan.stops[0]?.id, 'a');
  // A 에서는 C(약 1.1km)가 B(약 5km)보다 가깝다.
  assert.deepEqual(plan.stops.map((place) => place.id), ['a', 'c', 'b']);
  assert.equal(plan.legs.length, 2);
  assert.equal(plan.legs[0]?.fromId, 'a');
  assert.equal(plan.legs[0]?.toId, 'c');
});

test('입력 순서가 엉켜 있어도 같은 동선으로 정리한다(순서 무관)', () => {
  const forward = planRoute([A, B, C, D], { startId: 'a' });
  const reversed = planRoute([A, D, C, B], { startId: 'a' });
  assert.deepEqual(reversed.stops.map((place) => place.id), forward.stops.map((place) => place.id));
  assert.equal(reversed.totalMeters, forward.totalMeters);
});

test('2-opt: 최근접 이웃만 쓴 순서보다 길지 않고, 6곳은 완전탐색 최적과 같다', () => {
  const points = [
    stop('p1', '1', 36.3, 127.4),
    stop('p2', '2', 36.31, 127.405),
    stop('p3', '3', 36.295, 127.412),
    stop('p4', '4', 36.306, 127.392),
    stop('p5', '5', 36.288, 127.398),
    stop('p6', '6', 36.315, 127.386),
  ];
  const greedy = planRoute(points, { startId: 'p1', optimize: false });
  const planned = planRoute(points, { startId: 'p1' });
  assert.ok(planned.totalMeters <= greedy.totalMeters, '2-opt 결과가 최근접 이웃보다 길면 안 된다');

  // 6곳 = 120가지(출발점 고정)를 모두 재 본 최소 길이와 비교한다.
  const rest = points.slice(1);
  let best = Number.POSITIVE_INFINITY;
  const permute = (left: typeof rest, acc: typeof rest) => {
    if (!left.length) {
      const order = [points[0] as RouteStopLike, ...acc];
      const total = routeMetrics(order).totalMeters;
      if (total < best) best = total;
      return;
    }
    left.forEach((item, index) => {
      permute([...left.slice(0, index), ...left.slice(index + 1)], [...acc, item]);
    });
  };
  permute(rest, []);
  assert.equal(planned.totalMeters, best);
});

test('구간·합계: legs 합이 totalMeters 와 같고 좌표가 같으면 0m', () => {
  const plan = planRoute([A, B, C], { optimize: false });
  const sum = plan.legs.reduce((total, leg) => total + leg.meters, 0);
  assert.equal(plan.totalMeters, sum);
  const same = legBetween(A, A);
  assert.equal(same.meters, 0);
  assert.equal(same.walkMinutes, 0);
});

test('예상 시간: 도보 700m=10분, 차는 최소 2분, 대중교통은 최소 3분', () => {
  assert.equal(estimateMinutes(700, 'walk'), 10);
  assert.equal(estimateMinutes(350, 'walk'), 5);
  assert.equal(estimateMinutes(0, 'walk'), 0);
  assert.equal(estimateMinutes(100, 'car'), 2);
  assert.equal(estimateMinutes(3300, 'car'), 10);
  assert.equal(estimateMinutes(100, 'transit'), 3);
  assert.equal(estimateMinutes(2500, 'transit'), 10);
  assert.equal(estimateMinutes(Number.NaN, 'walk'), 0);
});

test('왕복 동선은 마지막에 출발점으로 돌아오는 구간을 더한다', () => {
  const open = planRoute([A, C, D], { optimize: false });
  const round = planRoute([A, C, D], { optimize: false, roundTrip: true });
  assert.equal(round.legs.length, open.legs.length + 1);
  assert.equal(round.legs.at(-1)?.toId, 'a');
  assert.ok(round.totalMeters > open.totalMeters);
});

test('엣지: 좌표 없는 곳·중복 id 는 빼고, 한 곳이면 선을 긋지 않는다', () => {
  const broken = stop('x', '좌표 없음', Number.NaN, 127.4);
  const outside = stop('y', '범위 밖', 200, 127.4);
  const usable = usableStops([A, broken, outside, { ...A }, C]);
  assert.deepEqual(usable.map((place) => place.id), ['a', 'c']);
  assert.equal(planRoute([A]).legs.length, 0);
  assert.deepEqual(routePolyline([A]), []);
  assert.deepEqual(planRoute([]).stops, []);
});

test('출발점을 모르는 id 로 주면 목록의 첫 장소에서 출발한다', () => {
  const plan = planRoute([C, A, B], { startId: '없는 id' });
  assert.equal(plan.stops[0]?.id, 'c');
});

test('pickRouteSeed: 후보가 많으면 한가운데에서 가까운 6곳만 동선 후보로 고른다', () => {
  const many = [
    ...Array.from({ length: 20 }, (_, index) => stop(`near${index}`, `가까운 ${index}`, 36.32 + index * 0.0004, 127.42 + index * 0.0004)),
    stop('far1', '먼 곳 1', 37.55, 126.97),
    stop('far2', '먼 곳 2', 35.1, 129.0),
  ];
  const seed = pickRouteSeed(many);
  assert.equal(seed.length, ROUTE_MAX_STOPS);
  assert.ok(seed.every((place) => !place.id.startsWith('far')), '멀리 떨어진 곳은 동선 후보에서 빠진다');
  assert.deepEqual(pickRouteSeed(many), seed, '같은 목록이면 같은 결과(결정적)');
  // 6곳 이하면 모두 담는다.
  assert.equal(pickRouteSeed([A, B, C]).length, 3);
  assert.equal(pickRouteSeed([]).length, 0);
});

test('bestInsertIndex: 일자로 놓인 곳 사이에 넣으면 그 사이 자리를 고른다', () => {
  const left = stop('l', '왼쪽', 36.3, 127.4);
  const right = stop('r', '오른쪽', 36.3, 127.41);
  const middle = stop('m', '가운데', 36.3, 127.405);
  assert.equal(bestInsertIndex([left, right], middle), 1);
  assert.equal(bestInsertIndex([], middle), 0);
  assert.equal(bestInsertIndex([left], middle), 1);
});

test('사람이 읽는 거리·시간 문구', () => {
  assert.equal(routeDistanceLabel(0), '10m');
  assert.equal(routeDistanceLabel(850), '850m');
  assert.equal(routeDistanceLabel(1240), '1.2km');
  assert.equal(routeLegLabel(1240, 'car'), '1.2km · 차 4분');
  assert.equal(routeLegLabel(850, 'walk'), '850m · 도보 12분');
  assert.equal(routeLegLabel(2500, 'transit'), '2.5km · 대중교통 10분');
  assert.equal(routeTotalLabel(2400, 'walk'), '총 2.4km · 도보 34분');
  assert.equal(routeTotalLabel(2500, 'transit'), '총 2.5km · 대중교통 10분');
});

test('두 곳 미만이면 안내 문장을 준다', () => {
  assert.equal(routeShortfallNotice(ROUTE_MIN_STOPS), null);
  assert.match(routeShortfallNotice(1) ?? '', /두 곳 이상/);
});

test('목록이 커도(200곳) 한 번에 정리한다', () => {
  const big = Array.from({ length: 200 }, (_, index) =>
    stop(`big${index}`, `곳 ${index}`, 36.3 + (index % 20) * 0.001, 127.4 + Math.floor(index / 20) * 0.001),
  );
  const plan = planRoute(big);
  assert.equal(plan.stops.length, 200);
  assert.equal(plan.legs.length, 199);
});
