import test from 'node:test';
import assert from 'node:assert/strict';

import { VIEWER_KEY_STORAGE, getViewerKey, makeViewerKey, type ViewerKeyStorage } from './viewerKey';

function memoryStorage(initial: Record<string, string> = {}): ViewerKeyStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
  };
}

test('makeViewerKey: 같은 난수면 같은 키, 다르면 다른 키', () => {
  const a = makeViewerKey(() => 0.25, 1_700_000_000_000);
  const b = makeViewerKey(() => 0.25, 1_700_000_000_000);
  const c = makeViewerKey(() => 0.75, 1_700_000_000_000);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^v_/);
  assert.ok(a.length <= 64);
});

test('getViewerKey: 처음에는 만들어 저장하고, 다음에는 같은 키를 쓴다', async () => {
  const storage = memoryStorage();
  const first = await getViewerKey(storage, { random: () => 0.5, now: 42 });
  assert.equal(storage.data[VIEWER_KEY_STORAGE], first);
  const second = await getViewerKey(storage, { random: () => 0.9, now: 99 });
  assert.equal(second, first);
});

test('getViewerKey: 저장된 키의 공백은 다듬는다', async () => {
  const storage = memoryStorage({ [VIEWER_KEY_STORAGE]: '  v_saved  ' });
  assert.equal(await getViewerKey(storage), 'v_saved');
});

test('getViewerKey: 저장소를 못 써도 이번 실행용 키를 돌려준다', async () => {
  const storage: ViewerKeyStorage = {
    getItem: async () => {
      throw new Error('no storage');
    },
    setItem: async () => {
      throw new Error('no storage');
    },
  };
  const key = await getViewerKey(storage, { random: () => 0.1, now: 7 });
  assert.match(key, /^v_/);
});
