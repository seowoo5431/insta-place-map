import test from 'node:test';
import assert from 'node:assert/strict';

import type { RouteDirectionsResponse } from '../api/types';
import {
  directionMinutes,
  parseDirectionPath,
  resolveDirectionLegs,
  routeDirectionLegLabel,
  routeDirectionPaths,
  routeDirectionsFootnote,
  routeDirectionsTotal,
  routeDirectionsTotalLabel,
  stepStopsLabel,
  stepVehicleLabel,
  travelLegNumbers,
  travelStepMeta,
} from './routeDirections';
import { routeMetrics, routeTotalLabel } from './routePlanner';

const A = { lat: 36.3542, lng: 127.4285 };
const B = { lat: 36.3325, lng: 127.4342 };
const C = { lat: 36.3258, lng: 127.4392 };
const stops = [A, B, C];
const estimates = routeMetrics(stops.map((stop, index) => ({ id: `s${index}`, name: `곳 ${index}`, ...stop }))).legs;

const transitResponse: RouteDirectionsResponse = {
  mode: 'transit',
  mode_label: '대중교통',
  provider: 'kakao',
  status: 'ok',
  total: { distance_m: 4920, duration_sec: 2283, leg_count: 1 },
  legs: [
    {
      from_index: 0,
      to_index: 1,
      distance_m: 4920,
      duration_sec: 2283,
      summary: '버스+지하철 · 38분 · 환승 1회 · 1,550원',
      path: [
        [36.3542, 127.4285],
        [36.35, 127.43],
        [36.3325, 127.4342],
      ],
      steps: [
        {
          guidance: '일반 616 (효촌마을아파트 > 대동역3번출구)',
          type: 'bus',
          distance_m: 2305,
          duration_sec: 557,
          stops: ['효촌마을아파트', '대동역3번출구'],
          vehicles: [{ name: '616', type: '일반' }],
        },
        {
          guidance: '대동역까지 도보로 이동',
          type: 'walk',
          distance_m: 190,
          duration_sec: 252,
        },
        {
          guidance: '1호선 (대동(우송대) > 대전역)',
          type: 'subway',
          distance_m: 1000,
          duration_sec: 110,
          stops: ['대동(우송대)', '대전역'],
          vehicles: [{ name: '1호선', type: '일반' }],
        },
      ],
    },
  ],
};

test('directionMinutes: 0초는 0분, 그 밖에는 최소 1분', () => {
  assert.equal(directionMinutes(0), 0);
  assert.equal(directionMinutes(20), 1);
  assert.equal(directionMinutes(3112), 52);
  assert.equal(directionMinutes(Number.NaN), 0);
});

test('parseDirectionPath: [위도, 경도] 목록만 남기고 2점 미만은 빈 배열', () => {
  const parsed = parseDirectionPath([
    [36.3542, 127.4285],
    [36.3325, 127.4342],
    [999, 127],
    ['x', 127],
    [36.3, 200],
  ]);
  assert.deepEqual(parsed, [
    { latitude: 36.3542, longitude: 127.4285 },
    { latitude: 36.3325, longitude: 127.4342 },
  ]);
  assert.deepEqual(parseDirectionPath([[36.3542, 127.4285]]), []);
  assert.deepEqual(parseDirectionPath(null), []);
  assert.deepEqual(parseDirectionPath('nope'), []);
});

