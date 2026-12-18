import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, createApiClient, isUserFacingMessage, toUserMessage, type HttpResponseLike, type RequestInitLike } from './client';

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

test('listPlaces: 가격·메뉴 필터를 서버 쿼리로 실제 전송한다(7차 점검 ③)', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ sort: 'recent', price_filter: 'under_5000', max_price: 5000, menu_only: true, limit: 200 });
  const query = new URL(calls[0]?.url ?? '').searchParams;
  assert.equal(query.get('price_filter'), 'under_5000');
  assert.equal(query.get('max_price'), '5000');
  assert.equal(query.get('menu_only'), 'true');
});

test('listPlaces: 메뉴 필터가 없으면 빈 파라미터를 싣지 않는다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ sort: 'near', lat: 37.5, lng: 127.1, price_filter: null, max_price: null, menu_only: false });
  const query = new URL(calls[0]?.url ?? '').searchParams;
  assert.equal(query.has('price_filter'), false);
  assert.equal(query.has('max_price'), false);
  assert.equal(query.has('menu_only'), false);
  // 기준 좌표는 '가까운 순'에서만 실린다.
  assert.equal(query.get('lat'), '37.5');
  assert.equal(query.get('lng'), '127.1');
});

test('listPlaces: 최신순에서는 기준 좌표를 싣지 않는다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  await api.listPlaces({ sort: 'recent', lat: 37.5, lng: 127.1 });
  const query = new URL(calls[0]?.url ?? '').searchParams;
  assert.equal(query.has('lat'), false);
  assert.equal(query.has('lng'), false);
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

test('지도 장소 조회는 읽기 요청이고 명시적으로 담을 때만 저장한다', async () => {
  const { api, calls } = clientWith(jsonResponse({ place: null, saved: null, photo_path: null }));
  const tap = { caption: '혜화 순대국밥', latitude: 37.587, longitude: 127.001 };
  await api.getMapSymbol(tap);
  await api.getMapSymbol(tap, { includePhoto: true });
  await api.getMapSymbol(tap, { includeMenu: true });
  await api.saveMapSymbol(tap, { name: '혜화 순대국밥점', address: '서울 종로구 창경궁로35길 3' });
  const [lookup, photos, menu, save] = calls;
  assert.ok(lookup && photos && menu && save);
  for (const call of [lookup, photos, menu]) {
    assert.equal(call.init.method, 'GET');
    assert.equal(new URL(call.url).pathname, '/api/places/map-symbol');
    assert.equal(new URL(call.url).searchParams.get('q'), tap.caption);
    assert.equal(new URL(call.url).searchParams.get('lat'), '37.587');
    assert.equal(new URL(call.url).searchParams.get('lng'), '127.001');
  }
  assert.equal(new URL(lookup.url).searchParams.has('include_photo'), false);
  assert.equal(new URL(photos.url).searchParams.get('include_photo'), 'true');
  assert.equal(new URL(lookup.url).searchParams.has('include_menu'), false);
  assert.equal(new URL(photos.url).searchParams.has('include_menu'), false);
  assert.equal(new URL(menu.url).searchParams.get('include_menu'), 'true');
  assert.equal(save.init.method, 'POST');
  assert.deepEqual(JSON.parse(save.init.body ?? '{}'), {
    q: tap.caption, lat: tap.latitude, lng: tap.longitude,
    name: '혜화 순대국밥점', address: '서울 종로구 창경궁로35길 3',
  });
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

test('타임아웃: AbortController 로 끊고 timeout 코드', async () => {  const { api } = clientWith(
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

test('extractCaptures: 기본 25초 대신 캡처용으로 넉넉히 기다린다', async () => {
  // 이미지 10장은 서버가 장당 비전 읽기를 하므로 기본 타임아웃(25초)에 먼저 끊기던 문제(F2).
  const slow = (_url: string, init: RequestInitLike) =>
    new Promise<HttpResponseLike>((resolve, reject) => {
      const timer = setTimeout(
        () => resolve(jsonResponse({ provider: 'offline_rules', ocr_available: false, count: 1, named_count: 0, items: [], warnings: [] })),
        80,
      );
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      });
    });
  const { api } = clientWith(slow, 30);
  const body = await api.extractCaptures({ captures: [{ data_base64: 'AAAA', mime: 'image/png' }] });
  assert.equal(body.count, 1);
  // 다른 요청은 여전히 기본 타임아웃을 지킨다.
  await assert.rejects(
    () => api.meta(),
    (error: unknown) => (error as ApiError).code === 'timeout',
  );
});

test('깨진 JSON: invalid_response', async () => {  const { api } = clientWith({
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
  // 우리가 쓴 한국어 안내는 그대로 보여 준다.
  assert.equal(toUserMessage(new Error('사진을 올리지 못했어요.')), '사진을 올리지 못했어요.');
  assert.equal(toUserMessage('잠시 뒤 다시 시도해 주세요.'), '잠시 뒤 다시 시도해 주세요.');
  // 기술 원문·모르는 값은 사람 말로 감싼다(2026-12-17 AI 테스터: 키체인 원문 노출).
  assert.match(toUserMessage('???'), /다시 시도/);
  assert.match(toUserMessage(new Error('boom')), /다시 시도/);
});

test('toUserMessage: 네이티브·JS 원문은 화면에 그대로 내보내지 않는다', () => {
  const native = new Error(
    "Calling the 'setValueWithKeyAsync' function has failed (at ExpoModulesCore/SecureStore.swift:87)\n→ Caused by: The user name or passphrase you entered is not correct.",
  );
  const message = toUserMessage(native);
  assert.match(message, /다시 시도/);
  assert.equal(message.includes('setValueWithKeyAsync'), false);
  assert.equal(message.includes('SecureStore'), false);

  const js = new Error('TypeError: undefined is not an object (evaluating \'a.b\')');
  assert.equal(toUserMessage(js).includes('TypeError'), false);
  assert.equal(isUserFacingMessage(js.message), false);
  assert.equal(isUserFacingMessage('장소를 저장했어요'), true);
});

// --------------------------------------------------------------------------- //
// 인증 (issue #3)
// --------------------------------------------------------------------------- //
test('토큰이 없으면 Authorization 헤더를 붙이지 않는다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  assert.equal(api.getAccessToken(), null);
  await api.listPlaces();
  assert.equal(calls[0]?.init.headers.Authorization, undefined);
});

test('setAccessToken: 이후 요청에 Bearer 토큰을 붙이고 null 이면 제거한다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0, filters: {} }));
  api.setAccessToken('  tok_123  ');
  assert.equal(api.getAccessToken(), 'tok_123');
  await api.listPlaces();
  assert.equal(calls[0]?.init.headers.Authorization, 'Bearer tok_123');

  api.setAccessToken(null);
  await api.listPlaces();
  assert.equal(calls[1]?.init.headers.Authorization, undefined);
});

test('tokenProvider: 기기 저장소의 토큰을 매 요청마다 읽는다', async () => {
  const calls: Recorded[] = [];
  let stored: string | null = null;
  const api = createApiClient({
    baseUrl: 'http://127.0.0.1:8000',
    tokenProvider: () => stored,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse({ items: [], total: 0, filters: {} });
    },
  });
  await api.listPlaces();
  assert.equal(calls[0]?.init.headers.Authorization, undefined);

  stored = 'saved_token';
  await api.listPlaces();
  assert.equal(calls[1]?.init.headers.Authorization, 'Bearer saved_token');
});

test('loginGuest·loginApple·loginGoogle: 경로와 본문', async () => {
  const auth = { access_token: 'tok', token_type: 'Bearer', expires_in: 604800, user: { id: 'us_1', provider: 'guest' } };
  const guest = clientWith(jsonResponse(auth));
  await guest.api.loginGuest('체험');
  assert.equal(guest.calls[0]?.url, 'http://127.0.0.1:8000/api/auth/guest');
  assert.equal(guest.calls[0]?.init.method, 'POST');
  assert.equal(
    guest.calls[0]?.init.body,
    JSON.stringify({ display_name: '체험', invite_code: null, party_code: null }),
  );

  // 초대 링크로 들어왔으면 코드를 함께 보내 가입과 동시에 처리한다.
  const invited = clientWith(jsonResponse(auth));
  await invited.api.loginGuest(null, { inviteCode: 'PN-AB3K', partyCode: 'k7m2q9' });
  assert.equal(
    invited.calls[0]?.init.body,
    JSON.stringify({ display_name: null, invite_code: 'PN-AB3K', party_code: 'k7m2q9' }),
  );

  const apple = clientWith(jsonResponse(auth));
  await apple.api.loginApple('identity-token', { displayName: '서우' });
  assert.equal(apple.calls[0]?.url, 'http://127.0.0.1:8000/api/auth/apple');
  assert.equal(
    apple.calls[0]?.init.body,
    JSON.stringify({ identity_token: 'identity-token', authorization_code: null, display_name: '서우', email: null }),
  );

  const google = clientWith(jsonResponse(auth));
  await google.api.loginGoogle('google-id-token');
  assert.equal(google.calls[0]?.url, 'http://127.0.0.1:8000/api/auth/google');
  assert.equal(
    google.calls[0]?.init.body,
    JSON.stringify({ id_token: 'google-id-token', display_name: null, email: null }),
  );
});

test('getMe·deleteAccount: 같은 경로에서 GET/DELETE', async () => {
  const me = clientWith(jsonResponse({ user: { id: 'us_1' }, stats: { total: 2 } }));
  me.api.setAccessToken('tok');
  const body = await me.api.getMe();
  assert.equal(me.calls[0]?.url, 'http://127.0.0.1:8000/api/auth/me');
  assert.equal(me.calls[0]?.init.method, 'GET');
  assert.equal(body.stats.total, 2);

  const removed = clientWith(jsonResponse({ deleted: true, user_id: 'us_1', places_deleted: 2, users_deleted: 1 }));
  removed.api.setAccessToken('tok');
  const result = await removed.api.deleteAccount();
  assert.equal(removed.calls[0]?.init.method, 'DELETE');
  assert.equal(result.places_deleted, 2);
});

test('rankings: 필터를 쿼리로 보낸다', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0 }));
  await api.rankings({ period: 'week', region: '성수동', category: '카페', limit: 10 });
  assert.equal(
    calls[0]?.url,
    `http://127.0.0.1:8000/api/rankings?limit=10&period=week&region=${encodeURIComponent('성수동')}&category=${encodeURIComponent('카페')}`,
  );
});

