import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeVisitDate, todayVisitDate, visitDateError, visitDateLabel, visitDateText } from './visitRecord';

test('visitDateText: ISO 문자열에서 날짜만 꺼내고 이상한 값은 비운다', () => {
  assert.equal(visitDateText('2026-12-02T09:30:00+09:00'), '2026-12-02');
  assert.equal(visitDateText('2026-12-02'), '2026-12-02');
  assert.equal(visitDateText('12/02/2026'), '');
  assert.equal(visitDateText(null), '');
});

test('normalizeVisitDate: 실제 달력 날짜만 통과한다', () => {
  assert.equal(normalizeVisitDate('2026-12-02'), '2026-12-02');
  assert.equal(normalizeVisitDate(' 2026-02-28 '), '2026-02-28');
  assert.equal(normalizeVisitDate('2026-02-30'), null);
  assert.equal(normalizeVisitDate('2026-13-01'), null);
  assert.equal(normalizeVisitDate('오늘'), null);
  assert.equal(normalizeVisitDate(''), null);
});

test('todayVisitDate: 기기 시간대 기준 오늘 날짜', () => {
  assert.equal(todayVisitDate(new Date(2026, 11, 5, 23, 30)), '2026-12-05');
  assert.equal(todayVisitDate(new Date(2026, 0, 1, 0, 5)), '2026-01-01');
});

test('visitDateError: 다녀왔어요일 때만 형식을 검사한다', () => {
  assert.equal(visitDateError('2026-12-02', true), null);
  assert.equal(visitDateError('', true), null);
  assert.equal(visitDateError('2026-02-30', true), '날짜는 2026-12-02처럼 넣어 주세요.');
  assert.equal(visitDateError('2026-02-30', false), null);
});

test('visitDateLabel: 화면에는 한글 날짜로 보여 준다', () => {
  assert.equal(visitDateLabel('2026-12-02T09:30:00+09:00'), '2026년 12월 2일');
  assert.equal(visitDateLabel(''), null);
});
