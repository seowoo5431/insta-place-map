import test from 'node:test';
import assert from 'node:assert/strict';

import { createDraftKey, SaveGuard } from './saveGuard';

test('createDraftKey: 공백·대소문자·추적 파라미터를 정리한 키', () => {
  const a = createDraftKey({ url: 'https://www.instagram.com/reel/ABC/?igsh=1', name: ' 어니언  성수 ' });
  const b = createDraftKey({ url: 'https://m.instagram.com/reels/ABC', name: '어니언 성수' });
  assert.equal(a, b);
  assert.notEqual(a, createDraftKey({ url: 'https://www.instagram.com/reel/ABC/', name: '다른 가게' }));
});

test('SaveGuard: 진행 중/이미 저장됨을 구분한다', () => {
  const guard = new SaveGuard();
  const key = 'k';

  assert.equal(guard.tryStart(key), 'started');
  assert.equal(guard.isSaving(key), true);
  assert.equal(guard.tryStart(key), 'in_flight');

  guard.succeed(key);
  assert.equal(guard.isSaving(key), false);
  assert.equal(guard.isSaved(key), true);
  assert.equal(guard.tryStart(key), 'duplicate');
});

test('SaveGuard: 실패하면 다시 시도할 수 있다', () => {
  const guard = new SaveGuard();
  assert.equal(guard.tryStart('k'), 'started');
  guard.fail('k');
  assert.equal(guard.tryStart('k'), 'started');
  guard.clear();
  assert.equal(guard.isSaving('k'), false);
  assert.equal(guard.isSaved('k'), false);
});

test('SaveGuard: 저장을 되돌리면 같은 초안을 다시 저장할 수 있다', () => {
  const guard = new SaveGuard();
  guard.tryStart('k');
  guard.succeed('k');
  assert.equal(guard.tryStart('k'), 'duplicate');
  guard.forget('k');
  assert.equal(guard.isSaved('k'), false);
  assert.equal(guard.tryStart('k'), 'started');
});