test('saveFromRanking: 인코딩된 키로 1탭 담기를 POST 한다', async () => {
  const { api, calls } = clientWith(
    jsonResponse({ created: true, place: { id: 'pl_1', name: '어니언 성수' }, place_id: 'pl_1', key: 'norm:어니언성수:성수동' }, 201),
  );
  const result = await api.saveFromRanking('norm:어니언성수:성수동');
  assert.equal(
    calls[0]?.url,
    `http://127.0.0.1:8000/api/rankings/${encodeURIComponent('norm:어니언성수:성수동')}/save`,
  );
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(result.created, true);
  assert.equal(result.place_id, 'pl_1');
});

test('401: 토큰 만료를 isUnauthorized 로 알 수 있다', async () => {
  const { api } = clientWith(jsonResponse({ error: { code: 'token_expired', message: '로그인 유효 시간이 지났어요.' } }, 401));
  api.setAccessToken('expired');
  await assert.rejects(
    () => api.getMe(),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.isUnauthorized, true);
      assert.equal(error.code, 'token_expired');
      return true;
    },
  );
});

// --------------------------------------------------------------------------- //
// 공유 지도·코스 (issue #11)
// --------------------------------------------------------------------------- //
test('createCollection: 제목·범위·메모 공개 여부를 POST 한다', async () => {
  const collection = {
    slug: 'abcd2345',
    title: '성수동 데이트 코스',
    description: null,
    region: '성수동',
    place_count: 2,
    include_notes: false,
    view_count: 0,
    clone_count: 0,
    created_at: '2026-12-01T10:00:00+09:00',
    url: '/m/abcd2345',
    share_url: 'http://127.0.0.1:8000/m/abcd2345',
    deep_link: 'pinmap://m/abcd2345',
    items: [],
  };
  const { api, calls } = clientWith(jsonResponse(collection, 201));
  const result = await api.createCollection({
    title: '성수동 데이트 코스',
    tag: '데이트',
    place_ids: ['pl_1', 'pl_2'],
    include_notes: true,
  });

  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/collections');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(
    calls[0]?.init.body,
    JSON.stringify({
      title: '성수동 데이트 코스',
      description: null,
      region: null,
      tag: '데이트',
      category: null,
      place_ids: ['pl_1', 'pl_2'],
      include_notes: true,
    }),
  );
  assert.equal(result.slug, 'abcd2345');
  assert.equal(result.share_url, 'http://127.0.0.1:8000/m/abcd2345');
});

