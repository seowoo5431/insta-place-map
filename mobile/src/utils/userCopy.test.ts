import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ERROR_COPY,
  LOADING_COPY,
  deleteRestoredNotice,
  deletedNotice,
  friendlyErrorFor,
  loadingLabel,
  objectParticle,
  withObjectParticle,
} from './userCopy';

test('friendlyErrorFor: 연결·시간초과·서버 오류는 사람 말로 바꾼다', () => {
  assert.equal(friendlyErrorFor('network_error'), ERROR_COPY.network);
  assert.match(friendlyErrorFor('timeout') ?? '', /다시 시도/);
  assert.equal(friendlyErrorFor('http_502'), ERROR_COPY.server);
  assert.equal(friendlyErrorFor('unknown', 503), ERROR_COPY.server);
  assert.equal(friendlyErrorFor('invalid_response'), ERROR_COPY.server);
});

test('friendlyErrorFor: 그 밖의 오류는 서버가 준 문장을 쓰게 null', () => {
  assert.equal(friendlyErrorFor('not_found', 404), null);
  assert.equal(friendlyErrorFor('rate_limited', 429), null);
  assert.equal(friendlyErrorFor('validation', 400), null);
});

test('문구에는 개발자 용어(초·서버·응답)가 남지 않는다', () => {
  const all = [...Object.values(ERROR_COPY), ...Object.values(LOADING_COPY)].join(' ');
  assert.ok(!/\d+초/.test(all), all);
  assert.ok(!all.includes('서버 응답'), all);
  assert.ok(!all.includes('타임아웃'), all);
});

test('loadingLabel: 이미 내용이 있으면 "새로 고치는 중"으로 낮춰 말한다', () => {
  assert.equal(loadingLabel('list'), LOADING_COPY.list);
  assert.equal(loadingLabel('list', true), LOADING_COPY.syncing);
  assert.equal(loadingLabel('map', true), LOADING_COPY.map);
});

test('deletedNotice: 이름이 있으면 따옴표로, 없으면 일반 문장', () => {
  assert.equal(deletedNotice('어니언 성수'), "'어니언 성수'를 지웠어요");
  assert.equal(deletedNotice('  '), '장소를 지웠어요');
  assert.match(deleteRestoredNotice('어니언 성수'), /되살렸어요/);
});

test('objectParticle: 받침에 맞게 을/를을 고른다(을(를) 자리표시자를 쓰지 않는다)', () => {
  assert.equal(withObjectParticle('땅콩집'), '땅콩집을');
  assert.equal(withObjectParticle('카페'), '카페를');
  assert.equal(withObjectParticle('성수'), '성수를');
  assert.equal(objectParticle('서울'), '을');
  assert.equal(objectParticle(''), '를');
  assert.equal(objectParticle('Cafe 123'), '를');
  assert.equal(deletedNotice('땅콩집'), "'땅콩집'을 지웠어요");
  assert.equal(deleteRestoredNotice('카페'), "'카페'를 되살렸어요");
});
