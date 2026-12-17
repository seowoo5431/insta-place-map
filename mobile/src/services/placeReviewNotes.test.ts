import test from 'node:test';
import assert from 'node:assert/strict';

import type { ExtractResponse } from '../api/types';
import {
  REVIEW_NOTE_PREFIX,
  clearPlaceReviewNote,
  parseReviewNote,
  readPlaceReviewNote,
  reviewNoteFrom,
  reviewNoteKey,
  reviewNoteMessage,
  savePlaceReviewNote,
  type ReviewNoteStorage,
} from './placeReviewNotes';

function memoryStorage(): ReviewNoteStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
    removeItem: async (key) => {
      delete data[key];
    },
  };
}

const extract = (overrides: Record<string, unknown> = {}): ExtractResponse =>
  ({
    draft: { name: '성수온실', lat: null, lng: null, coord_accuracy: null },
    needs_review: ['region', 'address', 'coords'],
    warnings: ['해외 장소로 보여 좌표를 확정하지 않았어요. 지도에서 위치를 직접 골라 주세요.'],
    signals: { location_review_reason: 'overseas_signal' },
    ...overrides,
  }) as unknown as ExtractResponse;

test('reviewNoteKey: 장소 id별 키', () => {
  assert.equal(reviewNoteKey('p-1'), `${REVIEW_NOTE_PREFIX}p-1`);
  assert.equal(reviewNoteKey(' p-1 '), `${REVIEW_NOTE_PREFIX}p-1`);
});

test('reviewNoteFrom: 서버 경고 문장을 위치가 없는 이유로 쓴다', () => {
  const note = reviewNoteFrom(extract(), { hasCoords: false, now: new Date('2026-12-18T00:00:00Z') });
  assert.ok(note);
  assert.deepEqual(note?.fields, ['region', 'address', 'coords']);
  assert.match(note?.message ?? '', /해외 장소로 보여/);
  assert.equal(note?.reason, 'overseas_signal');
  assert.equal(note?.savedAt, '2026-12-18T00:00:00.000Z');
});

test('reviewNoteFrom: 좌표가 있으면 coords 를 빼고, 이유가 없으면 null', () => {
  const note = reviewNoteFrom(extract({ needs_review: [], warnings: [], signals: {} }), { hasCoords: true });
  assert.equal(note, null);
});

test('reviewNoteFrom: 위치 없이 저장했으면 coords 를 이유에 더한다', () => {
  const note = reviewNoteFrom(extract({ needs_review: ['menus'], warnings: [], signals: {} }), {
    hasCoords: false,
  });
  assert.deepEqual(note?.fields, ['menus', 'coords']);
  assert.match(note?.message ?? '', /지도에서 위치를 확정하지 못했어요/);
});

test('reviewNoteFrom: 경고 문장은 중복 없이 최대 4줄', () => {
  const note = reviewNoteFrom(
    extract({
      warnings: ['같은 문장', '같은 문장', '둘', '셋', '넷', '다섯'],
      signals: {},
    }),
    { hasCoords: false },
  );
  assert.deepEqual(note?.warnings, ['같은 문장', '둘', '셋', '넷']);
});

test('reviewNoteMessage: 이름·주소만 확인 필요일 때', () => {
  assert.match(reviewNoteMessage(['name']) ?? '', /가게명/);
  assert.match(reviewNoteMessage(['address']) ?? '', /주소를 찾지 못했어요/);
  assert.equal(reviewNoteMessage(['menus']), null);
});

test('save/read/clear: 장소 id별로 저장하고 지운다', async () => {
  const storage = memoryStorage();
  const note = reviewNoteFrom(extract(), { hasCoords: false });
  await savePlaceReviewNote(storage, 'p-1', note);
  assert.deepEqual(await readPlaceReviewNote(storage, 'p-1'), note);
  assert.equal(await readPlaceReviewNote(storage, 'p-2'), null);
  await clearPlaceReviewNote(storage, 'p-1');
  assert.equal(await readPlaceReviewNote(storage, 'p-1'), null);
});

test('parseReviewNote: 깨진 값·빈 값은 null (예전 저장분 호환)', () => {
  assert.equal(parseReviewNote(null), null);
  assert.equal(parseReviewNote('{'), null);
  assert.equal(parseReviewNote('{}'), null);
  assert.equal(parseReviewNote(JSON.stringify({ fields: ['coords'] }))?.message, null);
});

test('저장 실패해도 예외를 던지지 않는다', async () => {
  const broken: ReviewNoteStorage = {
    getItem: async () => {
      throw new Error('io');
    },
    setItem: async () => {
      throw new Error('io');
    },
    removeItem: async () => {
      throw new Error('io');
    },
  };
  const note = reviewNoteFrom(extract(), { hasCoords: false });
  await savePlaceReviewNote(broken, 'p-1', note);
  assert.equal(await readPlaceReviewNote(broken, 'p-1'), null);
  await clearPlaceReviewNote(broken, 'p-1');
});
