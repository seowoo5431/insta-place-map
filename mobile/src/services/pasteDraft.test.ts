import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearPasteDraft,
  loadPasteDraft,
  PASTE_DRAFT_KEY,
  parsePasteDraft,
  savePasteDraft,
  serializePasteDraft,
} from './pasteDraft';
import type { KeyValueStore } from './motionPreference';

function memoryStore(initial: Record<string, string> = {}, fail = false) {
  const data = new Map(Object.entries(initial));
  const store: KeyValueStore = {
    async getItem(key) {
      if (fail) throw new Error('read fail');
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      if (fail) throw new Error('write fail');
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  return { store, data };
}

test('parsePasteDraft: 저장값을 읽고, 망가진 값은 빈 칸', () => {
  assert.deepEqual(parsePasteDraft('{"url":"https://a.b/c","text":"캡션"}'), { url: 'https://a.b/c', text: '캡션' });
  assert.deepEqual(parsePasteDraft('not json'), { url: '', text: '' });
  assert.deepEqual(parsePasteDraft(null), { url: '', text: '' });
  assert.deepEqual(parsePasteDraft('{"url":5}'), { url: '', text: '' });
});

test('serializePasteDraft: 둘 다 비면 null(저장소에서 삭제)', () => {
  assert.equal(serializePasteDraft({ url: ' ', text: '\n' }), null);
  assert.ok(serializePasteDraft({ url: 'https://a.b', text: '' }));
});

test('시나리오 · 추출 실패 후 다시 열어도 입력이 남아 있다', async () => {
  const { store } = memoryStore();
  await savePasteDraft(store, { url: 'https://www.instagram.com/reel/ABC/', text: '어니언 성수' });
  assert.deepEqual(await loadPasteDraft(store), { url: 'https://www.instagram.com/reel/ABC/', text: '어니언 성수' });
});

test('시나리오 · 저장이 끝나면 비운다', async () => {
  const { store, data } = memoryStore({ [PASTE_DRAFT_KEY]: '{"url":"https://a.b","text":"x"}' });
  await clearPasteDraft(store);
  assert.equal(data.has(PASTE_DRAFT_KEY), false);
  assert.deepEqual(await loadPasteDraft(store), { url: '', text: '' });
});

test('저장소가 고장 나도 예외 없이 빈 값으로 동작한다', async () => {
  const { store } = memoryStore({}, true);
  assert.deepEqual(await loadPasteDraft(store), { url: '', text: '' });
  await savePasteDraft(store, { url: 'https://a.b', text: '' });
  await clearPasteDraft(store);
});
