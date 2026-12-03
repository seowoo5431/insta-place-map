import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient, type RequestInitLike } from './client';

const job = { id: 'aj_one', url: 'https://www.youtube.com/watch?v=example', text: '', idempotency_key: 'local_one', status: 'queued', attempts: 0, result: null, error: null, created_at: '2026-12-02T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', saved_place_id: null };

test('분석 작업 API: 접수·목록·상태·재시도·취소를 별도 저장 요청 없이 제공한다', async () => {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const api = createApiClient({ baseUrl: 'http://localhost:8082', fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: null, text: async () => JSON.stringify({ job, duplicate: false, items: [job], total: 1 }) };
  } });
  assert.equal(typeof api.startPlaceAnalysis, 'function', '분석 접수 API가 아직 없다');
  const started = await api.startPlaceAnalysis({ url: job.url, text: '', idempotency_key: 'local_one' });
  assert.equal(started.job.id, job.id);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'http://localhost:8082/api/place-analysis-jobs');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(JSON.parse(calls[0]?.init.body ?? '{}').save, undefined);
  await api.listPlaceAnalyses();
  await api.getPlaceAnalysis('aj/one');
  await api.retryPlaceAnalysis('aj/one', '추가 캡션');
  await api.cancelPlaceAnalysis('aj/one');
  assert.deepEqual(calls.slice(1).map((call) => [call.init.method, call.url]), [
    ['GET', 'http://localhost:8082/api/place-analysis-jobs'],
    ['GET', 'http://localhost:8082/api/place-analysis-jobs/aj%2Fone'],
    ['POST', 'http://localhost:8082/api/place-analysis-jobs/aj%2Fone/retry'],
    ['POST', 'http://localhost:8082/api/place-analysis-jobs/aj%2Fone/cancel'],
  ]);
  assert.deepEqual(JSON.parse(calls[3]?.init.body ?? '{}'), { text: '추가 캡션' });
  assert.ok(calls.every((call) => !call.url.endsWith('/save')), '접수/조회는 장소를 저장하면 안 된다');
});

test('분석 결과 저장 API는 사용자 확인용 명시 호출에서만 실행한다', async () => {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const api = createApiClient({ baseUrl: 'http://localhost:8082', fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: null, text: async () => JSON.stringify({ place: { id: 'p_one' }, created: true }) };
  } });
  assert.equal(typeof api.savePlaceAnalysis, 'function', '분석과 분리된 확인 저장 API가 아직 없다');
  const result = await api.savePlaceAnalysis('aj_one', { name: '시험 장소', lat: 37.5, lng: 127 });
  assert.equal(result.place.id, 'p_one');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'http://localhost:8082/api/place-analysis-jobs/aj_one/save');
  assert.equal(JSON.parse(calls[0]?.init.body ?? '{}').name, '시험 장소');
});
