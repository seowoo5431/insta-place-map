import test from 'node:test';
import assert from 'node:assert/strict';

import { clipboardErrorMessage, readClipboard, writeClipboard, type ClipboardReader } from './clipboard';

test('readClipboard: 사용자가 버튼을 눌렀을 때만 읽고 공백을 다듬는다', async () => {
  let reads = 0;
  const loader = (): ClipboardReader => ({
    async getStringAsync() {
      reads += 1;
      return '  https://www.instagram.com/reel/ABC/ \n';
    },
  });
  assert.equal(reads, 0); // 로더를 부르기 전에는 아무 것도 읽지 않는다
  const result = await readClipboard(loader);
  assert.deepEqual(result, { status: 'read', text: 'https://www.instagram.com/reel/ABC/' });
  assert.equal(reads, 1);
});

test('readClipboard: 빈 클립보드는 empty', async () => {
  const result = await readClipboard(() => ({ getStringAsync: async () => '   ' }));
  assert.equal(result.status, 'empty');
});

test('readClipboard: 네이티브 모듈이 없으면 unavailable', async () => {
  assert.equal((await readClipboard(() => null)).status, 'unavailable');
  assert.equal(
    (
      await readClipboard(() => {
        throw new Error('native module missing');
      })
    ).status,
    'unavailable',
  );
});

test('readClipboard: 읽다가 실패해도 앱이 멈추지 않는다', async () => {
  const result = await readClipboard(() => ({
    getStringAsync: async () => {
      throw new Error('denied');
    },
  }));
  assert.equal(result.status, 'unavailable');
});

test('clipboardErrorMessage: 실패 이유를 글로 안내한다', () => {
  assert.match(clipboardErrorMessage('empty'), /비어 있어요/);
  assert.match(clipboardErrorMessage('unavailable'), /직접 붙여넣어/);
});

test('writeClipboard: 사용자가 누른 코드만 쓰고, 실패는 false', async () => {
  let written: string | null = null;
  const ok = await writeClipboard(() => ({ setStringAsync: async (text) => ((written = text), true) }), ' PN-AB3K ');
  assert.equal(ok, true);
  assert.equal(written, 'PN-AB3K');

  assert.equal(await writeClipboard(() => null, 'PN-AB3K'), false);
  assert.equal(await writeClipboard(() => ({ setStringAsync: async () => false }), 'PN-AB3K'), false);
  assert.equal(
    await writeClipboard(() => ({ setStringAsync: async () => { throw new Error('denied'); } }), 'PN-AB3K'),
    false,
  );
  assert.equal(await writeClipboard(() => ({ setStringAsync: async () => true }), '   '), false);
});
