import assert from 'node:assert/strict';
import test from 'node:test';

import type { OpeningHours } from '../api/types';
import { describeOpeningHours, weekdayRows } from './openingHours';

/** 2026-12-07(월) 12:00 KST. `Date`는 UTC 기준이므로 03:00Z로 만든다. */
function kst(iso: string): Date {
  return new Date(iso);
}

function hours(overrides: Partial<OpeningHours> = {}): OpeningHours {
  return {
    source: 'google_places',
    fetched_at: '2026-12-06T09:00:00+0900',
    business_status: 'OPERATIONAL',
    open_now: null,
    utc_offset_minutes: 540,
    // 월~금 11:00–21:00, 토 11:00–다음날 02:00, 일 휴무
    periods: [
      { open_day: 1, open_minute: 660, close_day: 1, close_minute: 1260 },
      { open_day: 2, open_minute: 660, close_day: 2, close_minute: 1260 },
      { open_day: 3, open_minute: 660, close_day: 3, close_minute: 1260 },
      { open_day: 4, open_minute: 660, close_day: 4, close_minute: 1260 },
      { open_day: 5, open_minute: 660, close_day: 5, close_minute: 1260 },
      { open_day: 6, open_minute: 660, close_day: 0, close_minute: 120 },
    ],
    current_periods: null,
    weekday_descriptions: null,
    ...overrides,
  };
}

test('describeOpeningHours: 영업 중이면 닫는 시각을 붙인다', () => {
  const state = describeOpeningHours(hours(), kst('2026-12-07T12:00:00+09:00'));
  assert.equal(state.kind, 'open');
  assert.equal(state.label, '영업 중 · 21:00에 닫아요');
  assert.deepEqual(state.todayRanges, ['11:00–21:00']);
  assert.equal(state.openNow, true);
});

test('describeOpeningHours: 문 열기 전과 닫은 뒤를 우리말로 알린다', () => {
  assert.equal(
    describeOpeningHours(hours(), kst('2026-12-07T09:00:00+09:00')).label,
    '11:00에 열어요',
  );
  assert.equal(
    describeOpeningHours(hours(), kst('2026-12-07T22:00:00+09:00')).label,
    '내일 11:00에 열어요',
  );
});

test('describeOpeningHours: 쉬는 날은 "오늘 휴무"로 한 줄에 정리한다', () => {
  const state = describeOpeningHours(hours(), kst('2026-12-06T15:00:00+09:00')); // 일요일
  assert.equal(state.kind, 'closed_today');
  assert.equal(state.label, '오늘 휴무 · 내일 11:00에 열어요');
  assert.deepEqual(state.todayRanges, []);
});

test('describeOpeningHours: 토요일 자정을 넘긴 영업은 일요일 새벽에도 영업 중이다', () => {
  const state = describeOpeningHours(hours(), kst('2026-12-13T01:00:00+09:00')); // 일요일 새벽
  assert.equal(state.kind, 'open');
  assert.equal(state.label, '영업 중 · 02:00에 닫아요');
});

test('describeOpeningHours: 공휴일 특별 영업시간이 있으면 그것을 먼저 쓴다', () => {
  const state = describeOpeningHours(
    hours({
      current_periods: [{ open_day: 1, open_minute: 600, close_day: 1, close_minute: 960 }],
    }),
    kst('2026-12-07T12:00:00+09:00'),
  );
  assert.equal(state.label, '영업 중 · 16:00에 닫아요');
  assert.deepEqual(state.todayRanges, ['10:00–16:00']);
});

test('describeOpeningHours: 폐업·임시 휴무는 영업시간보다 먼저 알린다', () => {
  assert.equal(describeOpeningHours(hours({ business_status: 'CLOSED_PERMANENTLY' })).label, '폐업한 곳');
  assert.equal(describeOpeningHours(hours({ business_status: 'CLOSED_TEMPORARILY' })).label, '임시 휴무');
});

test('describeOpeningHours: 요일별 시간이 없어도 제공처의 open_now가 있으면 보여 준다', () => {
  assert.equal(
    describeOpeningHours(hours({ periods: null, current_periods: null, open_now: true })).label,
    '영업 중',
  );
  const closed = describeOpeningHours(hours({ periods: null, current_periods: null, open_now: false }));
  assert.equal(closed.kind, 'closed_now');
});

test('describeOpeningHours: 정보가 없으면 배지를 그리지 않는다', () => {
  const state = describeOpeningHours(hours({ periods: null, current_periods: null }));
  assert.equal(state.kind, 'unknown');
  assert.equal(state.label, '');
});

test('describeOpeningHours: 서버가 준 현지 UTC 오프셋으로 요일을 계산한다', () => {
  // 2026-12-07 16:00 UTC = 2026-12-08(화) 01:00 KST → 문 닫힘, 다음 영업은 11:00.
  const state = describeOpeningHours(hours(), kst('2026-12-07T16:00:00+00:00'));
  assert.equal(state.kind, 'opens_later');
  assert.equal(state.label, '11:00에 열어요');
});

test('weekdayRows: 요일 설명이 있으면 그대로, 없으면 periods로 만든다', () => {
  assert.deepEqual(weekdayRows(hours({ weekday_descriptions: ['월요일: 오전 11:00 – 오후 9:00'] })), [
    { day: '월', text: '월요일: 오전 11:00 – 오후 9:00' },
  ]);
  const rows = weekdayRows(hours());
  assert.equal(rows[0]?.text, '휴무'); // 일요일
  assert.equal(rows[1]?.text, '11:00–21:00'); // 월요일
  assert.equal(rows[6]?.text, '11:00–02:00'); // 토요일
});
