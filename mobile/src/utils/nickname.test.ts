import assert from 'node:assert/strict';
import test from 'node:test';

import { createApiClient, type RequestInitLike } from '../api/client';
import { validateNickname } from './nickname';

test('nickname trims spaces and accepts Korean and composed emoji', () => {
  assert.equal(validateNickname('   별빛 산책 👩‍🍳  '), '별빛 산책 👩‍🍳');
  assert.equal(validateNickname('🥜'.repeat(24)), '🥜'.repeat(24));
});

test('nickname rejects empty, too long, multiline, and invisible values', () => {
  for (const invalid of [' ', '🥜'.repeat(25), '첫\n둘', '\u200b', '양\u202E방향']) {
    assert.equal(validateNickname(invalid), null);
  }
});

test('nickname API sends only the chosen nickname to the authenticated self route', async () => {
  const requests: Array<{ url: string; request: RequestInitLike }> = [];
  const api = createApiClient({
    baseUrl: 'https://api.test',
    tokenProvider: () => 'fixture-only',
    fetchImpl: async (url, request) => {
      requests.push({ url, request });
      return new Response(JSON.stringify({ nickname: '별빛' }), { status: 200 });
    },
  });
  assert.deepEqual(await api.updateNickname('별빛'), { nickname: '별빛' });
  assert.equal(requests[0]?.url, 'https://api.test/api/auth/me/nickname');
  assert.equal(requests[0]?.request.method, 'PATCH');
  assert.equal(requests[0]?.request.body, JSON.stringify({ nickname: '별빛' }));
  assert.equal(new Headers(requests[0]?.request.headers).get('authorization'), 'Bearer fixture-only');
});
