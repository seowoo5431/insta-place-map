import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultFolderKey,
  isFirstShare,
  markFirstShare,
  markShareAlertAsked,
  preselectedFolderId,
  readAcceptedBanner,
  readDefaultFolderId,
  rememberDefaultFolderId,
  shouldAskShareAlerts,
  wasShareAlertAsked,
  writeAcceptedBanner,
  type TinyStorage,
} from './shareDefaults';

/** AsyncStorage 대신 쓰는 메모리 저장소. */
function memory(initial: Record<string, string> = {}): TinyStorage & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    async getItem(key: string) {
      return data[key] ?? null;
    },
    async setItem(key, value) {
      data[key] = value;
    },
  };
}

test('S1: 마지막으로 담은 폴더를 계정별로 기억한다', async () => {
  const storage = memory();
  assert.equal(await readDefaultFolderId(storage, 'user-a'), null);
  await rememberDefaultFolderId(storage, 'user-a', 'folder-1');
  assert.equal(await readDefaultFolderId(storage, 'user-a'), 'folder-1');
  // 다른 계정에는 새지 않는다.
  assert.equal(await readDefaultFolderId(storage, 'user-b'), null);
  assert.equal(defaultFolderKey('user-a') === defaultFolderKey('user-b'), false);
});

test('S1: "폴더 없이"를 고르면 기억을 지운다', async () => {
  const storage = memory();
  await rememberDefaultFolderId(storage, 'user-a', 'folder-1');
  await rememberDefaultFolderId(storage, 'user-a', null);
  assert.equal(await readDefaultFolderId(storage, 'user-a'), null);
});

test('S1: 서버가 준 폴더 → 기억한 폴더 → 없음 순서로 미리 고른다', () => {
  const folders = [{ id: 'a' }, { id: 'b' }];
  assert.equal(preselectedFolderId('b', 'a', folders), 'b');
  // 서버 폴더가 지워졌으면 기억한 폴더로 돌아간다.
  assert.equal(preselectedFolderId('gone', 'a', folders), 'a');
  // 둘 다 목록에 없으면 아무것도 고르지 않는다.
  assert.equal(preselectedFolderId('gone', 'gone2', folders), null);
  assert.equal(preselectedFolderId(null, null, folders), null);
});

test('S2: 알림 권한 카드는 첫 공유 뒤에만, 아직 안 물었을 때만 보여 준다', () => {
  assert.equal(shouldAskShareAlerts({ permission: 'undetermined', asked: false, hasShared: true }), true);
  // 두 번째 공유부터는 묻지 않는다.
  assert.equal(shouldAskShareAlerts({ permission: 'undetermined', asked: true, hasShared: true }), false);
  // 공유 전에는 띄우지 않는다(맥락 없이 권한 창을 먼저 띄우지 않는다).
  assert.equal(shouldAskShareAlerts({ permission: 'undetermined', asked: false, hasShared: false }), false);
  assert.equal(shouldAskShareAlerts({ permission: 'granted', asked: false, hasShared: true }), false);
  assert.equal(shouldAskShareAlerts({ permission: 'denied', asked: false, hasShared: true }), false);
  assert.equal(shouldAskShareAlerts({ permission: 'unavailable', asked: false, hasShared: true }), false);
});

test('S2: 첫 공유·물었음 표시는 계정별로 한 번만 남는다', async () => {
  const storage = memory();
  assert.equal(await isFirstShare(storage, 'user-a'), true);
  await markFirstShare(storage, 'user-a', 1234);
  assert.equal(await isFirstShare(storage, 'user-a'), false);
  assert.equal(await isFirstShare(storage, 'user-b'), true);

  assert.equal(await wasShareAlertAsked(storage, 'user-a'), false);
  await markShareAlertAsked(storage, 'user-a');
  assert.equal(await wasShareAlertAsked(storage, 'user-a'), true);
});

test('S2(#186): 접수 배너는 기본 켜짐이고, 설정에서 끈 값(0)만 꺼짐으로 읽는다', async () => {
  const storage = memory();
  // 값이 없으면 기본 켜짐.
  assert.equal(await readAcceptedBanner(storage, 'user-a'), true);
  // 사용자가 설정에서 끄면 꺼짐.
  await writeAcceptedBanner(storage, 'user-a', false);
  assert.equal(await readAcceptedBanner(storage, 'user-a'), false);
  // 다시 켜면 켜짐.
  await writeAcceptedBanner(storage, 'user-a', true);
  assert.equal(await readAcceptedBanner(storage, 'user-a'), true);
  // 다른 계정은 이 계정의 끈 설정을 따르지 않는다(계정별 기본 켜짐).
  await writeAcceptedBanner(storage, 'user-a', false);
  assert.equal(await readAcceptedBanner(storage, 'user-b'), true);
});

test('저장소가 실패해도 공유 흐름을 막지 않는다', async () => {
  const broken: TinyStorage = {
    async getItem() {
      throw new Error('storage down');
    },
    async setItem() {
      throw new Error('storage down');
    },
  };
  assert.equal(await readDefaultFolderId(broken, 'user-a'), null);
  assert.equal(await readAcceptedBanner(broken, 'user-a'), true);
  assert.equal(await shouldAskShareAlerts({ permission: 'undetermined', asked: false, hasShared: true }), true);
  await rememberDefaultFolderId(broken, 'user-a', 'folder-1');
});
