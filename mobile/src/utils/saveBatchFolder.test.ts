import test from 'node:test';
import assert from 'node:assert/strict';

import {
  batchFailedMessage,
  batchFolderMessage,
  batchPartialMessage,
  folderRetryLabel,
  pickFailedItems,
  saveBatchToFolder,
  type BatchCreateResult,
  type BatchSaveApi,
} from './saveBatchFolder';

interface FakeOptions {
  /** 호출 회차별 결과(마지막 결과를 계속 쓴다). */
  responses?: Array<{ created?: string[]; skipped?: string[]; failed?: number[] }>;
  failFolderTimes?: number;
}

function fakeApi(options: FakeOptions = {}) {
  const calls = { batch: 0, folder: 0, folderIds: [] as string[], batchSizes: [] as number[] };
  const responses = options.responses ?? [{ created: ['p1', 'p2'] }];
  let folderFailures = options.failFolderTimes ?? 0;
  const api: BatchSaveApi = {
    createPlacesBatch: async (items) => {
      calls.batch += 1;
      calls.batchSizes.push(items.length);
      const current = responses[Math.min(calls.batch - 1, responses.length - 1)] ?? { created: [] };
      const created = (current.created ?? []).map((id) => ({ id }));
      const skipped = (current.skipped ?? []).map((place_id) => ({ place_id }));
      const failed = (current.failed ?? []).map((index) => ({ index, code: 'invalid_item' }));
      const result: BatchCreateResult = {
        created,
        skipped,
        failed,
        count: created.length,
        skipped_count: skipped.length,
        failed_count: failed.length,
      };
      return result;
    },
    addFolderPlaces: async (_id, places) => {
      calls.folder += 1;
      if (folderFailures > 0) {
        folderFailures -= 1;
        throw new Error('folder failed');
      }
      calls.folderIds = places.place_ids;
      return {};
    },
  };
  return { api, calls };
}

const PAYLOADS = [{ place: { name: '첫 카페' } }, { place: { name: '둘째 카페' } }];

test('폴더 요청만 한 번 실패해도 핀 2개는 유지되고 재시도하면 폴더에 2개가 담긴다', async () => {
  const { api, calls } = fakeApi({ failFolderTimes: 1 });

  const first = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(first.status, 'folder-failed');
  assert.deepEqual(first.state.savedIds, ['p1', 'p2']);
  assert.equal(first.state.failedCount, 0);
  assert.equal(batchFolderMessage(first.state), '장소 2곳은 저장됐어요. ‘데이트’ 폴더 담기만 다시 시도해 주세요.');
  assert.equal(folderRetryLabel(first.state), '데이트에 담기 다시 시도');

  const second = await saveBatchToFolder(api, PAYLOADS, {
    folderId: 'f1', folderTitle: '데이트', previous: first.state,
  });
  assert.equal(second.status, 'saved');
  assert.deepEqual(second.state.savedIds, ['p1', 'p2']);
  // 핀을 다시 만들지 않고 폴더 담기만 다시 했다.
  assert.equal(calls.batch, 1);
  assert.equal(calls.folder, 2);
  assert.deepEqual(calls.folderIds, ['p1', 'p2']);
});

test('2곳 중 1곳만 실패하면 저장된 곳과 실패한 곳을 구분하고 실패한 카드만 다시 보낸다', async () => {
  const { api, calls } = fakeApi({
    responses: [
      { created: ['p1'], failed: [1] },
      { created: ['p2'] },
    ],
  });

  const first = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(first.status, 'partial');
  assert.deepEqual(first.state.savedIds, ['p1']);
  assert.deepEqual(first.state.failedIndexes, [1]);
  assert.equal(first.state.failedCount, 1);
  assert.equal(folderRetryLabel(first.state), '실패한 1곳 다시 시도');
  assert.equal(
    batchPartialMessage(first.state),
    '장소 1곳은 저장됐어요. 1곳은 저장하지 못했어요. 실패한 곳만 다시 시도해 주세요.',
  );
  // 저장된 1곳은 이미 폴더에 담겼다.
  assert.deepEqual(calls.folderIds, ['p1']);

  // 화면은 실패한 카드만 남겨 다시 부른다.
  const retry = await saveBatchToFolder(api, [PAYLOADS[1]], {
    folderId: 'f1', folderTitle: '데이트', previous: first.state,
  });
  assert.equal(retry.status, 'saved');
  assert.deepEqual(retry.state.savedIds, ['p1', 'p2']);
  assert.equal(retry.state.failedCount, 0);
  // 이미 저장된 p1 은 다시 보내지 않았고, 폴더에는 두 곳이 한 번씩만 들어갔다.
  assert.deepEqual(calls.batchSizes, [2, 1]);
  assert.deepEqual(calls.folderIds, ['p1', 'p2']);
  assert.equal(new Set(calls.folderIds).size, 2);
});

