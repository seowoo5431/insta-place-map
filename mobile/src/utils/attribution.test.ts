import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ATTRIBUTION_REF_KEY,
  ATTRIBUTION_SENT_KEY,
  FIRST_OPEN_REF,
  parseAttributionRef,
  platformForAttribution,
  readStoredAttributionRef,
  rememberAttributionRef,
  reportFirstOpen,
} from '../services/attribution';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async getItem(key: string) {
      return values.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

test('parseAttributionRef: 공유물 ref만 꺼낸다', () => {
  assert.equal(parseAttributionRef('pinmap://m/abcd2345?ref=m-abcd2345'), 'm-abcd2345');
  assert.equal(parseAttributionRef('https://pinmap-api.onrender.com/p/xyz?ref=p-xyz'), 'p-xyz');
  assert.equal(parseAttributionRef('pinmap://f/code8?ref=f-code8'), 'f-code8');
  assert.equal(parseAttributionRef('pinmap://party/k7m2q9?ref=party-k7m2q9'), 'party-k7m2q9');
  assert.equal(parseAttributionRef('pinmap://m/abcd2345?from=kakao&ref=m-abcd2345'), 'm-abcd2345');
});

test('parseAttributionRef: 추천코드·빈 값·잘못된 값은 무시한다', () => {
  assert.equal(parseAttributionRef('pinmap://join?ref=PN-AB3K'), null);
  assert.equal(parseAttributionRef('pinmap://m/abcd2345'), null);
  assert.equal(parseAttributionRef('pinmap://m/abcd2345?ref='), null);
  assert.equal(parseAttributionRef('pinmap://m/abcd2345?ref=../../etc'), null);
  assert.equal(parseAttributionRef(null), null);
});

test('rememberAttributionRef: 링크의 ref를 저장한다', async () => {
  const storage = memoryStorage();
  assert.equal(await rememberAttributionRef('pinmap://m/abcd2345?ref=m-abcd2345', storage), 'm-abcd2345');
  assert.equal(storage.values.get(ATTRIBUTION_REF_KEY), 'm-abcd2345');
  assert.equal(await readStoredAttributionRef(storage), 'm-abcd2345');
  // ref가 없는 링크는 저장된 값을 덮지 않는다.
  assert.equal(await rememberAttributionRef('pinmap://add', storage), null);
  assert.equal(await readStoredAttributionRef(storage), 'm-abcd2345');
});

test('reportFirstOpen: 저장된 ref로 한 번만 보낸다', async () => {
  const storage = memoryStorage({ [ATTRIBUTION_REF_KEY]: 'p-xyz' });
  const calls: Array<{ ref: string; platform: string }> = [];
  const api = {
    async reportFirstOpen(input: { ref: string; platform: 'ios' | 'android' | 'web' }) {
      calls.push(input);
      return { recorded: true, kind: 'app_open' as const, ref: input.ref, count: 1 };
    },
  };
  assert.equal(await reportFirstOpen(api, { storage, platform: 'ios' }), 'sent');
  assert.deepEqual(calls, [{ ref: 'p-xyz', platform: 'ios' }]);
  assert.equal(storage.values.get(ATTRIBUTION_SENT_KEY), '1');
  // 두 번째 실행은 보내지 않는다.
  assert.equal(await reportFirstOpen(api, { storage, platform: 'ios' }), 'skipped');
  assert.equal(calls.length, 1);
});

test('reportFirstOpen: 공유 링크가 없으면 기본 ref를 쓴다', async () => {
  const storage = memoryStorage();
  const calls: string[] = [];
  await reportFirstOpen(
    { async reportFirstOpen(input) { calls.push(input.ref); return { recorded: true, kind: 'app_open', ref: input.ref, count: 1 }; } },
    { storage, platform: 'android' },
  );
  assert.deepEqual(calls, [FIRST_OPEN_REF]);
});

test('reportFirstOpen: 실패하면 표시를 남기지 않아 다음 실행에 다시 시도한다', async () => {
  const storage = memoryStorage();
  const api = {
    async reportFirstOpen() {
      throw new Error('offline');
    },
  };
  assert.equal(await reportFirstOpen(api, { storage }), 'failed');
  assert.equal(storage.values.get(ATTRIBUTION_SENT_KEY), undefined);
});

test('platformForAttribution: OS 이름을 서버 값으로 바꾼다', () => {
  assert.equal(platformForAttribution('ios'), 'ios');
  assert.equal(platformForAttribution('android'), 'android');
  assert.equal(platformForAttribution('web'), 'web');
  assert.equal(platformForAttribution(null), 'web');
});
