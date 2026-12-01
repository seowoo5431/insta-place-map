import test from 'node:test';
import assert from 'node:assert/strict';

import type { AISummary } from '../api/types';
import { hasSummary, summaryBullets, summaryToNote } from './aiSummary';

const SUMMARY: AISummary = {
  headline: '성수동 카페 · 팡도르 · 웨이팅 주의',
  bullets: [
    { key: 'menu', label: '추천 메뉴', text: '팡도르 7,000원' },
    { key: 'tip', label: '웨이팅', text: '주말엔 웨이팅 30분' },
  ],
};

test('summaryToNote: 제목 + 불릿을 한 줄 메모로', () => {
  assert.equal(
    summaryToNote(SUMMARY),
    '성수동 카페 · 팡도르 · 웨이팅 주의 · 팡도르 7,000원 · 주말엔 웨이팅 30분',
  );
});

test('summaryToNote: 200자를 넘으면 자르고 말줄임표를 붙인다', () => {
  const long: AISummary = {
    headline: '성수동 카페의 긴 요약 '.repeat(30),
    bullets: [{ key: 'tip', label: '주차', text: '주차는 건물 뒤편에 3대만 가능해요' }],
  };
  const note = summaryToNote(long);
  assert.ok(note.length <= 200, String(note.length));
  assert.ok(note.endsWith('…'));
});

test('summaryToNote: 요약이 없으면 빈 문자열', () => {
  assert.equal(summaryToNote(null), '');
  assert.equal(hasSummary(null), false);
});

test('summaryBullets: 빈 문장은 뺀다', () => {
  const summary: AISummary = {
    headline: '제목',
    bullets: [
      { key: 'menu', label: '추천 메뉴', text: '  ' },
      { key: 'tip', label: '주차', text: '3대 가능' },
    ],
  };
  assert.deepEqual(summaryBullets(summary).map((bullet) => bullet.text), ['3대 가능']);
  assert.equal(hasSummary(summary), true);
});
