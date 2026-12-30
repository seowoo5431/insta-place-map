import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExtractResponse } from '../api/types';
import { analysisAlertCopy, type AnalysisAlertJob } from './analysisNotificationCopy';

// 2026-12-30 서우 님 지시("확인해주세요 안나오게해") 회귀 검사.
// 저장 완료·중복·찾지 못함만 알림으로 보내고, 확인 필요(needs_review)는 알림을 띄우지 않는다(null).
const extract = (overrides: Partial<ExtractResponse> = {}) => ({
  draft: { name: '성심당 본점', region: '대전 중구', address: '대전 중구 대종로480번길 15', lat: 36.327, lng: 127.427, tags: [], menus: [] },
  confidence: 0.9, warnings: [], signals: {}, needs_review: [], seek_text: false, saved: null,
  ...overrides,
}) as unknown as ExtractResponse;

const job = (status: AnalysisAlertJob['status'], result: ExtractResponse | null): AnalysisAlertJob => ({ status, result });

test('확인 필요(needs_review) 결과는 알림을 띄우지 않는다', () => {
  assert.equal(analysisAlertCopy(job('ready', extract())), null);
  assert.equal(analysisAlertCopy(job('ready', extract({ candidates: [{ name: '어니언 성수 2호점' } as never] }))), null);
  assert.equal(analysisAlertCopy(job('ready', extract({ needs_review: ['name', 'coords'] }))), null);
});

test('저장 완료는 장소명과 되돌리기 안내로 알린다', () => {
  const created = extract({ auto_save: 'created', saved: { name: '성심당 본점' } as never });
  assert.deepEqual(analysisAlertCopy(job('saved', created)), {
    title: '성심당 본점 장소가 확인되어 저장되었습니다',
    body: '잘못 담았으면 알림을 눌러 되돌릴 수 있어요.',
  });
  const unnamed = extract({ auto_save: 'created', saved: null, draft: { name: '' } as never });
  assert.equal(analysisAlertCopy(job('saved', unnamed))?.title, '장소가 확인되어 저장되었습니다');
});

test('이미 담은 장소(중복)는 그대로 알린다', () => {
  const existing = extract({ auto_save: 'existing', saved: { name: '성심당 본점' } as never });
  assert.deepEqual(analysisAlertCopy(job('saved', existing)), {
    title: '이미 담은 장소예요',
    body: '전에 저장한 가게예요. 눌러서 확인해 보세요.',
  });
});

test('장소를 찾지 못한 결과·실패·캡션 필요는 그대로 알린다', () => {
  assert.deepEqual(analysisAlertCopy(job('ready', extract({ draft: { name: '이름 미확인' } as never }))), {
    title: '보내주신 장소를 찾지 못했어요',
    body: '눌러서 링크를 다시 확인하거나 다시 공유해 주세요.',
  });
  assert.deepEqual(analysisAlertCopy(job('error', null)), {
    title: '보내주신 장소를 찾지 못했어요',
    body: '링크를 분석하는 중 문제가 생겼어요. 다시 시도하거나 가게를 검색해 주세요.',
  });
  const caption = analysisAlertCopy(job('needs_caption', extract({ seek_text: true })));
  assert.equal(caption?.title, '보내주신 장소를 찾지 못했어요');
  assert.equal(caption?.body, '정확한 가게 위치를 찾지 못했어요. 가게명이나 주소로 검색해 주세요.');
  const captionWithHint = analysisAlertCopy(job('needs_caption', extract({
    seek_text: true,
    signals: { has_url: true, text_length: 0 } as never,
  })));
  assert.equal(captionWithHint?.body, '게시물 설명을 충분히 읽지 못했어요. 설명을 추가하거나 가게를 검색해 주세요.');
});

test('어떤 알림에도 확인 요청 문구가 나오지 않는다', () => {
  const samples: AnalysisAlertJob[] = [
    job('ready', extract()),
    job('ready', extract({ candidates: [{ name: '어니언 성수 2호점' } as never] })),
    job('saved', extract({ auto_save: 'created', saved: { name: '성심당 본점' } as never })),
    job('saved', extract({ auto_save: 'existing', saved: { name: '성심당 본점' } as never })),
    job('error', null),
    job('needs_caption', extract({ seek_text: true })),
    job('ready', extract({ draft: { name: '이름 미확인' } as never })),
  ];
  for (const sample of samples) {
    const copy = analysisAlertCopy(sample);
    if (!copy) continue;
    assert.doesNotMatch(copy.title, /확인해\s*주세요|확인해주세요/);
    assert.doesNotMatch(copy.body, /확인해\s*주세요|확인해주세요/);
  }
});
