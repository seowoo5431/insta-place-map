import { receiptCleanupKey, rememberLinkedReceipts, linkedReceipts, forgetLinkedReceipt } from './linkedReceipts';
import test from 'node:test';
import assert from 'node:assert/strict';

import { canRetryReceipt, isShareUploadInFlight, itemsWithFolder, itemsWithoutFolder, partitionUploadingShares, promoteGuestShares, resolvePendingFolder, splitPendingShares, type PendingShareLike } from './pendingShareQueue';

test('재전송 직전에 완료·재공유·소유자 변경·전송 재개를 구분한다', () => {
  const old = item({ account_id: 'A', upload_state: 'failed' });
  assert.equal(canRetryReceipt(old, []), false);
  assert.equal(canRetryReceipt(old, [{ ...old, idempotency_key: 'new' }]), false);
  assert.equal(canRetryReceipt(old, [{ ...old, account_id: 'B' }]), false);
  assert.equal(canRetryReceipt(old, [{ ...old, upload_state: 'uploading' }]), false);
  assert.equal(canRetryReceipt(old, [{ ...old, url: 'https://example.invalid/' }]), false);
  assert.equal(canRetryReceipt(old, [old]), true);
  assert.equal(canRetryReceipt(item({}), [item({ account_id: null })]), true);
});

function item(overrides: Partial<PendingShareLike>): PendingShareLike {
  return {
    url: 'https://www.instagram.com/p/abc/',
    text: '',
    idempotency_key: 'k1',
    ...overrides,
  };
}

test('계정을 바꿔 로그인해도 A의 대기 링크를 B로 보내지 않는다', () => {
  const queued = [
    item({ idempotency_key: 'a1', account_id: 'g_a' }),
    item({ idempotency_key: 'b1', account_id: 'g_b' }),
    item({ idempotency_key: 'old1' }),
  ];
  const groups = splitPendingShares(queued, 'g_b');
  assert.deepEqual(groups.mine.map((row) => row.idempotency_key), ['b1']);
  assert.deepEqual(groups.others.map((row) => row.idempotency_key), ['a1'], '다른 계정 항목은 mine/legacy 어디에도 없다');
  assert.deepEqual(groups.legacy.map((row) => row.idempotency_key), ['old1']);
});

test('로그인 전(계정 없음) 항목은 자동 전송 대상이 아니다', () => {
  const groups = splitPendingShares([item({ idempotency_key: 'old1' })], 'g_a');
  assert.equal(groups.mine.length, 0);
  assert.equal(groups.legacy.length, 1);
});

test('같은 계정이면 폴더(collection_id)를 그대로 살린다', () => {
  const row = item({ account_id: 'g_a', collection_id: 'cl_1' });
  assert.deepEqual(resolvePendingFolder(row, new Set(['cl_1', 'cl_2'])), { folderId: 'cl_1', missing: false });
});

test('사라진 폴더는 링크를 버리지 않고 "폴더 없이" 담되 사용자에게 알린다', () => {
  const row = item({ account_id: 'g_a', collection_id: 'cl_gone' });
  assert.deepEqual(resolvePendingFolder(row, new Set(['cl_1'])), { folderId: null, missing: true });
  // 폴더를 고르지 않은 공유는 그대로 통과한다.
  assert.deepEqual(resolvePendingFolder(item({}), new Set()), { folderId: null, missing: false });
});

test('폴더 목록을 못 읽었을 때(null)는 "없어졌다"고 단정하지 않고 고른 폴더를 유지한다', () => {
  const row = item({ account_id: 'g_a', collection_id: 'cl_1' });
  // 오프라인·서버 오류로 목록 조회가 실패하면 사용자가 고른 폴더를 그대로 보낸다(묻지 않는다).
  assert.deepEqual(resolvePendingFolder(row, null), { folderId: 'cl_1', missing: false });
  assert.deepEqual(resolvePendingFolder(item({}), null), { folderId: null, missing: false });
});

