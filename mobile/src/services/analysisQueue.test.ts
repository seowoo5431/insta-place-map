import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/client';
import { AnalysisQueue, PendingAnalysisShares, analysisPayloadKey, buildAnalysisReviewLink, hasUnreadAnalysisResult, parseAnalysisReviewCheck, parseAnalysisReviewLink, type AnalysisStore } from './analysisQueue';
import { parseSharedIntent } from '../utils/shareInput';
import type { ExtractResponse, Place, PlaceAnalysisJob, PlacePayload, StartPlaceAnalysisInput } from '../api/types';

function memory(): AnalysisStore & { raw: string | null; failWrites: boolean } {
  return { raw: null, failWrites: false, async read() { return this.raw; }, async write(value) { if (this.failWrites) throw new Error('disk unavailable'); this.raw = value; } };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
const payload = () => parseSharedIntent({ text: '어니언 성수 https://www.youtube.com/watch?v=example123&si=tracking' });
const extraction = (seek = false) => ({ draft: { name: '어니언 성수', lat: 37.544, lng: 127.056, tags: [], menus: [] }, confidence: .9, warnings: [], signals: {}, needs_review: [], seek_text: seek, saved: null }) as unknown as ExtractResponse;
function harness() {
  const counts = { start: 0, save: 0, create: 0, retry: 0, cancel: 0, notify: 0 };
  const jobs = new Map<string, PlaceAnalysisJob>();
  const submitted: StartPlaceAnalysisInput[] = [];
  let saved: Place | null = null;
  const api = {
    async startPlaceAnalysis(input: StartPlaceAnalysisInput) {
      submitted.push(input);
      counts.start += 1;
      let job = [...jobs.values()].find((item) => item.idempotency_key === input.idempotency_key);
      if (!job) { job = { id: `aj_${jobs.size + 1}`, idempotency_key: input.idempotency_key, url: input.url ?? null, text: input.text ?? '', status: 'queued', attempts: 0, result: null, error: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), saved_place_id: null }; jobs.set(job.id, job); }
      return { job, duplicate: false };
    },
    async listPlaceAnalyses() { return { items: [...jobs.values()], total: jobs.size }; },
    async getPlaceAnalysis(id: string) { return { job: jobs.get(id)! }; },
    async retryPlaceAnalysis(id: string, text?: string | null): Promise<{ job: PlaceAnalysisJob }> { counts.retry += 1; const job = { ...jobs.get(id)!, text: text ?? jobs.get(id)!.text, status: 'queued' as const, error: null, result: null }; jobs.set(id, job); return { job }; },
    async cancelPlaceAnalysis(id: string) { counts.cancel += 1; const job = { ...jobs.get(id)!, status: 'canceled' as const }; jobs.set(id, job); return { job }; },
    async savePlaceAnalysis(id: string, input: PlacePayload) { counts.save += 1; saved ??= { ...input, id: 'place_one' } as Place; const job = { ...jobs.get(id)!, saved_place_id: saved.id }; jobs.set(id, job); return { place: saved, created: counts.save === 1 }; },
    async createPlace(input: PlacePayload) { counts.create += 1; return { ...input, id: 'manual_one' } as Place; },
    async getPlace() { return saved!; },
  };
  const store = memory();
  let sequence = 0;
  const queue = new AnalysisQueue(api, store, { makeId: () => `local_${++sequence}`, onResult: async () => { counts.notify += 1; } });
  const finish = (seek = false) => { const old = [...jobs.values()][0]!; jobs.set(old.id, { ...old, status: 'succeeded', attempts: 1, result: extraction(seek), updated_at: new Date().toISOString() }); };
  return { counts, jobs, api, store, queue, finish, submitted };
}

test('분석 접수를 먼저 기록하고 서버의 검증된 장소 자동 저장을 허용한다', async () => {
  const h = harness(); let sawReceipt = false;
  const job = await h.queue.submit(payload(), (receipt) => { sawReceipt = true; assert.ok(h.store.raw?.includes(receipt.id)); assert.equal(h.counts.save, 0); });
  assert.notEqual(h.submitted[0]?.manual_save, true);
  assert.ok(sawReceipt); assert.equal(job.status, 'queued'); assert.equal(h.counts.start, 1); assert.equal(h.counts.save, 0); assert.equal(h.counts.create, 0);
});

