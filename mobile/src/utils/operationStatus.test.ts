import test from 'node:test';
import assert from 'node:assert/strict';

import { operationCopy } from './operationStatus';

test('링크 저장 완료는 API 성공 뒤에만 쓰는 일관된 완료 문구를 제공한다', () => {
  const copy = operationCopy('link', 'saved');
  assert.equal(copy.title, '내 지도에 저장했어요');
  assert.equal(copy.characterState, 'planting');
});

test('처리 중과 오류는 작업별 문구와 맞는 캐릭터 상태를 쓴다', () => {
  assert.equal(operationCopy('link', 'working').title, '장소를 찾고 있어요');
  assert.equal(operationCopy('capture', 'working').characterState, 'searching');
  assert.equal(operationCopy('search', 'error').characterState, 'calm_error');
  assert.match(operationCopy('search', 'error').detail, /저장하지 않았어요/);
});

test('초기 입력과 분석 완료는 서로 다른 문구이며 완료 전 저장 성공으로 말하지 않는다', () => {
  assert.notEqual(operationCopy('link', 'idle').title, operationCopy('link', 'ready').title);
  assert.match(operationCopy('link', 'ready').detail, /아직 저장하지/);
  for (const kind of ['link', 'capture', 'search'] as const) {
    for (const phase of ['idle', 'working', 'ready', 'saving', 'error'] as const) assert.doesNotMatch(operationCopy(kind, phase).title, /저장했어요/);
  }
});

import * as operationSizing from "./operationStatus";
test("상태 안내 캐릭터는 설명과 버튼을 가리지 않는 40/64 크기다", () => {
 assert.deepEqual((operationSizing as unknown as { OPERATION_CHARACTER_SIZES: unknown }).OPERATION_CHARACTER_SIZES, { compact: 40, regular: 64 });
});
