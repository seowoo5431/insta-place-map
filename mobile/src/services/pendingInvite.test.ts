import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PENDING_INVITE_STORAGE_KEY,
  clearPendingInvite,
  loadPendingInvite,
  savePendingInvite,
  type KeyValueStore,
} from './pendingInvite';

function memoryStore(
  initial: Record<string, string> = {},
  options: { failGet?: boolean; failSet?: boolean } = {},
): KeyValueStore & { dump: () => Record<string, string> } {
  const data = { ...initial };
  return {
    dump: () => ({ ...data }),
    async getItem(key) {
      if (options.failGet) throw new Error('storage down');
      return data[key] ?? null;
    },
    async setItem(key, value) {
      if (options.failSet) throw new Error('storage full');
      data[key] = value;
    },
    async removeItem(key) {
      delete data[key];
    },
  };
}

const NOW = new Date('2026-12-02T10:00:00+09:00');

test('초대 링크 하나로 파티 코드·추천코드를 함께 저장한다', async () => {
  const store = memoryStore();
  await savePendingInvite(store, { partyCode: 'K7M2Q9', referralCode: 'pn-ab3k' }, NOW);
  const loaded = await loadPendingInvite(store, NOW);
  assert.deepEqual(loaded, { partyCode: 'k7m2q9', referralCode: 'PN-AB3K', savedAt: NOW.toISOString() });
});

test('빈 값은 저장하지 않고, 하나만 있어도 저장한다', async () => {
  const store = memoryStore();
  await savePendingInvite(store, {}, NOW);
  assert.equal(await loadPendingInvite(store, NOW), null);

  await savePendingInvite(store, { referralCode: 'PN-AB3K' }, NOW);
  assert.deepEqual(await loadPendingInvite(store, NOW), {
    partyCode: null,
    referralCode: 'PN-AB3K',
    savedAt: NOW.toISOString(),
  });
});

test('7일이 지난 초대는 버린다', async () => {
  const store = memoryStore();
  await savePendingInvite(store, { partyCode: 'k7m2q9' }, NOW);
  const later = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
  assert.equal(await loadPendingInvite(store, later), null);
  const soon = new Date(NOW.getTime() + 6 * 24 * 60 * 60 * 1000);
  assert.equal((await loadPendingInvite(store, soon))?.partyCode, 'k7m2q9');
});

test('깨진 값·저장소 오류는 null(앱 진입을 막지 않는다)', async () => {
  assert.equal(await loadPendingInvite(memoryStore({ [PENDING_INVITE_STORAGE_KEY]: '{oops' }), NOW), null);
  assert.equal(await loadPendingInvite(memoryStore({ [PENDING_INVITE_STORAGE_KEY]: '{}' }), NOW), null);
  assert.equal(await loadPendingInvite(memoryStore({}, { failGet: true }), NOW), null);
  await savePendingInvite(memoryStore({}, { failSet: true }), { partyCode: 'k7m2q9' }, NOW); // 예외 없음
});

test('처리한 초대는 지운다', async () => {
  const store = memoryStore();
  await savePendingInvite(store, { partyCode: 'k7m2q9' }, NOW);
  await clearPendingInvite(store);
  assert.equal(await loadPendingInvite(store, NOW), null);
});
