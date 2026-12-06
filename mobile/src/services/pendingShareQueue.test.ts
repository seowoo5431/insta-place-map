import test from 'node:test';
import assert from 'node:assert/strict';

import { resolvePendingFolder, splitPendingShares, type PendingShareLike } from './pendingShareQueue';

function item(overrides: Partial<PendingShareLike>): PendingShareLike {
  return {
    url: 'https://www.instagram.com/p/abc/',
    text: '',
    idempotency_key: 'k1',
    ...overrides,
  };
}

test('계정을 바꿔 로그인해도 A의 대기 링크를 B로 보내지 않는다', () => {
  const queued = [
    item({ idempotency_key: 'a1', account_id: 'g_a' }),
    item({ idempotency_key: 'b1', account_id: 'g_b' }),
    item({ idempotency_key: 'old1' }),
  ];
  const groups = splitPendingShares(queued, 'g_b');
  assert.deepEqual(groups.mine.map((row) => row.idempotency_key), ['b1']);
  assert.deepEqual(groups.others.map((row) => row.idempotency_key), ['a1'], '다른 계정 항목은 mine/legacy 어디에도 없다');
  assert.deepEqual(groups.legacy.map((row) => row.idempotency_key), ['old1']);
});

test('로그인 전(계정 없음) 항목은 자동 전송 대상이 아니다', () => {
  const groups = splitPendingShares([item({ idempotency_key: 'old1' })], 'g_a');
  assert.equal(groups.mine.length, 0);
  assert.equal(groups.legacy.length, 1);
});

test('같은 계정이면 폴더(collection_id)를 그대로 살린다', () => {
  const row = item({ account_id: 'g_a', collection_id: 'cl_1' });
  assert.deepEqual(resolvePendingFolder(row, new Set(['cl_1', 'cl_2'])), { folderId: 'cl_1', missing: false });
});

test('사라진 폴더는 링크를 버리지 않고 "폴더 없이" 담되 사용자에게 알린다', () => {
  const row = item({ account_id: 'g_a', collection_id: 'cl_gone' });
  assert.deepEqual(resolvePendingFolder(row, new Set(['cl_1'])), { folderId: null, missing: true });
  // 폴더를 고르지 않은 공유는 그대로 통과한다.
  assert.deepEqual(resolvePendingFolder(item({}), new Set()), { folderId: null, missing: false });
});

test('같은 계정이면 큐 순서를 지켜 보낸다', () => {
  const queued = [
    item({ idempotency_key: '1', account_id: 'g_a' }),
    item({ idempotency_key: '2', account_id: 'g_a' }),
  ];
  assert.deepEqual(splitPendingShares(queued, 'g_a').mine.map((row) => row.idempotency_key), ['1', '2']);
});
