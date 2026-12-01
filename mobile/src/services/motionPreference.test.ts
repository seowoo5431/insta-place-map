import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearMotionPreference,
  loadMotionPreference,
  motionStatusText,
  MOTION_STORAGE_KEY,
  parseMotionPreference,
  resolveDecorativeMotion,
  saveMotionPreference,
  serializeMotionPreference,
  type KeyValueStore,
} from './motionPreference';

function memoryStore(initial: Record<string, string> = {}, options: { failGet?: boolean; failSet?: boolean } = {}) {
  const data = new Map(Object.entries(initial));
  const store: KeyValueStore = {
    async getItem(key) {
      if (options.failGet) throw new Error('storage down');
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      if (options.failSet) throw new Error('storage full');
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  return { store, data };
}

test('parseMotionPreference: 저장값을 읽고, 모르는 값은 기본값(켜짐)', () => {
  assert.equal(parseMotionPreference('on'), true);
  assert.equal(parseMotionPreference('off'), false);
  assert.equal(parseMotionPreference(' FALSE '), false);
  assert.equal(parseMotionPreference('1'), true);
  assert.equal(parseMotionPreference(null), true);
  assert.equal(parseMotionPreference('garbage'), true);
});

test('serializeMotionPreference: 다시 읽으면 같은 값', () => {
  assert.equal(parseMotionPreference(serializeMotionPreference(false)), false);
  assert.equal(parseMotionPreference(serializeMotionPreference(true)), true);
});

test('resolveDecorativeMotion: 기기 동작 줄이기가 사용자 토글보다 우선한다', () => {
  assert.equal(resolveDecorativeMotion({ userEnabled: true, systemReduceMotion: false }), true);
  assert.equal(resolveDecorativeMotion({ userEnabled: false, systemReduceMotion: false }), false);
  assert.equal(resolveDecorativeMotion({ userEnabled: true, systemReduceMotion: true }), false);
  assert.equal(resolveDecorativeMotion({ userEnabled: false, systemReduceMotion: true }), false);
});

test('load/save: 사용자가 끄면 다음 실행에서도 꺼짐으로 시작한다', async () => {
  const { store, data } = memoryStore();
  const first = await loadMotionPreference(store, false);
  assert.deepEqual(first, { userEnabled: true, systemReduceMotion: false, stored: false });

  assert.equal(await saveMotionPreference(store, false), true);
  assert.equal(data.get(MOTION_STORAGE_KEY), 'off');

  const second = await loadMotionPreference(store, false);
  assert.deepEqual(second, { userEnabled: false, systemReduceMotion: false, stored: true });

  // 기기 설정이 켜지면 저장값이 켜짐이어도 그리지 않는다.
  const withReduce = await loadMotionPreference(store, true);
  assert.equal(resolveDecorativeMotion(withReduce), false);
});

test('load/save: 저장소가 고장 나도 예외 없이 기본값으로 동작한다', async () => {
  const brokenRead = memoryStore({}, { failGet: true });
  const loaded = await loadMotionPreference(brokenRead.store, false);
  assert.equal(loaded.userEnabled, true);
  assert.equal(loaded.stored, false);

  const brokenWrite = memoryStore({}, { failSet: true });
  assert.equal(await saveMotionPreference(brokenWrite.store, false), false);
});

test('clearMotionPreference: 지우면 다음 실행은 기본값', async () => {
  const { store, data } = memoryStore({ [MOTION_STORAGE_KEY]: 'off' });
  await clearMotionPreference(store);
  assert.equal(data.has(MOTION_STORAGE_KEY), false);
  assert.equal((await loadMotionPreference(store, false)).userEnabled, true);
});

test('motionStatusText: 상태를 색이 아니라 글로 알려 준다', () => {
  assert.match(motionStatusText({ userEnabled: true, systemReduceMotion: false }), /켜짐/);
  assert.match(motionStatusText({ userEnabled: false, systemReduceMotion: false }), /꺼짐/);
  assert.match(motionStatusText({ userEnabled: true, systemReduceMotion: true }), /동작 줄이기/);
});