test('실제 경로가 있는 구간은 실측 거리·시간·경로를 쓰고, 없는 구간은 직선 추정으로 채운다', () => {
  const legs = resolveDirectionLegs(stops, estimates, 'transit', transitResponse);
  assert.equal(legs.length, 2);
  const [first, second] = legs;
  assert.ok(first && second);

  assert.equal(first.source, 'api');
  assert.equal(first.meters, 4920);
  assert.equal(first.seconds, 2283);
  assert.equal(first.minutes, 38);
  assert.equal(first.summary, '버스+지하철 · 38분 · 환승 1회 · 1,550원');
  assert.equal(first.steps.length, 3);
  assert.deepEqual(first.path, [
    { latitude: 36.3542, longitude: 127.4285 },
    { latitude: 36.35, longitude: 127.43 },
    { latitude: 36.3325, longitude: 127.4342 },
  ]);

  // 1번 구간(1→2)은 응답에 없다 → 직선 추정치(대중교통 속도).
  assert.equal(second.source, 'estimate');
  assert.equal(second.meters, estimates[1]?.meters);
  assert.equal(second.seconds, null);
  assert.equal(second.minutes, estimates[1]?.meters ? Math.max(3, Math.round((estimates[1]?.meters ?? 0) / 250)) : 0);
  assert.equal(second.summary, null);
  assert.deepEqual(second.steps, []);
  assert.deepEqual(second.path, []);
});

test('응답이 없으면(로딩·실패) 모든 구간이 직선 추정이고, 화면 표기도 기존 추정 문구를 쓴다', () => {
  const legs = resolveDirectionLegs(stops, estimates, 'walk', null);
  assert.equal(legs.length, 2);
  assert.ok(legs.every((leg) => leg.source === 'estimate'));
  assert.equal(legs[0]?.meters, estimates[0]?.meters);
  assert.equal(legs[0]?.minutes, estimates[0]?.walkMinutes);
  const totalMeters = legs.reduce((sum, leg) => sum + leg.meters, 0);
  assert.equal(routeDirectionsTotalLabel(legs, 'walk'), routeTotalLabel(totalMeters, 'walk'));
  assert.deepEqual(routeDirectionPaths(legs), [[], []]);
});

test('도보 응답은 요약을 중복 표시하지 않고, 실제 합계 문구는 실측 시간을 쓴다', () => {
  const walkResponse: RouteDirectionsResponse = {
    mode: 'walk',
    mode_label: '도보',
    provider: 'kakao',
    status: 'ok',
    total: { distance_m: 3367, duration_sec: 3112, leg_count: 1 },
    legs: [
      {
        from_index: 0,
        to_index: 1,
        distance_m: 3367,
        duration_sec: 3112,
        summary: '도보 52분 · 3.4km',
        steps: [{ guidance: '117m 이동', type: 'walk', distance_m: 117, duration_sec: 105 }],
        path: [
          [36.3542, 127.4285],
          [36.3325, 127.4342],
        ],
      },
    ],
  };
  const twoStops = [A, B];
  const twoEstimates = routeMetrics(twoStops.map((stop, index) => ({ id: `w${index}`, name: `곳 ${index}`, ...stop }))).legs;
  const legs = resolveDirectionLegs(twoStops, twoEstimates, 'walk', walkResponse);
  assert.equal(legs[0]?.source, 'api');
  assert.equal(legs[0]?.summary, null);
  assert.equal(routeDirectionLegLabel(legs[0]!, 'walk'), '3.4km · 도보 52분');
  assert.equal(routeDirectionsTotalLabel(legs, 'walk'), '총 3.4km · 도보 52분');
  const paths = routeDirectionPaths(legs);
  assert.deepEqual(paths[0], [
    { latitude: 36.3542, longitude: 127.4285 },
    { latitude: 36.3325, longitude: 127.4342 },
  ]);
});

test('routeDirectionsTotal: 실제 구간 수와 합계를 함께 센다', () => {
  const legs = resolveDirectionLegs(stops, estimates, 'transit', transitResponse);
  const total = routeDirectionsTotal(legs);
  assert.equal(total.apiLegCount, 1);
  assert.equal(total.totalLegCount, 2);
  assert.equal(total.meters, 4920 + (estimates[1]?.meters ?? 0));
  assert.equal(total.minutes, 38 + (legs[1]?.minutes ?? 0));
});

