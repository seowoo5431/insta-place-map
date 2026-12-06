import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addBlockedAuthor,
  blockAuthor,
  BLOCKED_AUTHORS_KEY,
  BLOCKED_AUTHORS_MAX,
  loadBlockedAuthors,
  parseBlockedAuthors,
  unblockAuthor,
  visibleComments,
  type KeyValueStore,
} from './blockedAuthors';

function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { dump(): Record<string, string> } {
  const data = { ...initial };
  return {
    async getItem(key) {
      return data[key] ?? null;
    },
    async setItem(key, value) {
      data[key] = value;
    },
    dump() {
      return data;
    },
  };
}

test('저장된 목록: 깨진 JSON·중복·빈 값은 버린다', () => {
  assert.deepEqual(parseBlockedAuthors(null), []);
  assert.deepEqual(parseBlockedAuthors('not json'), []);
  assert.deepEqual(parseBlockedAuthors('{"a":1}'), []);
  assert.deepEqual(parseBlockedAuthors('["u_a","u_a","","u_b",3]'), ['u_a', 'u_b']);
});

test('차단은 맨 앞에 쌓이고 같은 키는 한 번만 남는다', () => {
  assert.deepEqual(addBlockedAuthor(['u_a', 'u_b'], 'u_b'), ['u_b', 'u_a']);
  assert.deepEqual(addBlockedAuthor(['u_a'], '  '), ['u_a']);
  const many = Array.from({ length: BLOCKED_AUTHORS_MAX + 5 }, (_, index) => `u_${index}`);
  assert.equal(addBlockedAuthor(many, 'u_new').length, BLOCKED_AUTHORS_MAX);
  assert.equal(addBlockedAuthor(many, 'u_new')[0], 'u_new');
});

test('저장소에 남기고 다시 불러온다', async () => {
  const store = memoryStore();
  const next = await blockAuthor('u_target', store);
  assert.deepEqual(next, ['u_target']);
  assert.ok(store.dump()[BLOCKED_AUTHORS_KEY]);
  assert.deepEqual(await loadBlockedAuthors(store), ['u_target']);
  assert.deepEqual(await unblockAuthor('u_target', store), []);
  assert.deepEqual(await loadBlockedAuthors(store), []);
});

test('차단한 작성자의 코멘트만 숨기고 내 글은 남긴다', () => {
  const comments = [
    { id: '1', author_key: 'u_a' },
    { id: '2', author_key: 'u_b', mine: true },
    { id: '3', author_key: 'u_c' },
    { id: '4' },
  ];
  const visible = visibleComments(comments, new Set(['u_a', 'u_b']));
  assert.deepEqual(visible.map((item) => item.id), ['2', '3', '4']);
  assert.equal(visibleComments(comments, new Set()).length, 4);
});
