import test from 'node:test';
import assert from 'node:assert/strict';

import {
  batchFolderMessage,
  canRetryFolder,
  folderRetryLabel,
  saveBatchToFolder,
  type BatchCreateResult,
  type BatchSaveApi,
} from './saveBatchFolder';

function fakeApi(options: { created?: string[]; skipped?: string[]; failBatchOnce?: boolean; failFolderOnce?: boolean } = {}) {
  const calls = { batch: 0, folder: 0, folderIds: [] as string[] };
  let batchFails = Boolean(options.failBatchOnce);
  let folderFails = Boolean(options.failFolderOnce);
  const api: BatchSaveApi = {
    createPlacesBatch: async () => {
      calls.batch += 1;
      if (batchFails) {
        batchFails = false;
        throw new Error('save failed');
      }
      const created = (options.created ?? ['p1', 'p2']).map((id) => ({ id }));
      const skipped = (options.skipped ?? []).map((place_id) => ({ place_id }));
      const result: BatchCreateResult = {
        created,
        skipped,
        count: created.length,
        skipped_count: skipped.length,
      };
      return result;
    },
    addFolderPlaces: async (_id, places) => {
      calls.folder += 1;
      if (folderFails) {
        folderFails = false;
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
  const { api, calls } = fakeApi({ failFolderOnce: true });

  const first = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(first.status, 'folder-failed');
  assert.deepEqual(first.state.placeIds, ['p1', 'p2']);
  assert.equal(batchFolderMessage(first.state), '장소 2곳은 저장됐어요. ‘데이트’ 폴더 담기만 다시 시도해 주세요.');
  assert.equal(folderRetryLabel(first.state), '데이트에 담기 다시 시도');

  const second = await saveBatchToFolder(api, PAYLOADS, {
    folderId: 'f1', folderTitle: '데이트', previous: first.state,
  });
  assert.equal(second.status, 'saved');
  assert.deepEqual(second.state.placeIds, ['p1', 'p2']);
  // 핀을 다시 만들지 않고 폴더 담기만 다시 했다.
  assert.equal(calls.batch, 1);
  assert.equal(calls.folder, 2);
  assert.deepEqual(calls.folderIds, ['p1', 'p2']);
});

test('이미 있던 장소(skipped)도 폴더에 함께 담는다', async () => {
  const { api, calls } = fakeApi({ created: ['p1'], skipped: ['p0'] });
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '카페' });
  assert.equal(result.status, 'saved');
  assert.deepEqual(result.state.placeIds, ['p1', 'p0']);
  assert.deepEqual(calls.folderIds, ['p1', 'p0']);
});

test('핀 저장이 실패하면 저장된 핀이 없는 실패로 돌려준다', async () => {
  const { api, calls } = fakeApi({ failBatchOnce: true });
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '카페' });
  assert.equal(result.status, 'save-failed');
  assert.equal(calls.folder, 0);
});

test('폴더를 고르지 않았으면 핀만 저장하고 끝난다', async () => {
  const { api, calls } = fakeApi();
  const result = await saveBatchToFolder(api, PAYLOADS, { folderId: null, folderTitle: null });
  assert.equal(result.status, 'saved');
  assert.equal(calls.folder, 0);
  assert.equal(canRetryFolder(result.state, null), false);
});

test('다른 폴더를 고르면 핀을 다시 만들지 않고 새 폴더에 담는다', async () => {
  const { api, calls } = fakeApi({ failFolderOnce: true });
  const first = await saveBatchToFolder(api, PAYLOADS, { folderId: 'f1', folderTitle: '데이트' });
  assert.equal(first.status, 'folder-failed');

  const second = await saveBatchToFolder(api, PAYLOADS, {
    folderId: 'f2', folderTitle: '주말', previous: first.state,
  });
  // 이전 실패가 다른 폴더면 다시 저장하되, skipExisting 이 기존 핀을 돌려준다.
  assert.equal(second.status, 'saved');
  assert.equal(calls.folderIds.length, 2);
});
