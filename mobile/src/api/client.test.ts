import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, createApiClient, toUserMessage, type HttpResponseLike, type RequestInitLike } from './client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => JSON.stringify(body),
  };
}

interface Recorded {
  url: string;
  init: RequestInitLike;
}

function clientWith(response: HttpResponseLike | ((url: string, init: RequestInitLike) => Promise<HttpResponseLike>), timeoutMs?: number) {
  const calls: Recorded[] = [];
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000/',
    timeoutMs,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return typeof response === 'function' ? response(url, init) : response;
    },
  });
  return { api, calls };
}

test('extractPlace: 추출 요청 본문과 경로', async () => {
  const extract = {
    draft: { name: '어니언 성수', category: '카페' },
    confidence: 0.9,
    warnings: [],
    signals: { fetched_source: 'instagram_blocked' },
    needs_review: ['address'],
    seek_text: true,
    saved: null,
  };
  const { api, calls } = clientWith(jsonResponse(extract));
  const result = await api.extractPlace({ url: 'https://www.instagram.com/p/ABC/', text: '성수동' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places/extract');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(calls[0]?.init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0]?.init.body, JSON.stringify({ url: 'https://www.instagram.com/p/ABC/', text: '성수동', save: false }));
  assert.equal(result.seek_text, true);
  assert.equal(result.draft.name, '어니언 성수');
});

test('listPlaces: 빈 값은 빼고 한국어 쿼리를 인코딩한다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ tag: '데이트', status: null, q: '', sort: 'recent', limit: 200 });
  assert.equal(
    calls[0]?.url,
    `http://127.0.0.1:8000/api/places?tag=${encodeURIComponent('데이트')}&sort=recent&limit=200`,
  );
});

test('createPlace·deletePlace: 메서드와 경로', async () => {
  const { api, calls } = clientWith(jsonResponse({ id: 'pl_1', name: '어니언' }, 201));
  const place = await api.createPlace({ name: '어니언', category: '카페' });
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(place.id, 'pl_1');

  const deleted = clientWith(jsonResponse({ deleted: true, id: 'pl_1' }));
  await deleted.api.deletePlace('pl_1');
  assert.equal(deleted.calls[0]?.url, 'http://127.0.0.1:8000/api/places/pl_1');
  assert.equal(deleted.calls[0]?.init.method, 'DELETE');
});

test('400: 서버 오류 본문을 ApiError 로 옮긴다', async () => {
  const { api } = clientWith(jsonResponse({ error: { code: 'empty_input', message: '인스타 링크나 캡션을 붙여넣어 주세요.' } }, 400));
  await assert.rejects(
    () => api.extractPlace({}),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 'empty_input');
      assert.equal(error.message, '인스타 링크나 캡션을 붙여넣어 주세요.');
      return true;
    },
  );
});

test('422: 필드 오류를 보존한다', async () => {
  const { api } = clientWith(
    jsonResponse(
      { error: { code: 'invalid_request', message: 'name: 가게명을 입력해 주세요.', fields: [{ loc: ['body', 'name'] }] } },
      422,
    ),
  );
  await assert.rejects(
    () => api.createPlace({ name: '' }),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'invalid_request');
      assert.ok(Array.isArray(error.fields));
      return true;
    },
  );
});

test('429: Retry-After 를 초로 읽어 안내 문구에 넣는다', async () => {
  const { api } = clientWith(
    jsonResponse(
      { error: { code: 'rate_limited', message: '장소 검색은 분당 5회까지 가능해요.' } },
      429,
      { 'retry-after': '7' },
    ),
  );
  await assert.rejects(
    () => api.searchPlaces('어니언'),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.isRateLimited, true);
      assert.equal(error.retryAfterSec, 7);
      assert.match(toUserMessage(error), /7초 뒤 다시 시도/);
      return true;
    },
  );
});

test('네트워크 실패: 입력 보존을 안내하는 메시지', async () => {
  const { api } = clientWith(() => Promise.reject(new Error('ECONNREFUSED')));
  await assert.rejects(
    () => api.health(),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'network_error');
      assert.equal(error.isNetworkError, true);
      assert.match(error.message, /입력한 내용은 그대로/);
      return true;
    },
  );
});

test('타임아웃: AbortController 로 끊고 timeout 코드', async () => {
  const { api } = clientWith(
    (_url, init) =>
      new Promise<HttpResponseLike>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    20,
  );
  await assert.rejects(
    () => api.meta(),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'timeout');
      return true;
    },
  );
});

test('깨진 JSON: invalid_response', async () => {
  const { api } = clientWith({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => '<html>bad gateway</html>',
  });
  await assert.rejects(
    () => api.health(),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'invalid_response');
      return true;
    },
  );
});

test('toUserMessage: ApiError 가 아니어도 한 문장으로', () => {
  assert.equal(toUserMessage(new Error('boom')), 'boom');
  assert.match(toUserMessage('???'), /알 수 없는 오류/);
});
