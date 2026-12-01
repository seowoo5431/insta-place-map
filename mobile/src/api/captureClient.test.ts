import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, type HttpResponseLike, type RequestInitLike } from './client';

function jsonResponse(body: unknown, status = 200): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  };
}

function clientWith(response: HttpResponseLike) {
  const calls: { url: string; init: RequestInitLike }[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000/',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return response;
    },
  });
  return { api, calls };
}

test('listPlaces: sort=near이면 lat·lng를 함께 보낸다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ sort: 'near', lat: 37.5445, lng: 127.0557, limit: 200 });
  assert.equal(
    calls[0]?.url,
    'http://127.0.0.1:8000/api/places?sort=near&lat=37.5445&lng=127.0557&limit=200',
  );
});

test('listPlaces: 최신순이면 좌표를 붙이지 않는다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ sort: 'recent', lat: 37.5, lng: 127.0 });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places?sort=recent');
});

test('extractCaptures: 캡처 배열과 힌트를 그대로 보낸다', async () => {
  const { api, calls } = clientWith(
    jsonResponse({ provider: 'offline_rules', ocr_available: false, count: 1, named_count: 0, items: [], warnings: [] }),
  );
  const result = await api.extractCaptures({
    captures: [{ data_base64: 'AAAA', mime: 'image/png', text_hint: '📍어니언', width: 10, height: 20 }],
  });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places/extract-captures');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({
      captures: [
        { data_base64: 'AAAA', mime: 'image/png', width: 10, height: 20, text_hint: '📍어니언', name_hint: null },
      ],
    }),
  );
  assert.equal(result.ocr_available, false);
});

test('createPlacesBatch: skip_existing과 사진을 함께 보낸다', async () => {
  const { api, calls } = clientWith(
    jsonResponse({ created: [], skipped: [], failed: [], count: 0, skipped_count: 0, failed_count: 0, total: 1 }, 201),
  );
  await api.createPlacesBatch([
    {
      place: { name: '어니언 성수', tags: ['브런치'] },
      photo: { data_base64: 'AAAA', mime: 'image/png', caption: '캡처로 저장' },
    },
  ]);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places/batch');
  const body = JSON.parse(String(calls[0]?.init.body));
  assert.equal(body.skip_existing, true);
  assert.equal(body.items[0].place.name, '어니언 성수');
  assert.equal(body.items[0].photo.caption, '캡처로 저장');
  assert.equal(body.items[0].photo.width, null);
});