test('서버가 공유 직후 자동 저장한 작업은 저장 호출 없이 저장됨으로 합쳐진다', async () => {
  const h = harness();
  const job = await h.queue.submit(payload());
  const remote = {
    ...h.jobs.get('aj_1')!, status: 'succeeded' as const, attempts: 1, saved_place_id: 'place_auto',
    result: { ...extraction(), auto_save: 'created' as const, saved: { id: 'place_auto', name: '어니언 성수' } } as unknown as ExtractResponse,
  };
  h.jobs.set('aj_1', remote);
  h.api.getPlace = async () => ({ id: 'place_auto', name: '어니언 성수' } as Place);
  await h.queue.refresh();
  const merged = h.queue.find(job.id)!;
  assert.equal(merged.status, 'saved');
  assert.equal(merged.savedPlaceId, 'place_auto');
  assert.equal(merged.result?.auto_save, 'created');
  assert.equal(h.counts.save, 0);
  const opened = await h.queue.open(job.id);
  assert.equal(opened?.savedPlace?.id, 'place_auto');
});

test('중복 안내 딥링크(?check=1)만 확인 화면으로 해석한다', () => {
  assert.equal(parseAnalysisReviewLink('pinmap://analysis/aj_1?check=1'), 'aj_1');
  assert.equal(parseAnalysisReviewCheck('pinmap://analysis/aj_1?check=1'), true);
  assert.equal(parseAnalysisReviewCheck('pinmap://analysis/aj_1'), false);
  assert.equal(parseAnalysisReviewCheck('pinmap://analysis/aj_1?foo=1'), false);
  assert.equal(parseAnalysisReviewCheck('https://example.com/?check=1'), false);
});

test('동일 링크 연속 공유와 추적 파라미터 차이는 한 분석으로 합친다', async () => {
  const h = harness();
  const [a, b] = await Promise.all([h.queue.submit(payload()), h.queue.submit(parseSharedIntent({ webUrl: 'https://youtu.be/example123?si=other' }))]);
  assert.equal(a.id, b.id); assert.equal(h.counts.start, 1); assert.equal(h.queue.snapshot().length, 1);
});

test('저장소 접수 실패는 분석 요청을 보내지 않으며, 복구 후 반드시 기록하고 접수한다', async () => {
  const h = harness(); h.store.failWrites = true;
  await assert.rejects(() => h.queue.submit(payload()), /disk/);
  assert.equal(h.counts.start, 0);
  h.store.failWrites = false;
  let recordedBeforeRequest = false;
  const start = h.api.startPlaceAnalysis;
  h.api.startPlaceAnalysis = async (input) => { recordedBeforeRequest = Boolean(h.store.raw?.includes(input.idempotency_key)); return start(input); };
  await h.queue.submit(payload());
  assert.equal(recordedBeforeRequest, true, '네트워크 요청 전에 접수 기록이 반드시 있어야 한다');
  assert.ok(h.store.raw?.includes('local_'), '복구 후에도 메모리 유령 접수를 재사용하면 안 된다');
  assert.equal(h.counts.start, 1);
});

test('로그인 복원 전에는 받은 내용을 보관하고 인증 후에만 분석한다', async () => {
  const h = harness(); let allowed = false;
  const queue = new AnalysisQueue(h.api, h.store, { makeId: () => 'waiting_auth', isAuthorized: () => allowed });
  await queue.submit(payload()); assert.equal(h.counts.start, 0); assert.ok(h.store.raw);
  allowed = true; await queue.resumePending(); assert.equal(h.counts.start, 1);
});

test('앱 종료 뒤에는 저장된 작업 id로 결과를 복원하며 재분석하지 않는다', async () => {
  const h = harness(); const first = await h.queue.submit(payload()); h.finish();
  const restored = new AnalysisQueue(h.api, h.store);
  await restored.init(); await restored.refresh();
  const result = await restored.open(first.id);
  assert.equal(result?.status, 'ready'); assert.equal(result?.result?.draft.name, '어니언 성수'); assert.equal(h.counts.start, 1);
});

test('동일 결과의 반복 조회·재공유·재실행은 알림을 중복 전송하지 않는다', async () => {
  const h = harness(); await h.queue.submit(payload()); h.finish();
  await Promise.all([h.queue.refresh(), h.queue.refresh()]);
  await h.queue.submit(payload()); await h.queue.refresh();
  const restored = new AnalysisQueue(h.api, h.store, { onResult: async () => { h.counts.notify += 1; } });
  await restored.refresh(); assert.equal(h.counts.notify, 1);
});

