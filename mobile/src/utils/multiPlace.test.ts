import test from 'node:test';
import assert from 'node:assert/strict';

import { looksLikeMultiPlace, multiPlaceSourceText } from './multiPlace';

test('multiPlaceSourceText: 가장 긴 글을 고른다', () => {
  assert.equal(multiPlaceSourceText('짧음', '더 긴 캡션입니다', null), '더 긴 캡션입니다');
  assert.equal(multiPlaceSourceText('', undefined), '');
});

test('looksLikeMultiPlace: 번호·불릿 목록이 두 줄 이상이면 참', () => {
  assert.equal(looksLikeMultiPlace('1. 성심당\n2. 어니언 성수'), true);
  assert.equal(looksLikeMultiPlace('- 첫 카페\n- 둘째 카페'), true);
  assert.equal(looksLikeMultiPlace('① 성심당\n② 성심당 케이크'), true);
});

test('looksLikeMultiPlace: 한 곳 소개 글은 거짓', () => {
  assert.equal(looksLikeMultiPlace('성수동 어니언 카페 다녀왔어요'), false);
  assert.equal(looksLikeMultiPlace(''), false);
  assert.equal(looksLikeMultiPlace(null), false);
});

test('looksLikeMultiPlace: 가게 - 주소 꼴이 두 줄 이상이면 참', () => {
  assert.equal(looksLikeMultiPlace('성심당 - 대전 중구\n어니언 - 서울 성동구'), true);
  assert.equal(looksLikeMultiPlace('성심당 - 대전 중구'), false);
});