test('listCollections·getCollection·deleteCollection: 경로와 메서드', async () => {
  const listing = clientWith(jsonResponse({ items: [], total: 0 }));
  await listing.api.listCollections();
  assert.equal(listing.calls[0]?.url, 'http://127.0.0.1:8000/api/collections');
  assert.equal(listing.calls[0]?.init.method, 'GET');

  const single = clientWith(jsonResponse({ slug: 'abcd2345', items: [] }));
  await single.api.getCollection('abcd2345');
  assert.equal(single.calls[0]?.url, 'http://127.0.0.1:8000/api/collections/abcd2345');
  assert.equal(single.calls[0]?.init.method, 'GET');

  const removed = clientWith(jsonResponse({ deleted: true, slug: 'abcd2345' }));
  const result = await removed.api.deleteCollection('abcd2345');
  assert.equal(removed.calls[0]?.url, 'http://127.0.0.1:8000/api/collections/abcd2345');
  assert.equal(removed.calls[0]?.init.method, 'DELETE');
  assert.equal(result.deleted, true);
});

test('cloneCollection: slug를 인코딩해 POST 하고 담긴 수를 돌려준다', async () => {
  const { api, calls } = clientWith(
    jsonResponse(
      { slug: 'abcd2345', created_count: 2, skipped_count: 1, total: 3, message: '2곳을 내 지도에 담았어요', places: [] },
      200,
    ),
  );
  const result = await api.cloneCollection('abcd2345');
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/collections/abcd2345/clone');
  assert.equal(calls[0]?.init.method, 'POST');
  assert.equal(result.created_count, 2);
  assert.equal(result.skipped_count, 1);
});

