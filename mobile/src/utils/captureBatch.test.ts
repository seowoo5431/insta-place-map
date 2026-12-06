import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError } from '../api/client';
import type { CaptureExtractResponse } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import {
  buildBatchItems,
  captureErrorMessage,
  describeBatchResult,
  describeExtract,
  hasSavableItems,
  reviewItemsFromResponse,
  savableCount,
  type CaptureReviewItem,
} from './captureBatch';

const PHOTO: PickedPhoto = { base64: 'iVBORw0KGgo=', mime: 'image/png', width: 1, height: 1, byteSize: 8 };

function response(names: (string | null)[]): CaptureExtractResponse {
  return {
    provider: 'offline_rules',
    ocr_available: false,
    count: names.length,
    named_count: names.filter(Boolean).length,
    warnings: ['캡처의 글자를 읽지 못했어요'],
    items: names.map((name, index) => ({
      index,
      draft: { name, region: index === 0 ? '성수동' : null, category: '카페', category_detail: index === 0 ? '베이커리' : null, tags: ['#브런치'], ai_summary: null },
      candidates: [],
      confidence: name ? 0.8 : 0,
      needs_review: name ? ['address'] : ['name', 'address'],
      warnings: name ? [] : ['캡처의 글자를 읽지 못했어요'],
      text_read: null,
      text_source: 'none',
      has_name: Boolean(name),
      photo: { mime: 'image/png', width: 1, height: 1 },
    })),
  };
}

test('reviewItemsFromResponse: 이름이 있으면 담기 켜짐, 없으면 꺼짐', () => {
  const items = reviewItemsFromResponse(response(['어니언 성수', null]), [PHOTO, PHOTO]);
  assert.equal(items.length, 2);
  assert.equal(items[0]?.included, true);
  assert.equal(items[0]?.preview.startsWith('data:image/png;base64,'), true);
  assert.equal(items[0]?.region, '성수동');
  assert.equal(items[0]?.subCategory, '베이커리');
  assert.deepEqual(items[0]?.tags, ['브런치']);
  assert.equal(items[1]?.included, false);
  assert.equal(items[1]?.name, '');
});

test('buildBatchItems: 이름 없는 카드는 건너뛰고 캡처를 사진으로 붙인다', () => {
  const items = reviewItemsFromResponse(response(['어니언 성수', null]), [PHOTO, PHOTO]);
  const built = buildBatchItems(items);
  assert.equal(built.items.length, 1);
  assert.equal(built.skipped, 1);
  const first = built.items[0];
  assert.equal(first?.place.name, '어니언 성수');
  assert.equal(first?.place.sub_category, '베이커리');
  assert.deepEqual(first?.place.tags, ['브런치']);
  assert.equal(first?.photo?.caption, '캡처로 저장');
  assert.equal(first?.photo?.mime, 'image/png');
});

test('buildBatchItems: 10곳까지만 보낸다', () => {
  const items = reviewItemsFromResponse(response(Array.from({ length: 12 }, (_, i) => `장소${i}`)), Array(12).fill(PHOTO));
  assert.equal(buildBatchItems(items).items.length, 10);
});

test('buildBatchItems: 끈 카드는 보내지 않는다', () => {
  const items = reviewItemsFromResponse(response(['어니언 성수']), [PHOTO]);
  const off: CaptureReviewItem[] = items.map((item) => ({ ...item, included: false }));
  assert.equal(buildBatchItems(off).items.length, 0);
  assert.equal(hasSavableItems(off), false);
  assert.equal(savableCount(off), 0);
});

test('describeBatchResult: 담김·건너뜀·실패를 한 문장으로', () => {
  const message = describeBatchResult({
    created: [],
    skipped: [],
    failed: [],
    count: 3,
    skipped_count: 1,
    failed_count: 0,
    total: 4,
  });
  assert.equal(message, '3곳을 담았어요. 1곳은 이미 있어서 건너뛰었어요.');

  const nothing = describeBatchResult({
    created: [],
    skipped: [],
    failed: [{ index: 0, code: 'unsupported_photo', message: '사진을 읽지 못했어요' }],
    count: 0,
    skipped_count: 0,
    failed_count: 1,
    total: 1,
  });
  assert.equal(nothing, '새로 담은 곳이 없어요. 1곳은 저장하지 못했어요.');
});

test('describeExtract: OCR 없는 환경 안내', () => {
  assert.equal(describeExtract(0, 0, false), '고른 캡처가 없어요.');
  assert.match(describeExtract(3, 0, false), /글자를 읽지 못해/);
  assert.match(describeExtract(3, 3, false), /3곳을 찾았어요/);
  assert.match(describeExtract(3, 1, true), /3장 중 1곳/);
});

test('captureErrorMessage: 서버에 기능이 없으면(404/405) 배포 안내로 바꾼다', () => {
  assert.match(captureErrorMessage(new ApiError('Not Found', { status: 404 })), /배포되지 않았어요/);
  assert.match(captureErrorMessage(new ApiError('Method Not Allowed', { status: 405 })), /배포되지 않았어요/);
  assert.equal(captureErrorMessage(new ApiError('사진이 너무 커요', { status: 413 })), '사진이 너무 커요');
});