test('대중교통 단계 보조 문구: 노선·정류장 구간·시간·거리', () => {
  const bus = transitResponse.legs[0]!.steps[0]!;
  assert.equal(stepVehicleLabel(bus), '616');
  assert.equal(stepStopsLabel(bus), '효촌마을아파트 → 대동역3번출구');
  assert.equal(travelStepMeta(bus), '616 · 효촌마을아파트 → 대동역3번출구 · 9분 · 2.3km');

  const manyStops = {
    ...bus,
    stops: ['한숲아파트', '한남', '대덕구청', '대전역'],
    vehicles: [{ name: '314', type: '일반' }, { name: '711', type: '일반' }],
  };
  assert.equal(stepVehicleLabel(manyStops), '314, 711');
  assert.equal(stepStopsLabel(manyStops), '한숲아파트 → 대전역 (4개 정류장)');

  const walk = transitResponse.legs[0]!.steps[1]!;
  assert.equal(travelStepMeta(walk), '4분 · 190m');
  assert.equal(travelStepMeta({ guidance: '출발지', type: 'start', distance_m: 0, duration_sec: 0 }), '');
});

test('콘솔 구간 표기: 1번 출발 → 2번, 2번 → 3번', () => {
  assert.equal(travelLegNumbers(0), '1번 출발 → 2번');
  assert.equal(travelLegNumbers(1), '2번 → 3번');
});

test('안내 한 줄: 불러오는 중·실제·일부·실패를 구분한다', () => {
  assert.match(routeDirectionsFootnote('loading', 'walk'), /불러오는 중/);
  assert.match(routeDirectionsFootnote('ready', 'transit'), /카카오 길찾기 기준/);
  assert.match(routeDirectionsFootnote('partial', 'car'), /일부 구간은 직선 거리/);
  assert.match(routeDirectionsFootnote('error', 'walk'), /직선 거리 기준/);
  assert.match(routeDirectionsFootnote('idle', 'walk'), /직선 거리 기준/);
  // 2026-12-21 글자 다이어트: 각 안내는 한 줄짜리 짧은 문구다.
  for (const status of ['loading', 'ready', 'partial', 'limited', 'error', 'idle'] as const) {
    assert.ok(routeDirectionsFootnote(status, 'walk').length <= 18, `${status} 안내가 너무 길다`);
  }
});

test('좌표 타입이 어긋난 응답 구간은 직선 추정으로 안전하게 폴백한다', () => {
  const broken = {
    ...transitResponse,
    legs: [
      {
        ...transitResponse.legs[0]!,
        distance_m: Number.NaN,
      },
    ],
  } as RouteDirectionsResponse;
  const legs = resolveDirectionLegs(stops, estimates, 'transit', broken);
  assert.equal(legs[0]?.source, 'estimate');
  assert.equal(legs[0]?.meters, estimates[0]?.meters);
});

test('한도 도달(limited) 응답은 모든 구간을 직선 추정으로 유지한다', () => {
  const limited: RouteDirectionsResponse = {
    mode: 'walk',
    mode_label: '도보',
    provider: 'kakao',
    status: 'limited',
    total: { distance_m: 0, duration_sec: 0, leg_count: 0 },
    legs: [],
    failed_legs: [
      { from_index: 0, to_index: 1, reason: 'daily_budget_exceeded' },
      { from_index: 1, to_index: 2, reason: 'daily_budget_exceeded' },
    ],
    warning: '오늘 실시간 길찾기 호출 한도에 닿아 지금은 직선 거리로 안내할게요.',
  };
  const legs = resolveDirectionLegs(stops, estimates, 'walk', limited);
  assert.equal(legs.length, 2);
  assert.ok(legs.every((leg) => leg.source === 'estimate' && leg.path.length === 0));
  const totalMeters = (estimates[0]?.meters ?? 0) + (estimates[1]?.meters ?? 0);
  assert.equal(routeDirectionsTotalLabel(legs, 'walk'), routeTotalLabel(totalMeters, 'walk'));
  assert.match(routeDirectionsFootnote('limited', 'walk'), /한도 도달/);
  assert.match(routeDirectionsFootnote('limited', 'walk'), /직선 거리/);
});