test('cloneCollection: 없는 링크(404)는 share_not_found 로 온다', async () => {
  const { api } = clientWith(
    jsonResponse({ error: { code: 'share_not_found', message: '공유 링크를 찾을 수 없어요.' } }, 404),
  );
  await assert.rejects(
    () => api.cloneCollection('zzzzzzzz'),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 404);
      assert.equal(error.code, 'share_not_found');
      return true;
    },
  );
});

// --------------------------------------------------------------------------- //
// 내 주변 가볼 곳 (issue #12)
// --------------------------------------------------------------------------- //
test('getNearbyPlaces: 좌표·반경·상태·한도를 쿼리로 보내고 거리순 목록을 받는다', async () => {
  const response = {
    items: [
      {
        id: 'pl_1',
        name: '어니언 성수',
        lat: 37.5445,
        lng: 127.0557,
        distance_m: 120,
        distance_label: '120m',
        tags: [],
        menus: [],
      },
    ],
    total: 1,
    matched: 2,
    radius_m: 500,
    status: 'before',
    limit: 10,
  };
  const { api, calls } = clientWith(jsonResponse(response));
  const result = await api.getNearbyPlaces(37.5445, 127.0557, 500);

  assert.equal(
    calls[0]?.url,
    'http://127.0.0.1:8000/api/places/nearby?lat=37.5445&lng=127.0557&radius_m=500&status=before&limit=10',
  );
  assert.equal(calls[0]?.init.method, 'GET');
  assert.equal(result.items[0]?.distance_label, '120m');
  assert.equal(result.matched, 2);
});

test('getNearbyPlaces: 반경·상태를 바꿀 수 있고, 기본 반경은 500m', async () => {
  const { api, calls } = clientWith(
    jsonResponse({ items: [], total: 0, matched: 0, radius_m: 1000, status: 'all', limit: 5 }),
  );
  await api.getNearbyPlaces(37.5, 127.0, 1000, { status: 'all', limit: 5 });
  assert.match(calls[0]?.url ?? '', /radius_m=1000&status=all&limit=5$/);

  await api.getNearbyPlaces(37.5, 127.0);
  assert.match(calls[1]?.url ?? '', /radius_m=500&status=before&limit=10$/);
});

