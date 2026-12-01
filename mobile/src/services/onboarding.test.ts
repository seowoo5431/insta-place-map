import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ONBOARDING_STORAGE_KEY,
  hasSeenOnboarding,
  markOnboardingSeen,
  type KeyValueStore,
} from './onboarding';

function memoryStore(initial: Record<string, string> = {}, options: { failGet?: boolean; failSet?: boolean } = {}): KeyValueStore & {
  dump: () => Record<string, string>;
} {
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
  };
}

test('처음 설치: 표시가 없으면 안내를 띄운다', async () => {
  assert.equal(await hasSeenOnboarding(memoryStore()), false);
});

test('건너뛰기·시작하기: 닫으면 같은 키에 시각을 남기고 다시 띄우지 않는다', async () => {
  const store = memoryStore();
  await markOnboardingSeen(store, new Date('2026-12-01T09:00:00+09:00'));
  assert.equal(store.dump()[ONBOARDING_STORAGE_KEY], '2026-12-01T00:00:00.000Z');
  assert.equal(await hasSeenOnboarding(store), true);
  // 웹과 같은 키를 쓴다(한쪽에서 닫으면 다른 쪽도 다시 묻지 않도록 문서화).
  assert.equal(ONBOARDING_STORAGE_KEY, 'ttangkong.onboarding.v1');
});

test('저장소 오류: 읽지 못하면 안내를 띄우지 않고, 저장 실패도 예외를 던지지 않는다', async () => {
  assert.equal(await hasSeenOnboarding(memoryStore({}, { failGet: true })), true);
  await assert.doesNotReject(markOnboardingSeen(memoryStore({}, { failSet: true })));
});
