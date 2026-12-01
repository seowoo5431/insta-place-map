import test from 'node:test';
import assert from 'node:assert/strict';

import { addTags, normalizeTag, normalizeTags, removeTag, splitTagInput, suggestTags, tagHint } from './tags';

test('normalizeTag: 앞의 #·공백을 지우고 12자까지만 받는다', () => {
  assert.equal(normalizeTag('#데이트'), '데이트');
  assert.equal(normalizeTag('  #  웨이팅주의 '), '웨이팅주의');
  assert.equal(normalizeTag('웨이팅 주의'), '웨이팅 주의');
  assert.equal(normalizeTag('이 태그는 열두 자를 넘는 문장입니다'), null);
  assert.equal(normalizeTag('   '), null);
});

test('normalizeTags: 중복을 합치고 8개까지', () => {
  assert.deepEqual(normalizeTags(['#데이트', '웨이팅주의', '데이트']), ['데이트', '웨이팅주의']);
  assert.equal(normalizeTags(Array.from({ length: 12 }, (_, index) => `태그${index}`)).length, 8);
});

test('splitTagInput: 쉼표·#으로 여러 태그, 띄어쓰기는 태그 안에 둔다', () => {
  assert.deepEqual(splitTagInput('웨이팅주의, 브런치 #데이트'), ['웨이팅주의', '브런치', '데이트']);
  assert.deepEqual(splitTagInput('웨이팅 주의'), ['웨이팅 주의']);
  assert.deepEqual(splitTagInput(' , '), []);
});

test('addTags·removeTag: 자유 태그를 더하고 뺀다', () => {
  assert.deepEqual(addTags(['데이트'], '웨이팅주의, #데이트'), ['데이트', '웨이팅주의']);
  assert.deepEqual(removeTag(['데이트', '브런치'], '데이트'), ['브런치']);
});

test('suggestTags: 이미 고른 태그는 빼고 사전 순서대로', () => {
  assert.deepEqual(suggestTags(['데이트', '브런치', '커피'], ['브런치']), ['데이트', '커피']);
});

test('tagHint: 남은 칸 수를 알린다', () => {
  assert.equal(tagHint([]), '8개 더 넣을 수 있어요');
  assert.equal(tagHint(Array(8).fill('태그')), '태그는 8개까지예요');
});