test('읽은 결과는 기록에 남고 재실행 후에도 배지에서 빠지며 새 시도는 다시 표시한다', async () => {
  const h = harness();
  const job = await h.queue.submit(payload());
  h.finish();
  const finished = [...h.jobs.values()][0]!;
  h.jobs.set(finished.id, { ...finished, updated_at: '2026-01-01T09:00:00.000Z' });
  await h.queue.refresh();
  const first = h.queue.find(job.id)!;
  assert.equal(hasUnreadAnalysisResult(first), true);
  h.store.failWrites = true;
  await assert.rejects(() => h.queue.markResultRead(first), /disk/);
  assert.equal(hasUnreadAnalysisResult(h.queue.find(job.id)!), true);
  h.store.failWrites = false;
  await h.queue.markResultRead(first);

  const restored = new AnalysisQueue(h.api, h.store);
  await restored.init();
  await restored.refresh();
  const read = restored.find(job.id)!;
  assert.equal(read.status, 'ready');
  assert.equal(read.updatedAt, first.updatedAt);
  assert.equal(hasUnreadAnalysisResult(read), false);

  const remote = [...h.jobs.values()][0]!;
  h.jobs.set(remote.id, { ...remote, attempts: 2 });
  await restored.refresh();
  await restored.markResultRead(first);
  assert.equal(hasUnreadAnalysisResult(restored.find(job.id)!), true);
});

test('분석 결과 확인은 아직 미저장이며, 명시 저장도 동시 두 번이면 한 요청이다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); h.finish(); await h.queue.refresh();
  assert.equal(h.queue.find(job.id)?.status, 'ready'); assert.equal(h.counts.save, 0);
  const input = { name: '어니언 성수', lat: 37.544, lng: 127.056 };
  const [a, b] = await Promise.all([h.queue.save(job.id, input), h.queue.save(job.id, input)]);
  assert.equal(a.id, b.id); assert.equal(h.counts.save, 1); assert.equal(h.queue.find(job.id)?.status, 'saved');
  await h.queue.submit(payload()); assert.equal(h.counts.start, 1);
});

test('실패한 저장은 저장 완료로 표시하지 않고 입력과 분석 결과를 남긴다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); h.finish(); await h.queue.refresh();
  h.api.savePlaceAnalysis = async () => { throw new Error('save failed'); };
  await assert.rejects(() => h.queue.save(job.id, { name: '어니언 성수' }), /save failed/);
  assert.equal(h.queue.find(job.id)?.status, 'ready'); assert.equal(h.queue.find(job.id)?.savedPlaceId, null); assert.ok(h.queue.find(job.id)?.payload.url);
});

test('저장 중 시작된 오래된 상태 조회가 저장 완료를 되돌리지 않는다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); h.finish(); await h.queue.refresh();
  const old = [...h.jobs.values()].map((item) => ({ ...item })); const gate = deferred<{ items: PlaceAnalysisJob[]; total: number }>();
  h.api.listPlaceAnalyses = async () => gate.promise;
  const polling = h.queue.refresh(); await Promise.resolve(); await Promise.resolve();
  await h.queue.save(job.id, { name: '어니언 성수' });
  gate.resolve({ items: old, total: old.length }); await polling;
  assert.equal(h.queue.find(job.id)?.status, 'saved'); assert.equal(h.queue.find(job.id)?.savedPlaceId, 'place_one');
});

test('취소한 분석의 늦은 완료는 확인 화면이나 알림을 되살리지 않는다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); await h.queue.cancel(job.id); h.finish(); await h.queue.refresh();
  assert.equal(h.queue.find(job.id)?.status, 'canceled'); assert.equal(h.counts.notify, 0); assert.ok(h.queue.find(job.id)?.payload.url);
});

test('캡션이 필요한 결과는 입력을 유지하고 명시 재시도로만 다시 분석한다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); h.finish(true); await h.queue.refresh();
  assert.equal(h.queue.find(job.id)?.status, 'needs_caption');
  await h.queue.retry(job.id, '어니언 성수 서울 성동구');
  assert.equal(h.counts.retry, 1); assert.equal(h.queue.find(job.id)?.payload.caption, '어니언 성수 서울 성동구');
});