test('getNearbyPlaces: 위치 사용 거부·서버 오류를 ApiError 로 전달한다', async () => {
  const { api } = clientWith(
    jsonResponse({ error: { code: 'invalid_request', message: 'lat: 올바른 위도가 아니에요.' } }, 422),
  );
  await assert.rejects(
    () => api.getNearbyPlaces(999, 0),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'invalid_request');
      return true;
    },
  );
});

// --------------------------------------------------------------------------- //
// 401 처리 (issue #4)
// --------------------------------------------------------------------------- //
test('401 이 오면 등록한 훅을 부르고, 해제하면 더 부르지 않는다', async () => {
  const { api } = clientWith(
    jsonResponse({ error: { code: 'token_expired', message: '로그인 유효 시간이 지났어요.' } }, 401),
  );
  const seen: ApiError[] = [];
  api.setAccessToken('active-session');
  api.setUnauthorizedHandler((error) => seen.push(error));

  await assert.rejects(() => api.getMe(), (error: unknown) => error instanceof ApiError && error.isUnauthorized);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.code, 'token_expired');

  api.setUnauthorizedHandler(null);
  await assert.rejects(() => api.getMe());
  assert.equal(seen.length, 1);
});

test('401 이 아니면 훅을 부르지 않고, 훅에서 난 오류가 응답 오류를 가리지 않는다', async () => {
  const notFound = clientWith(jsonResponse({ error: { code: 'not_found', message: '없어요.' } }, 404));
  let called = 0;
  notFound.api.setUnauthorizedHandler(() => {
    called += 1;
  });
  await assert.rejects(() => notFound.api.getPlace('pl_x'), /없어요/);
  assert.equal(called, 0);

  const unauthorized = clientWith(jsonResponse({ error: { code: 'unauthorized', message: '로그인이 필요해요.' } }, 401));
  unauthorized.api.setAccessToken('active-session');
  unauthorized.api.setUnauthorizedHandler(() => {
    throw new Error('화면 전환 실패');
  });
  await assert.rejects(
    () => unauthorized.api.getMe(),
    (error: unknown) => error instanceof ApiError && error.status === 401,
  );
});