test('2곳 모두 실패하면 성공 상태가 아니고 폴더도 건드리지 않는다', async () => {
  const { api, calls } = fakeApi({ responses: [{ failed: [0, 1] }] });

  const outcome = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(outcome.status, 'failed');
  assert.deepEqual(outcome.state.savedIds, []);
  assert.deepEqual(outcome.state.failedIndexes, [0, 1]);
  assert.equal(outcome.state.failedCount, 2);
  assert.equal(calls.folder, 0);
  assert.equal(batchFailedMessage(outcome.state), '장소 2곳을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
});

test('전부 실패한 뒤 다시 시도해 성공하면 핀이 한 곳씩만 생긴다', async () => {
  const { api, calls } = fakeApi({
    responses: [
      { failed: [0, 1] },
      { created: ['p1', 'p2'] },
    ],
  });

  const first = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(first.status, 'failed');

  const retry = await saveBatchToFolder(api, PAYLOADS, {
    folderId: 'f1', folderTitle: '데이트', previous: first.state,
  });
  assert.equal(retry.status, 'saved');
  assert.deepEqual(retry.state.savedIds, ['p1', 'p2']);
  assert.deepEqual(calls.batchSizes, [2, 2]);
  assert.deepEqual(calls.folderIds, ['p1', 'p2']);
});

test('이미 있던 장소(skipped)도 폴더에 함께 담고 중복 id 는 하나로 합친다', async () => {
  const { api, calls } = fakeApi({ responses: [{ created: ['p1'], skipped: ['p0', 'p1'] }] });
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '카페' });
  assert.equal(result.status, 'saved');
  assert.deepEqual(result.state.savedIds, ['p1', 'p0']);
  assert.deepEqual(calls.folderIds, ['p1', 'p0']);
});

test('핀 저장 요청 자체가 실패하면 저장된 핀 없이 실패로 돌려준다', async () => {
  const api: BatchSaveApi = {
    createPlacesBatch: async () => { throw new Error('network'); },
    addFolderPlaces: async () => { throw new Error('should not be called'); },
  };
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '카페' });
  assert.equal(result.status, 'save-failed');
  if (result.status === 'save-failed') assert.equal(result.state, null);
});

test('폴더를 고르지 않았으면 핀만 저장하고 끝난다', async () => {
  const { api, calls } = fakeApi();
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: null, folderTitle: null });
  assert.equal(result.status, 'saved');
  assert.equal(calls.folder, 0);
  assert.equal(result.state.folderSaved, true);
});

test('일부 실패에 폴더 담기까지 실패하면 안내에 폴더 재시도를 함께 알린다', async () => {
  const { api } = fakeApi({ responses: [{ created: ['p1'], failed: [1] }], failFolderTimes: 1 });
  const outcome = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(outcome.status, 'partial');
  assert.equal(outcome.state.folderSaved, false);
  assert.match(batchPartialMessage(outcome.state), /폴더 담기도 다시 시도해 주세요/);
});

test('pickFailedItems: 요청 인덱스를 원래 카드 위치로 되돌려 실패한 카드만 고른다', () => {
  const items = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
  // A·C 를 체크해 보냈고(요청 0·1), 요청 1번(C)이 실패했다.
  assert.deepEqual(pickFailedItems(items, [0, 2], [1]), [{ name: 'C' }]);
  assert.deepEqual(pickFailedItems(items, [0, 2], [0, 1]), [{ name: 'A' }, { name: 'C' }]);
  assert.deepEqual(pickFailedItems(items, [0, 2], []), []);
});
