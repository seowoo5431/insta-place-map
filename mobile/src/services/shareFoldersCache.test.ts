import test from 'node:test';
import assert from 'node:assert/strict';

import { buildShareFoldersCacheJson, type ShareFoldersCachePayload } from './shareFoldersCacheCore';

test('공유 시트 폴더 캐시는 계정 id 와 폴더 요약만 담고 최근 수정 순으로 정렬한다', () => {
  const json = buildShareFoldersCacheJson('us_1', [
    { id: 'fd_old', title: '동네 맛집', emoji: null, color: 'rose', place_count: 1, updated_at: '2026-12-18T10:00:00' },
    { id: 'fd_new', title: '내꺼', emoji: '🍞', color: 'peanut', place_count: 28.9, updated_at: '2026-12-20T10:00:00' },
  ], 1_800_000_000_000);
  const parsed = JSON.parse(json) as ShareFoldersCachePayload;
  assert.equal(parsed.account_id, 'us_1');
  assert.equal(parsed.updated_at, 1_800_000_000_000);
  assert.deepEqual(parsed.items.map((item) => item.id), ['fd_new', 'fd_old']);
  assert.deepEqual(parsed.items[0], {
    id: 'fd_new', title: '내꺼', emoji: '🍞', color: 'peanut', place_count: 28, updated_at: '2026-12-20T10:00:00',
  });
  assert.deepEqual(parsed.items[1], {
    id: 'fd_old', title: '동네 맛집', emoji: null, color: 'rose', place_count: 1, updated_at: '2026-12-18T10:00:00',
  });
});

test('빈 폴더·이름 없는 폴더·중복 id 는 빼고 장소 수가 없으면 0 으로 둔다', () => {
  const parsed = JSON.parse(buildShareFoldersCacheJson('us_1', [
    { id: 'fd_1', title: '  내 장소  ', place_count: 1 },
    { id: 'fd_1', title: '같은 id 는 한 번만', place_count: 9 },
    { id: '  ', title: 'id 없음' },
    { id: 'fd_2', title: '   ' },
    { id: 'fd_3', title: '숫자 없음' },
  ])) as ShareFoldersCachePayload;
  assert.deepEqual(parsed.items.map((item) => item.id), ['fd_1', 'fd_3']);
  assert.equal(parsed.items[0]?.title, '내 장소');
  assert.equal(parsed.items[0]?.place_count, 1);
  assert.equal(parsed.items[1]?.place_count, 0);
  assert.equal(parsed.items[1]?.emoji, null);
  assert.equal(parsed.items[1]?.color, null);
  assert.equal(parsed.items[1]?.updated_at, null);
});

test('계정이 없어도(로그아웃 상태) 캐시 JSON 은 만들되 account_id 가 null 이라 확장이 그리지 않는다', () => {
  const parsed = JSON.parse(buildShareFoldersCacheJson(null, [])) as ShareFoldersCachePayload;
  assert.equal(parsed.account_id, null);
  assert.deepEqual(parsed.items, []);
});