test('파티: 목록·만들기·초대 코드로 열기·합류·후보·투표·동선 경로', async () => {
  const { api, calls } = clientWith(jsonResponse({ items: [], total: 0 }));

  await api.listParties();
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/parties');

  await api.createParty({ title: '성수 모임', memo: null, meet_date: '12/5' });
  assert.equal(calls[1]?.url, 'http://127.0.0.1:8000/api/parties');
  assert.equal(calls[1]?.init.method, 'POST');
  assert.equal(
    calls[1]?.init.body,
    JSON.stringify({ title: '성수 모임', theme: null, memo: null, meet_date: '12/5', end_date: null }),
  );

  await api.getParty('k7m2q9', { viewerKey: 'dev-1' });
  assert.equal(calls[2]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9?viewer_key=dev-1');

  await api.joinParty('k7m2q9', { displayName: '민지' });
  assert.equal(calls[3]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9/join');
  assert.equal(calls[3]?.init.body, JSON.stringify({ display_name: '민지' }));

  await api.addPartyPlace('k7m2q9', { place_id: 'pl_1', category: '카페' });
  assert.equal(calls[4]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9/places');
  const added = JSON.parse(String(calls[4]?.init.body));
  assert.equal(added.place_id, 'pl_1');
  assert.equal(added.category, '카페');
  assert.equal(added.name, null);

  await api.votePartyPlace('k7m2q9', 'pi_1', { liked: true });
  assert.equal(calls[5]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9/places/pi_1/vote');
  assert.equal(calls[5]?.init.body, JSON.stringify({ liked: true }));

  await api.planPartyRoute('k7m2q9', { limit: 3, mode: 'walk' });
  assert.equal(calls[6]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9/route?limit=3&mode=walk');
  assert.equal(calls[6]?.init.method, 'POST');
});

test('추천코드: 내 요약 조회와 적용 본문', async () => {
  const { api, calls } = clientWith(jsonResponse({ code: 'PN-AB3K' }));
  await api.referralMe();
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/referrals/me');

  await api.applyReferral(' PN-AB3K ');
  assert.equal(calls[1]?.url, 'http://127.0.0.1:8000/api/referrals/apply');
  assert.equal(calls[1]?.init.body, JSON.stringify({ code: 'PN-AB3K' }));
});

test('파티: 테마 칩 생성과 이름·만나는 날 수정(PATCH)', async () => {
  const { api, calls } = clientWith(jsonResponse({ updated: true }));

  await api.createParty({ theme: '여행' });
  assert.equal(calls[0]?.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    title: null,
    theme: '여행',
    memo: null,
    meet_date: null,
    end_date: null,
  });

  await api.updateParty('k7m2q9', { title: '부산 3일 여행' });
  assert.equal(calls[1]?.url, 'http://127.0.0.1:8000/api/parties/k7m2q9');
  assert.equal(calls[1]?.init.method, 'PATCH');
  assert.equal(calls[1]?.init.body, JSON.stringify({ title: '부산 3일 여행' }));

  await api.updateParty('k7m2q9', { meet_date: '2026-12-05', end_date: '2026-12-07' });
  assert.equal(
    calls[2]?.init.body,
    JSON.stringify({ meet_date: '2026-12-05', end_date: '2026-12-07' }),
  );

  await api.listParties({ theme: '여행' });
  assert.equal(calls[3]?.url, 'http://127.0.0.1:8000/api/parties?theme=%EC%97%AC%ED%96%89');
});

test('폴더 API: 경로·메서드·본문과 응답 파싱', async () => {
  const folder = {
    id: 'fd_a', title: '성수 카페', emoji: '☕', place_count: 1, place_ids: ['pl_a'],
    created_at: '2026-12-02T09:00:00+09:00', updated_at: '2026-12-02T09:00:00+09:00',
    share_code: null, share_url: null, deep_link: null, items: [{ id: 'pl_a', name: '첫 카페' }],
  };
  const shared = { title: folder.title, emoji: folder.emoji, place_count: 1, shared_by: null, items: [{ name: '첫 카페' }] };
  const share = {
    share_code: 'abcd2345', share_url: 'https://example.com/f/abcd2345', deep_link: 'pinmap://f/abcd2345',
    share_text: '공유 문구', title: folder.title, emoji: folder.emoji, place_count: 1,
  };
  const imported = { created_count: 1, skipped_count: 0, total: 1, message: '1곳을 담았어요', places: folder.items };
  const entries = [
    ['GET', '/api/folders', undefined, { items: [folder], total: 1 }],
    ['GET', '/api/folders/fd%2Fa', undefined, folder],
    ['POST', '/api/folders', { title: folder.title, emoji: '☕', place_ids: ['pl_a'] }, folder],
    ['PATCH', '/api/folders/fd_a', { emoji: null }, folder],
    ['POST', '/api/folders/fd_a/places', { place_ids: ['pl_a'] }, folder],
    ['POST', '/api/folders/fd_a/places', { place_id: 'pl_b' }, folder],
    ['DELETE', '/api/folders/fd_a/places/pl%2Fa', undefined, folder],
    ['POST', '/api/folders/fd_a/share', undefined, share],
    ['GET', '/api/shared-folders/abcd2345?viewer_key=viewer%20a', undefined, shared],
    ['POST', '/api/shared-folders/abcd2345/import', undefined, imported],
    ['DELETE', '/api/folders/fd_a/share', undefined, folder],
    ['DELETE', '/api/folders/fd_a', undefined, { deleted: true, id: folder.id }],
  ] as const;
  let call = 0;
  const { api } = clientWith(async (url, init) => {
    const [method, path, body, response] = entries[call++]!;
    assert.equal(url, `http://127.0.0.1:8000${path}`);
    assert.equal(init.method, method);
    assert.equal(init.body, body === undefined ? undefined : JSON.stringify(body));
    assert.equal(init.headers.Authorization, 'Bearer viewer-token');
    return jsonResponse(response, method === 'POST' && path === '/api/folders' ? 201 : 200);
  });
  api.setAccessToken('viewer-token');
  assert.deepEqual(await api.listFolders(), entries[0][3]);
  assert.deepEqual(await api.getFolder('fd/a'), folder);
  assert.deepEqual(await api.createFolder({ ...entries[2][2], place_ids: [...entries[2][2].place_ids] }), folder);
  assert.deepEqual(await api.updateFolder('fd_a', { emoji: null }), folder);
  assert.deepEqual(await api.addFolderPlaces('fd_a', ['pl_a']), folder);
  assert.deepEqual(await api.addFolderPlaces('fd_a', { place_id: 'pl_b' }), folder);
  assert.deepEqual(await api.removeFolderPlace('fd_a', 'pl/a'), folder);
  assert.deepEqual(await api.shareFolder('fd_a'), share);
  assert.deepEqual(await api.getSharedFolder('abcd2345', 'viewer a'), shared);
  assert.deepEqual(await api.importSharedFolder('abcd2345'), imported);
  assert.deepEqual(await api.unshareFolder('fd_a'), folder);
  assert.deepEqual(await api.deleteFolder('fd_a'), { deleted: true, id: folder.id });
  assert.equal(call, entries.length);
});

test('updatePlace: 방문 도장 필드를 PATCH 본문에 그대로 보낸다', async () => {
  const patch = { visited: true, visit_verdict: 'love', visit_note: '라떼가 좋았어요', visited_at: null } as const;
  const { api, calls } = clientWith(jsonResponse({ id: 'pl_a', ...patch, visited_at: '2026-12-02T09:00:00+09:00' }));
  const result = await api.updatePlace('pl_a', patch);
  assert.equal(calls[0]?.init.method, 'PATCH');
  assert.equal(calls[0]?.url, 'http://127.0.0.1:8000/api/places/pl_a');
  assert.equal(calls[0]?.init.body, JSON.stringify(patch));
  assert.equal(result.visit_verdict, 'love');
  assert.equal(result.visited_at, '2026-12-02T09:00:00+09:00');
});

test('오래된 토큰의 401은 새 로그인에 전역 로그아웃을 보내지 않는다', async () => {
  let complete!: (value: { ok: boolean; status: number; headers: null; text: () => Promise<string> }) => void;
  let notified = 0;
  const api = createApiClient({ baseUrl: 'http://localhost', onUnauthorized: () => { notified += 1; }, fetchImpl: async () => new Promise((resolve) => { complete = resolve; }) });
  api.setAccessToken('old-session');
  const request = api.getMe();
  api.setAccessToken('new-session');
  complete({ ok: false, status: 401, headers: null, text: async () => JSON.stringify({ error: { code: 'unauthorized', message: 'expired' } }) });
  await assert.rejects(() => request);
  assert.equal(notified, 0);
  assert.equal(api.getAccessToken(), 'new-session');
});

test('토큰 없이 시작한 요청의 401은 로그인 뒤에도 세션을 지우지 않는다', async () => {
  let complete!: (value: { ok: boolean; status: number; headers: null; text: () => Promise<string> }) => void;
  let notified = 0;
  const api = createApiClient({ baseUrl: 'http://localhost', onUnauthorized: () => { notified += 1; }, fetchImpl: async () => new Promise((resolve) => { complete = resolve; }) });
  const request = api.meta();
  api.setAccessToken('new-session');
  complete({ ok: false, status: 401, headers: null, text: async () => '{}' });
  await assert.rejects(() => request);
  assert.equal(notified, 0);
});


test('지도 영역 개수는 현재 저장 상태와 카테고리 필터를 따라간다', async () => {
  const { api, calls } = clientWith(jsonResponse({ matched: 7, items: [], region_label: '대전' }));
  const result = await api.countPlacesInBounds({ west: 127, south: 36, east: 128, north: 37 },
    { filters: { status: 'before', category: '카페', price_filter: 'under_5000' } });
  const params = new URL(calls[0]!.url).searchParams;
  assert.equal(params.get('bbox'), '127,36,128,37');
  assert.equal(params.get('count_only'), 'true');
  assert.equal(params.get('status'), 'before');
  assert.equal(params.get('category'), '카페');
  assert.equal(params.get('price_filter'), 'under_5000');
  assert.equal(params.has('sort'), false);
  assert.equal(result.matched, 7);
});
