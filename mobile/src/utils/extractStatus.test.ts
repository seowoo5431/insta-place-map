import test from 'node:test';
import assert from 'node:assert/strict';

import {
  elapsedLabel,
  EXTRACT_SLOW_MS,
  extractPhase,
  extractPhaseDetail,
  extractPhaseTitle,
  isSlowExtract,
} from './extractStatus';

test('extractPhase: 12초가 지나야 slow 로 바뀐다', () => {
  // 2026-12-17 AI 테스터(지은): 정상 속도(6~7초)에서도 3.5초 만에 경고가 떠 불안했다.
  // 경고는 12초로 미룬다(그 전에는 무엇을 하는지만 조용히 보여 준다).
  assert.equal(extractPhase(0), 'starting');
  assert.equal(extractPhase(1199), 'starting');
  assert.equal(extractPhase(1200), 'checking');
  assert.equal(extractPhase(6999), 'checking');
  assert.equal(extractPhase(11999), 'checking');
  assert.equal(extractPhase(12000), 'slow');
  assert.equal(EXTRACT_SLOW_MS >= 12000, true);
  assert.equal(isSlowExtract(EXTRACT_SLOW_MS), true);
  assert.equal(isSlowExtract(-100), false);
});

test('느린 응답 안내: 기다리는 이유와 다른 길을 함께 알려 준다', () => {
  const title = extractPhaseTitle('slow');
  assert.match(title, /외부 링크 정보를 확인하거나 연결을 준비하고 있어요/);
  const detail = extractPhaseDetail('slow');
  assert.match(detail, /취소/);
  assert.match(detail, /캡션/);
});

test('진행 문구에 가짜 퍼센트·남은 시간이 없다', () => {
  const texts = [
    extractPhaseTitle('starting'),
    extractPhaseTitle('checking'),
    extractPhaseTitle('slow'),
    extractPhaseDetail('starting'),
    extractPhaseDetail('checking'),
    extractPhaseDetail('slow'),
  ];
  for (const text of texts) {
    assert.equal(/%/.test(text), false, text);
    assert.equal(/남은/.test(text), false, text);
  }
});

test('elapsedLabel: 실제로 흐른 시간만 표시한다', () => {
  assert.equal(elapsedLabel(0), '방금 시작');
  assert.equal(elapsedLabel(999), '방금 시작');
  assert.equal(elapsedLabel(1500), '1초 지남');
  assert.equal(elapsedLabel(4200), '4초 지남');
  assert.equal(elapsedLabel(Number.NaN), '방금 시작');
});
