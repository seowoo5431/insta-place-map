import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CALENDAR_MAX_DATE,
  buildMonthGrid,
  formatPartyDateRange,
  monthTitle,
  parseDateKey,
  rangeDays,
  selectionSummary,
  tapDate,
  todayKey,
  toDateKey,
} from './calendar';

/**
 * 파티 '만나는 날' 달력 회귀 검사.
 * - 달력 그리드(일요일 시작·오늘 이전 비활성)와
 * - 시작 → 끝 두 번 탭으로 기간을 잡는 규칙,
 * - 기간이 `12월 5일 ~ 12월 7일 (3일)`로 보이는지.
 */

test('toDateKey/parseDateKey: 로컬 날짜를 YYYY-MM-DD로 다룬다', () => {
  assert.equal(toDateKey(new Date(2026, 11, 5)), '2026-12-05');
  assert.equal(todayKey(new Date(2026, 0, 9, 23, 59)), '2026-01-09');
  assert.equal(parseDateKey('2026-12-05')?.getDate(), 5);
  assert.equal(parseDateKey('2026-12-05 15:00')?.getMonth(), 11);
  assert.equal(parseDateKey('2026-02-30'), null); // 없는 날짜
  assert.equal(parseDateKey('12/5'), null);
  assert.equal(monthTitle(new Date(2026, 11, 1)), '2026년 12월');
});

test('buildMonthGrid: 일요일 시작 7칸, 오늘 이전·최대 범위 밖은 선택 불가', () => {
  const rows = buildMonthGrid(new Date(2026, 11, 1), '2026-12-02', CALENDAR_MAX_DATE, {
    start: '2026-12-05',
    end: '2026-12-07',
  });
  assert.ok(rows.length >= 5);
  assert.ok(rows.every((row) => row.length === 7));

  const cells = rows.flat().filter((cell) => cell !== null);
  assert.equal(cells.length, 31);
  // 2026-12-01은 화요일 → 앞 빈 칸 2개(일·월).
  assert.equal(rows[0]?.[0], null);
  assert.equal(rows[0]?.[1], null);
  assert.equal(rows[0]?.[2]?.key, '2026-12-01');

  assert.equal(cells.find((cell) => cell?.key === '2026-12-01')?.disabled, true);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-02')?.disabled, false);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-02')?.isToday, true);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-05')?.isStart, true);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-06')?.inRange, true);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-07')?.isEnd, true);
  assert.equal(cells.find((cell) => cell?.key === '2026-12-08')?.inRange, false);
});

test('buildMonthGrid: 최대 날짜(2028-12-31) 뒤는 선택 불가', () => {
  const rows = buildMonthGrid(new Date(2028, 11, 1), '2026-12-02', CALENDAR_MAX_DATE, null);
  const cells = rows.flat().filter((cell) => cell !== null);
  assert.equal(cells.find((cell) => cell?.key === CALENDAR_MAX_DATE)?.disabled, false);
  assert.equal(cells.find((cell) => cell?.key === '2029-01-01'), undefined);
  const beyond = buildMonthGrid(new Date(2029, 0, 1), '2026-12-02', CALENDAR_MAX_DATE, null);
  assert.ok(beyond.flat().every((cell) => cell === null || cell.disabled));
});

test('tapDate: 시작 → 끝 두 번, 세 번째는 새 선택', () => {
  const start = tapDate(null, '2026-12-05');
  assert.deepEqual(start, { start: '2026-12-05', end: null });
  const range = tapDate(start, '2026-12-07');
  assert.deepEqual(range, { start: '2026-12-05', end: '2026-12-07' });
  const again = tapDate(range, '2026-12-09');
  assert.deepEqual(again, { start: '2026-12-09', end: null });
  // 거꾸로 누르면 그 날이 새 시작이 된다.
  assert.deepEqual(tapDate({ start: '2026-12-07', end: null }, '2026-12-05'), {
    start: '2026-12-05',
    end: null,
  });
  // 같은 날을 두 번 누르면 아직 하루(끝 미정).
  assert.deepEqual(tapDate(start, '2026-12-05'), { start: '2026-12-05', end: null });
});

test('formatPartyDateRange: 하루/기간/해 넘김/예전 자유 입력', () => {
  const today = '2026-12-02';
  assert.equal(formatPartyDateRange('2026-12-05', null, today), '12월 5일');
  assert.equal(formatPartyDateRange('2026-12-05', '2026-12-05', today), '12월 5일');
  assert.equal(formatPartyDateRange('2026-12-05', '2026-12-07', today), '12월 5일 ~ 12월 7일 (3일)');
  assert.equal(
    formatPartyDateRange('2026-12-30', '2027-01-02', today),
    '12월 30일 ~ 2027년 1월 2일 (4일)',
  );
  assert.equal(formatPartyDateRange('2025-12-05', null, today), '2025년 12월 5일');
  assert.equal(formatPartyDateRange('12/5 오후 3시', null, today), '12/5 오후 3시');
  assert.equal(formatPartyDateRange(null, null, today), '');
  // 끝이 시작보다 앞이면(서버가 막지만) 기간 없이 시작일만 보여 준다.
  assert.equal(formatPartyDateRange('2026-12-07', '2026-12-05', today), '12월 7일');
});

test('rangeDays/selectionSummary', () => {
  assert.equal(rangeDays('2026-12-05', '2026-12-07'), 3);
  assert.equal(rangeDays('2026-12-05', null), 1);
  assert.equal(rangeDays('2026-12-07', '2026-12-05'), null);
  assert.equal(selectionSummary(null), '날짜 없이');
  assert.equal(selectionSummary({ start: '2026-12-05', end: null }), '12월 5일');
  assert.equal(
    selectionSummary({ start: '2026-12-05', end: '2026-12-07' }),
    '12월 5일 ~ 12월 7일 (3일)',
  );
});