test('폴더를 고르지 않은 링크는 폴더 목록을 기다리지 않고 바로 보낼 수 있다', () => {
  const queued = [
    item({ idempotency_key: 'no-folder' }),
    item({ idempotency_key: 'with-folder', collection_id: 'cl_1' }),
    item({ idempotency_key: 'blank-folder', collection_id: '   ' }),
  ];
  assert.deepEqual(itemsWithoutFolder(queued).map((row) => row.idempotency_key), ['no-folder', 'blank-folder']);
  assert.deepEqual(itemsWithFolder(queued).map((row) => row.idempotency_key), ['with-folder']);
});

test('같은 계정이면 큐 순서를 지켜 보낸다', () => {
  const queued = [
    item({ idempotency_key: '1', account_id: 'g_a' }),
    item({ idempotency_key: '2', account_id: 'g_a' }),
  ];
  assert.deepEqual(splitPendingShares(queued, 'g_a').mine.map((row) => row.idempotency_key), ['1', '2']);
});

test('이어가기: 게스트 계정으로 쌓인 대기 링크를 새 계정으로 옮겨 보낼 수 있다(6차 G)', () => {
  const queued = [
    item({ idempotency_key: 'g1', account_id: 'g_guest' }),
    item({ idempotency_key: 'g2', account_id: 'g_guest', collection_id: 'cl_1' }),
    // 다른 계정·로그인 전 항목은 건드리지 않는다.
    item({ idempotency_key: 'b1', account_id: 'g_other' }),
    item({ idempotency_key: 'old1' }),
  ];
  const promoted = promoteGuestShares(queued, 'g_guest', 'us_new');
  assert.deepEqual(promoted.map((row) => row.idempotency_key), ['g1', 'g2']);
  assert.deepEqual(promoted.map((row) => row.account_id), ['us_new', 'us_new']);
  assert.equal(promoted[1]?.collection_id, 'cl_1', '폴더 선택은 그대로 남는다');
  // 큐 원본은 그대로다(읽기 전용).
  assert.equal(queued[0]?.account_id, 'g_guest');
});

test('이어가기: 게스트 id 를 모르거나 같은 계정이면 옮길 것이 없다', () => {
  const queued = [item({ idempotency_key: 'g1', account_id: 'g_guest' })];
  assert.equal(promoteGuestShares(queued, null, 'us_new').length, 0);
  assert.equal(promoteGuestShares(queued, 'g_guest', null).length, 0);
  assert.equal(promoteGuestShares(queued, 'us_new', 'us_new').length, 0);
});

test('백그라운드 전송 중(uploading)인 접수는 앱이 곧바로 재전송하지 않는다(2026-12-19)', () => {
  const nowMs = 1_800_000_000_000;
  const uploading = item({ idempotency_key: 'r1', account_id: 'g_a', upload_state: 'uploading', updated_at: nowMs / 1000 - 5 });
  const failed = item({ idempotency_key: 'r2', account_id: 'g_a', upload_state: 'failed', updated_at: nowMs / 1000 - 5 });
  const queued = item({ idempotency_key: 'r3', account_id: 'g_a', upload_state: 'queued', updated_at: nowMs / 1000 - 5 });
  const legacy = item({ idempotency_key: 'r4', account_id: 'g_a' });
  assert.equal(isShareUploadInFlight(uploading, nowMs), true);
  assert.equal(isShareUploadInFlight(failed, nowMs), false);
  assert.equal(isShareUploadInFlight(queued, nowMs), false);
  assert.equal(isShareUploadInFlight(legacy, nowMs), false);
  const { ready, inFlight } = partitionUploadingShares([uploading, failed, queued, legacy], nowMs);
  assert.deepEqual(ready.map((row) => row.idempotency_key), ['r2', 'r3', 'r4']);
  assert.deepEqual(inFlight.map((row) => row.idempotency_key), ['r1']);
});