test('같은 실패 작업의 동시 재시도는 한 요청으로 합친다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); const remote = [...h.jobs.values()][0]!;
  h.jobs.set(remote.id, { ...remote, status: 'failed', attempts: 1, error: { code: 'failed', message: 'failed' } }); await h.queue.refresh();
  await Promise.all([h.queue.retry(job.id), h.queue.retry(job.id)]);
  assert.equal(h.counts.retry, 1);
});

test('알림 딥링크는 정확한 작업 id만 허용한다', () => {
  assert.equal(parseAnalysisReviewLink(buildAnalysisReviewLink('local_one')), 'local_one');
  assert.equal(parseAnalysisReviewLink('pinmap://analysis/%2Fprivate'), null);
  assert.equal(parseAnalysisReviewLink('pinmap://p/place_one'), null);
  assert.equal(parseAnalysisReviewLink('https://example.com/analysis/local_one'), null);
});

test('로그인 전 공유 보관함도 중복을 합치고 성공적으로 인계한 항목만 지운다', async () => {
  const store = memory(); const pending = new PendingAnalysisShares(store);
  await Promise.all([pending.put(payload()), pending.put(payload())]);
  assert.equal((await pending.list()).length, 1);
  await pending.remove(analysisPayloadKey(payload())); assert.deepEqual(await pending.list(), []);
});

test('알림 스케줄링 실패는 영구 누락하지 않고 다음 조회에서 다시 시도한다', async () => {
  const h = harness(); let attempts = 0; let delivered = 0;
  const queue = new AnalysisQueue(h.api, h.store, { makeId: () => 'notification_retry', onResult: async () => { attempts += 1; if (attempts === 1) throw new Error('notification scheduling failed'); delivered += 1; } });
  await queue.submit(payload()); h.finish();
  await queue.refresh(); assert.equal(delivered, 0);
  await queue.refresh(); assert.equal(delivered, 1);
  await queue.refresh(); assert.equal(delivered, 1); assert.equal(attempts, 2);
});

test('저장된 작업을 새 실행에서 열면 정확한 장소를 가져오고 재분석·재저장하지 않는다', async () => {
  const h = harness(); const job = await h.queue.submit(payload()); h.finish(); await h.queue.refresh();
  await h.queue.save(job.id, { name: '어니언 성수', lat: 37.544, lng: 127.056 });
  const persisted = JSON.parse(h.store.raw!); persisted.jobs[0].savedPlace = null; h.store.raw = JSON.stringify(persisted);
  let fetched = 0; const original = h.api.getPlace;
  h.api.getPlace = async () => { fetched += 1; return original(); };
  const restored = new AnalysisQueue(h.api, h.store); const opened = await restored.open(job.id);
  assert.equal(opened?.savedPlace?.id, 'place_one'); assert.equal(opened?.status, 'saved');
  assert.equal(fetched, 1); assert.equal(h.counts.start, 1); assert.equal(h.counts.save, 1);
});

test('캐시된 저장 장소가 삭제됐으면 결과를 열 때 저장 표시를 지운다', async () => {
  const h = harness();
  const job = await h.queue.submit(payload());
  h.finish();
  await h.queue.refresh();
  await h.queue.save(job.id, { name: '어니언 성수' });
  h.api.getPlace = async () => { throw new ApiError('삭제된 장소', { status: 404 }); };
  const opened = await h.queue.open(job.id);
  assert.equal(opened?.status, 'ready');
  assert.equal(opened?.savedPlaceId, null);
  assert.equal(opened?.savedPlace, null);
});

test('중복 캡션으로 재시도하면 기존 작업을 열고 원래 작업 기록을 보존한다', async () => {
  const h = harness();
  const first = await h.queue.submit(payload());
  h.finish(true);
  await h.queue.refresh();
  const caption = '새 캡션';
  const { job: second } = await h.api.startPlaceAnalysis({ url: payload().url, text: caption, idempotency_key: 'second_device' });
  await h.queue.refresh();
  h.api.retryPlaceAnalysis = async () => ({ job: second });
  const next = await h.queue.retry(first.id, caption);
  assert.equal(next.id, second.id);
  assert.equal(h.queue.find(first.id)?.remoteId, first.remoteId);
  assert.equal(h.queue.find(first.id)?.status, 'needs_caption');
});
