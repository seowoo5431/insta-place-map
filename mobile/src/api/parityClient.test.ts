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

test('getCollection: 비로그인 열람자 키를 쿼리로 붙인다', async () => {
  const { api, calls } = clientWith(jsonResponse({ slug: 'abc', items: [] }));
  await api.getCollection('abc', { viewerKey: 'v_123' });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/collections/abc?viewer_key=v_123');
  await api.getCollection('abc');
  assert.equal(calls[1]?.url, 'http://127.0.0.1:8000/api/collections/abc');
});

test('likeSharedPlace: 핀 경로와 토글 본문', async () => {
  const { api, calls } = clientWith(jsonResponse({ place_id: 'pl_1', like_count: 2, liked_by_me: true }));
  const result = await api.likeSharedPlace('slug1', 'pl_1', { viewerKey: 'v_1' });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/collections/slug1/places/pl_1/like');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(calls[0]?.init.body, JSON.stringify({ liked: null, viewer_key: 'v_1' }));
  assert.equal(result.like_count, 2);
});

test('commentSharedPlace: 한줄 코멘트 본문', async () => {
  const { api, calls } = clientWith(jsonResponse({ comment: { id: 'pc_1' }, comments: [], comment_count: 0 }, 201));
  await api.commentSharedPlace('slug1', 'pl_1', { body: '웨이팅 20분', authorName: '민지' });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/collections/slug1/places/pl_1/comments');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({ body: '웨이팅 20분', author_name: '민지', viewer_key: null }),
  );
});

test('addPlacePhoto·deletePlacePhoto: 사진 본문과 경로', async () => {
  const { api, calls } = clientWith(jsonResponse({ photos: [], photo_count: 1 }, 201));
  await api.addPlacePhoto('pl_1', { data_base64: 'AAAA', mime: 'image/png', width: 10, height: 20 });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places/pl_1/photos');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({ data_base64: 'AAAA', mime: 'image/png', caption: null, width: 10, height: 20, kind: null }),
  );
  await api.addPlacePhoto('pl_1', { data_base64: 'BBBB', mime: 'image/jpeg', kind: 'visit' });
  assert.equal(
    calls[1]?.init.body,
    JSON.stringify({ data_base64: 'BBBB', mime: 'image/jpeg', caption: null, width: null, height: null, kind: 'visit' }),
  );
  await api.deletePlacePhoto('pl_1', 'ph_1');
  assert.equal(calls[2]?.url, 'http://127.0.0.1:8000/api/places/pl_1/photos/ph_1');
  assert.equal(calls[2]?.init.method, 'DELETE');
});

test('planRoute: 동선 계산 요청 본문', async () => {
  const { api, calls } = clientWith(jsonResponse({ stops: [], total: { stop_count: 2 } }));
  await api.planRoute({
    placeIds: ['pl_1', 'pl_2'],
    start: { lat: 37.5, lng: 127.0, label: '현재 위치' },
    mode: 'car',
    returnToStart: true,
  });
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/route');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({
      place_ids: ['pl_1', 'pl_2'],
      start: { lat: 37.5, lng: 127.0, label: '현재 위치' },
      mode: 'car',
      return_to_start: true,
    }),
  );
});

test('routeDirections: 동선 실제 길찾기 요청 본문과 취소 신호', async () => {
  const { api, calls } = clientWith(jsonResponse({ status: 'ok', legs: [] }));
  const controller = new AbortController();
  await api.routeDirections(
    {
      mode: 'transit',
      stops: [
        { name: '출발', lat: 36.3542, lng: 127.4285 },
        { name: '도착', lat: 36.3325, lng: 127.4342 },
      ],
    },
    { signal: controller.signal },
  );
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/routes/directions');
  assert.equal(calls[0]?.init.method, 'POST');
  // 외부 취소 신호는 클라이언트 내부 AbortController 로 전달된다(타임아웃과 함께 묶는다).
  assert.ok(calls[0]?.init.signal);
  assert.equal(calls[0]?.init.signal?.aborted, false);
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({
      mode: 'transit',
      stops: [
        { name: '출발', lat: 36.3542, lng: 127.4285 },
        { name: '도착', lat: 36.3325, lng: 127.4342 },
      ],
    }),
  );
});