test('전송 중에는 시간만으로 재전송하지 않고 네이티브 상태 변경을 기다린다', () => {
  const nowMs = 1_800_000_000_000;
  const fresh = item({ idempotency_key: 'fresh', upload_state: 'uploading', updated_at: nowMs / 1000 - 30 });
  const stale = item({ idempotency_key: 'stale', upload_state: 'uploading', updated_at: nowMs / 1000 - 121 });
  assert.equal(isShareUploadInFlight(fresh, nowMs), true);
  assert.equal(isShareUploadInFlight(stale, nowMs), true);
  assert.equal(partitionUploadingShares([stale], nowMs).ready.length, 0);
  assert.equal(partitionUploadingShares([{...stale, upload_state:'failed'}], nowMs).ready.length, 1);
  assert.equal(isShareUploadInFlight(item({ idempotency_key: 'no-time', upload_state: 'uploading' }), nowMs), true);
});

function fixture() {
  const rows = new Map<string,string>();
  const store = {
    async getItem(key: string) { return rows.get(key) ?? null; },
    async setItem(key: string,value: string) { rows.set(key,value); },
    async removeItem(key: string) { rows.delete(key); },
  };
  const guest = {account_id:'G', idempotency_key:'r1', url:'https://example.invalid', text:'caption',upload_state:'uploading',updated_at:100};
  const items = [guest, {...guest,account_id:'X'}, {...guest,account_id:null}];
  return {store,rows,guest,items};
}
test('guest retry uses original receipt owner after restart and respects the upload window',async()=>{
  const {store,rows,guest,items}=fixture();
  await rememberLinkedReceipts(store,'s',items,'G','A');
  assert.equal(rows.size,1);
  assert.doesNotMatch(JSON.stringify([...rows]), /example|caption/);
  const {others}=splitPendingShares(structuredClone(items),'A');
  const [retry]=await linkedReceipts(store,'s',others,'A');
  assert.deepEqual(retry,guest);
  assert.equal(partitionUploadingShares([retry],101000).ready.length,0);
  retry.upload_state='failed';
  const [ready] = partitionUploadingShares([retry],101000).ready;
  assert.ok(ready, 'a failed upload must be ready for retry');
  assert.equal(ready.account_id,'G');
  assert.equal((await linkedReceipts(store,'s',others,'A')).length,1);
  await forgetLinkedReceipt(store,'s',retry);
  assert.deepEqual(await linkedReceipts(store,'s',others,'A'),[]);
});
test('different server, owner, receipt or signed-in member cannot inherit the mapping',async()=>{
  const {store,guest,items}=fixture();
  await rememberLinkedReceipts(store,'s',items,'G','A');
  assert.deepEqual(await linkedReceipts(store,'other',items,'A'),[]);
  assert.deepEqual(await linkedReceipts(store,'s',items,'B'),[]);
  assert.deepEqual(await linkedReceipts(store,'s',[...items.slice(1),{...guest,idempotency_key:'r2'}],'A'),[]);
  store.getItem=async()=>{throw Error('read failed')};
  assert.deepEqual(await linkedReceipts(store,'s',items,'A'),[]);
});

test('정리 재시도 표시는 서버·원 계정·연결 회원·접수번호별로 분리한다', () => {
  const a = item({ account_id: 'guest' });
  const key = receiptCleanupKey('server', a, 'member');
  assert.notEqual(key, receiptCleanupKey('other', a, 'member'));
  assert.notEqual(key, receiptCleanupKey('server', { ...a, account_id: null }, 'member'));
  assert.notEqual(key, receiptCleanupKey('server', a, 'other'));
  assert.notEqual(key, receiptCleanupKey('server', { ...a, idempotency_key: 'k2' }, 'member'));
  assert.equal(key.includes(a.url), false);
});

test('새 폴더 이름만 있는 공유도 폴더 목록을 기다리지 않고 보낼 수 있다(2026-12-21)', () => {
  const queued = [item({ idempotency_key: 'new-folder', new_folder_name: '데이트' })];
  assert.deepEqual(itemsWithoutFolder(queued).map((row) => row.idempotency_key), ['new-folder']);
  assert.equal(itemsWithFolder(queued).length, 0);
});
