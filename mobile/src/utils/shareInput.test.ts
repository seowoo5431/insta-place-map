import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analysisReceivedTime,
  buildPlacePayload,
  clampTags,
  describeShareSource,
  detectSourcePlatform,
  draftFormChanged,
  extractFirstUrl,
  formatMenuLines,
  formatPrice,
  formValuesFromDraft,
  isInstagramUrl,
  isNameConfirmed,
  recoverySearchQuery,
  needsCaptionForExtract,
  normalizeShareUrl,
  parseMenuLines,
  pricedVenueMenus,
  parseShareDeepLink,
  parseSharedIntent,
  publicShareTitle,
  supportedShareLinks,
  stripUrls,
  type DraftFormValues,
} from './shareInput';
import type { DraftPlace } from '../api/types';

test('분석 결과함은 공개 게시물 제목과 플랫폼 기본 제목을 구분한다', () => {
  assert.equal(publicShareTitle(' 주말에 가본  빵집 | Instagram '), '주말에 가본 빵집');
  assert.equal(publicShareTitle('YouTube'), undefined);
  assert.equal(publicShareTitle('인스타그램 사진 및 동영상'), undefined);
  assert.equal(publicShareTitle(null), undefined);
});

test('제목이 없는 공유도 받은 날짜와 시각으로 구분한다', () => {
  const now = new Date(2026, 11, 5, 21);
  assert.equal(analysisReceivedTime(new Date(2026, 11, 5, 19, 23).getTime(), now), '오늘 오후 7:23');
  assert.equal(analysisReceivedTime(new Date(2026, 11, 4, 9, 5).getTime(), now), '어제 오전 9:05');
  assert.equal(analysisReceivedTime(new Date(2026, 10, 30, 9, 5).getTime(), now), '11월 30일 오전 9:05');
  assert.equal(analysisReceivedTime(0, now), undefined);
});

test('틱톡 영상·사진·단축 링크와 주요 공개 링크를 인식한다', () => {
  assert.equal(normalizeShareUrl('https://m.tiktok.com/@tester/video/123456?share_app_id=1'), 'https://www.tiktok.com/@tester/video/123456');
  assert.equal(normalizeShareUrl('https://www.tiktok.com/@tester/photo/123456?utm_source=share'), 'https://www.tiktok.com/@tester/photo/123456');
  assert.equal(detectSourcePlatform('https://vm.tiktok.com/ZTest/'), 'tiktok');
  assert.equal(detectSourcePlatform('https://fb.watch/Test/'), 'facebook');
  assert.equal(detectSourcePlatform('https://threads.com/@tester/post/123'), 'threads');
  assert.equal(detectSourcePlatform('https://twitter.com/tester/status/123'), 'x');
  assert.equal(detectSourcePlatform('https://maps.app.goo.gl/Test'), 'google_map');
  assert.equal(detectSourcePlatform('https://www.google.com/maps/place/Test'), 'google_map');
  assert.equal(detectSourcePlatform('https://www.google.com/search?q=maps'), 'web');
});

test('공유 링크 선택 목록은 추적값만 다른 링크를 합치고 다른 게시물은 유지한다', () => {
  const video = 'https://www.tiktok.com/@tester/video/123456';
  const photo = 'https://www.tiktok.com/@tester/photo/456789';
  assert.deepEqual(supportedShareLinks(`${video}?utm_source=share ${video} ${photo}`), [video, photo]);
});

test('normalizeShareUrl: 인스타 추적 파라미터와 호스트를 정규화한다', () => {
  assert.equal(
    normalizeShareUrl('https://www.instagram.com/reel/ABC123/?igsh=xyz&utm_source=ig_web_copy_link'),
    'https://www.instagram.com/reel/ABC123/',
  );
  assert.equal(normalizeShareUrl('https://m.instagram.com/reels/ABC123'), 'https://www.instagram.com/reel/ABC123/');
  assert.equal(normalizeShareUrl('http://instagr.am/p/XYZ/'), 'https://www.instagram.com/p/XYZ/');
  assert.equal(normalizeShareUrl('instagram.com/p/abc'), 'https://www.instagram.com/p/abc/');
  assert.equal(normalizeShareUrl('  '), '');
});

test('normalizeShareUrl: 인스타가 아닌 링크도 추적 파라미터를 지운다', () => {
  assert.equal(
    normalizeShareUrl('https://example.com/article?utm_source=kakao&id=9'),
    'https://example.com/article?id=9',
  );
  assert.equal(normalizeShareUrl('https://map.kakao.com/link/map/123'), 'https://map.kakao.com/link/map/123');
});

test('normalizeShareUrl: 유튜브·블로그·지도 링크를 출처별 표기로 모은다', () => {
  assert.equal(
    normalizeShareUrl('https://youtu.be/dQw4w9WgXcQ?si=trace'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  );
  assert.equal(
    normalizeShareUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  );
  assert.equal(
    normalizeShareUrl('https://m.blog.naver.com/onyou/2233445?Redirect=Log&logNo=2233445&utm_source=kakao'),
    'https://blog.naver.com/onyou/2233445',
  );
  assert.equal(normalizeShareUrl('https://place.map.kakao.com/12345678?utm_source=share'), 'https://place.map.kakao.com/12345678');
  assert.equal(
    normalizeShareUrl('https://map.naver.com/p/entry/place/5555?lng=127.0&lat=37.5'),
    'https://map.naver.com/p/entry/place/5555?lat=37.5&lng=127.0',
  );
});

test('공유 링크의 잘못된 인코딩을 유지하고 정상 추적 키만 제거한다', () => {
  const input = 'https://example.com/place?%ZZ=1&utm_source=share';
  assert.equal(parseSharedIntent({ text: input }).url, 'https://example.com/place?%ZZ=1');
});

test('카카오맵 단축 링크를 분류하고 본문에서는 플랫폼 링크를 우선한다', () => {
  assert.equal(detectSourcePlatform('https://kko.to/Example'), 'kakao_map');
  const text = 'https://example.com/footer 릴스 https://www.instagram.com/reel/ABC/';
  assert.equal(parseSharedIntent({ text }).url, 'https://www.instagram.com/reel/ABC/');
  assert.equal(parseSharedIntent({ text, webUrl: 'https://example.com/explicit' }).url, 'https://example.com/explicit');
  assert.equal(parseSharedIntent({ text, webUrl: 'https://example.com/footer', preferPlatformLink: true }).url,
    'https://www.instagram.com/reel/ABC/');
});

test('detectSourcePlatform: 인스타·유튜브·블로그·지도·틱톡·웹을 구분한다', () => {
  assert.equal(detectSourcePlatform('https://www.instagram.com/reel/ABC/'), 'instagram');
  assert.equal(detectSourcePlatform('https://youtube.com/shorts/abc123XYZ'), 'youtube');
  assert.equal(detectSourcePlatform('https://m.blog.naver.com/onyou/2233445'), 'naver_blog');
  assert.equal(detectSourcePlatform('https://place.map.kakao.com/123'), 'kakao_map');
  assert.equal(detectSourcePlatform('https://map.naver.com/p/entry/place/5555'), 'naver_map');
  assert.equal(detectSourcePlatform('https://vm.tiktok.com/ZMabc/'), 'tiktok');
  assert.equal(detectSourcePlatform('https://example.com/a'), 'web');
  assert.equal(detectSourcePlatform(null), 'none');
});

test('isInstagramUrl: 인스타 호스트만 true', () => {
  assert.equal(isInstagramUrl('https://www.instagram.com/p/abc/'), true);
  assert.equal(isInstagramUrl('https://m.instagram.com/p/abc/'), true);
  assert.equal(isInstagramUrl('https://notinstagram.com/p/abc/'), false);
  assert.equal(isInstagramUrl(null), false);
});

test('parseSharedIntent: iOS 처럼 캡션과 링크가 함께 와도 나눠 담는다', () => {
  const payload = parseSharedIntent({
    text: '성수동 카페 어니언\nhttps://www.instagram.com/reel/XYZ/?igsh=abc',
    webUrl: 'https://www.instagram.com/reel/XYZ/?igsh=abc',
  });
  assert.equal(payload.url, 'https://www.instagram.com/reel/XYZ/');
  assert.equal(payload.caption, '성수동 카페 어니언');
  assert.equal(payload.source, 'instagram');
  assert.equal(payload.isInstagram, true);
  assert.equal(payload.hasCaption, true);
  assert.equal(payload.platform, 'instagram');
  assert.equal(describeShareSource(payload), '인스타그램 링크');
});

test('공유 본문이 없으면 제목을 장소 분석에 사용한다', () => {
  const url = 'https://www.tiktok.com/@foo/video/123';
  assert.equal(parseSharedIntent({ text: url, meta: { title: '성수동 어니언' } }).caption, '성수동 어니언');
  assert.equal(parseSharedIntent({ text: `성수동 어니언\n${url}`, meta: { title: 'TikTok' } }).caption, '성수동 어니언');
});

test('parseSharedIntent: 유튜브·블로그·지도 공유도 출처를 함께 담는다', () => {
  const youtube = parseSharedIntent({ webUrl: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(youtube.platform, 'youtube');
  assert.equal(youtube.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(describeShareSource(youtube), '유튜브 링크');

  const blog = parseSharedIntent({ text: '연남동 카페 노티드\nhttps://m.blog.naver.com/onyou/2233445?logNo=2233445' });
  assert.equal(blog.platform, 'naver_blog');
  assert.equal(blog.url, 'https://blog.naver.com/onyou/2233445');
  assert.equal(blog.caption, '연남동 카페 노티드');

  const map = parseSharedIntent({ webUrl: 'https://map.naver.com/p/entry/place/5555' });
  assert.equal(map.platform, 'naver_map');
  assert.equal(describeShareSource(map), '네이버 지도 링크');
});

test('parseSharedIntent: 안드로이드처럼 텍스트 한 덩어리에 URL 만 있어도 찾는다', () => {
  const payload = parseSharedIntent({
    text: 'https://www.instagram.com/p/AbC-123/?igsh=MTE',
  });
  assert.equal(payload.url, 'https://www.instagram.com/p/AbC-123/');
  assert.equal(payload.caption, '');
  assert.equal(payload.hasCaption, false);
  assert.equal(payload.source, 'instagram');
});

test('parseSharedIntent: 링크 없는 텍스트·빈 공유', () => {
  const textOnly = parseSharedIntent({ text: '성수동 어니언 성수 팡도르 7000원' });
  assert.equal(textOnly.url, null);
  assert.equal(textOnly.source, 'text');
  assert.equal(describeShareSource(textOnly), '공유한 텍스트');

  const empty = parseSharedIntent({ text: '   ', webUrl: null });
  assert.equal(empty.source, 'empty');
  assert.equal(empty.hasCaption, false);
  assert.equal(describeShareSource(empty), '공유한 내용 없음');
});

test('extractFirstUrl·stripUrls: 문장 속 링크를 걷어낸다', () => {
  const text = '핀맵 저장! https://www.instagram.com/reel/ABC/?igsh=x 확인해 주세요.';
  assert.equal(extractFirstUrl(text), 'https://www.instagram.com/reel/ABC/?igsh=x');
  assert.equal(stripUrls(text), '핀맵 저장! 확인해 주세요.');
  assert.equal(stripUrls('링크만 https://a.com/b'), '링크만');
});

test('parseMenuLines: "이름 7,000원" 한 줄에 하나', () => {
  const menus = parseMenuLines('팡도르 7,000원\n아메리카노 - 6,000원\n크림라떼\n- 시그니처 세트 12,000원');
  assert.deepEqual(menus, [
    { name: '팡도르', price: 7000 },
    { name: '아메리카노', price: 6000 },
    { name: '크림라떼', price: null },
    { name: '시그니처 세트', price: 12000 },
  ]);
  assert.equal(formatMenuLines(menus), '팡도르 7,000원\n아메리카노 6,000원\n크림라떼\n시그니처 세트 12,000원');
});

test('parseMenuLines: 최대 5개까지만 저장한다', () => {
  const menus = parseMenuLines('1 1,000원\n2 1,000원\n3 1,000원\n4 1,000원\n5 1,000원\n6 1,000원');
  assert.equal(menus.length, 5);
});

test('장소 화면에는 가격이 하나로 확인된 메뉴만 원래 순서대로 표시한다', () => {
  assert.deepEqual(pricedVenueMenus([
    { name: ' 대표 메뉴 ', price: 7000 }, { name: ' 국밥 ', price: 7500 },
    { name: '국밥', price: 7500 }, { name: '김치 국밥', price: 8000 },
    { name: '김치국밥', price: 8500 }, { name: '막걸리', price: null },
    { name: '계란', price: 100.5 }, { name: '비빔밥', price: 9000 },
  ]), [{ name: '국밥', price: 7500 }, { name: '비빔밥', price: 9000 }]);
});

test('formatPrice: 천 단위 구분', () => {
  assert.equal(formatPrice(7000), '7,000원');
  assert.equal(formatPrice(null), '');
  assert.equal(formatPrice(0), '0원');
});

test('clampTags: 자유 태그 — 중복·긴 값만 걷어내고 8개까지 남긴다', () => {
  // 사전(vocab)에 없는 말도 이제 저장한다(Central Save).
  assert.deepEqual(clampTags(['데이트', '데이트', '#없는태그', '분위기'], ['데이트', '분위기', '커피']), [
    '데이트',
    '없는태그',
    '분위기',
  ]);
  assert.deepEqual(clampTags(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(clampTags(['이 태그는 열두 자를 넘는 문장입니다']), []);
});

test('buildPlacePayload: 폼 값 → 저장 본문', () => {
  const values: DraftFormValues = {
    name: '  어니언 성수 ',
    region: '성수동',
    address: '',
    category: '카페',
    subCategory: '',
    summary: '오래된 공장을 고친 카페',
    note: '',
    station: '2호선 성수역 3번 출구',
    menusText: '팡도르 7,000원',
    tags: ['데이트', '분위기'],
    latText: '37.5445',
    lngText: '127.0557',
    coordAccuracy: null,
  };
  const result = buildPlacePayload(values, { sourceUrl: 'https://www.instagram.com/p/ABC/', sourceText: '📍성수동 어니언' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.payload.name, '어니언 성수');
  assert.equal(result.payload.address, null);
  assert.equal(result.payload.category, '카페');
  assert.deepEqual(result.payload.menus, [{ name: '팡도르', price: 7000 }]);
  assert.equal(result.payload.coord_accuracy, 'manual');
  assert.equal(result.payload.lat, 37.5445);
  assert.equal(result.payload.source_url, 'https://www.instagram.com/p/ABC/');
  assert.equal(result.payload.source_platform, null);
});

test('buildPlacePayload: 출처 플랫폼을 저장 본문에 담는다', () => {
  const values: DraftFormValues = {
    name: '어니언 성수',
    region: '성수동',
    address: '',
    category: '카페',
    subCategory: '',
    summary: '',
    note: '',
    station: '',
    menusText: '',
    tags: [],
    latText: '',
    lngText: '',
    coordAccuracy: null,
  };
  const youtube = buildPlacePayload(values, { sourceUrl: 'https://youtu.be/x', sourcePlatform: 'youtube' });
  assert.equal(youtube.ok, true);
  if (!youtube.ok) return;
  assert.equal(youtube.payload.source_platform, 'youtube');

  const textOnly = buildPlacePayload(values, { sourcePlatform: 'none' });
  assert.equal(textOnly.ok, true);
  if (!textOnly.ok) return;
  assert.equal(textOnly.payload.source_platform, null);
});

test('buildPlacePayload: 좌표가 없으면 null 로 저장한다', () => {
  const result = buildPlacePayload({
    name: '이름만 있는 곳',
    region: '',
    address: '',
    category: '기타',
    subCategory: '',
    summary: '',
    note: '',
    station: '',
    menusText: '',
    tags: [],
    latText: '',
    lngText: '',
    coordAccuracy: null,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.payload.lat, null);
  assert.equal(result.payload.lng, null);
  assert.equal(result.payload.coord_accuracy, null);
});

test('buildPlacePayload: 이름·좌표 오류를 잡는다', () => {
  const base: DraftFormValues = {
    name: '   ',
    region: '',
    address: '',
    category: '기타',
    subCategory: '',
    summary: '',
    note: '',
    station: '',
    menusText: '',
    tags: [],
    latText: '',
    lngText: '',
    coordAccuracy: null,
  };
  const noName = buildPlacePayload(base);
  assert.equal(noName.ok, false);
  if (noName.ok) return;
  assert.equal(noName.errors.name, '가게명을 입력해 주세요.');

  const halfCoord = buildPlacePayload({ ...base, name: '어니언', latText: '37.5' });
  assert.equal(halfCoord.ok, false);
  if (halfCoord.ok) return;
  assert.ok(halfCoord.errors.coords);

  const badCoord = buildPlacePayload({ ...base, name: '어니언', latText: '200', lngText: '127' });
  assert.equal(badCoord.ok, false);
});

test('formValuesFromDraft: 서버 초안을 폼 상태로', () => {
  const draft: DraftPlace = {
    name: '어니언 성수',
    region: '성수동',
    category: '카페',
    category_detail: '베이커리',
    menus: [{ name: '팡도르', price: 7000 }],
    tags: ['데이트'],
    lat: 37.5445,
    lng: 127.0557,
    coord_accuracy: 'approx',
    summary: '공장을 고친 카페',
  };
  const values = formValuesFromDraft(draft);
  assert.equal(values.name, '어니언 성수');
  assert.equal(values.menusText, '팡도르 7,000원');
  assert.equal(values.latText, '37.5445');
  assert.equal(values.coordAccuracy, 'approx');
  assert.deepEqual(values.tags, ['데이트']);
  // 세부 업종은 초안의 `category_detail` → 저장 페이로드의 `sub_category`로 이어진다(F3).
  assert.equal(values.subCategory, '베이커리');
  const built = buildPlacePayload(values, { subCategory: values.subCategory });
  assert.equal(built.ok, true);
  if (built.ok) assert.equal(built.payload.sub_category, '베이커리');

  const empty = formValuesFromDraft(null);
  assert.equal(empty.name, '');
  assert.equal(empty.category, '기타');
  assert.equal(empty.subCategory, '');
  assert.equal(empty.coordAccuracy, null);
});

test('draftFormChanged: 초안에서 고친 값만 폐기 확인 대상으로 본다', () => {
  const draft: DraftPlace = {
    name: '어니언 성수',
    region: '성수동',
    category: '카페',
    category_detail: '베이커리',
    tags: ['데이트', '커피'],
    lat: 37.5445,
    lng: 127.0557,
    coord_accuracy: 'approx',
  };
  const baseline = formValuesFromDraft(draft);
  const values = formValuesFromDraft(draft);

  assert.equal(draftFormChanged(baseline, values), false);
  // 앞뒤 공백만 다른 경우는 고친 것으로 보지 않는다.
  assert.equal(draftFormChanged(baseline, { ...values, name: ` ${values.name} ` }), false);
  // 초안이 없으면(직접 입력) 비교 대상이 없다.
  assert.equal(draftFormChanged(null, values), false);

  assert.equal(draftFormChanged(baseline, { ...values, name: '어니언 성수 본점' }), true);
  assert.equal(draftFormChanged(baseline, { ...values, tags: ['데이트', '커피', '루프탑'] }), true);
  assert.equal(draftFormChanged(baseline, { ...values, latText: '37.55', lngText: '127.06', coordAccuracy: 'manual' }), true);
  assert.equal(draftFormChanged(baseline, { ...values, category: '맛집' }), true);
  assert.equal(draftFormChanged(baseline, { ...values, subCategory: '브런치' }), true);
});

test('parseShareDeepLink: pinmap://share 딥링크를 읽는다', () => {
  const link = parseShareDeepLink(
    'pinmap://share?url=https%3A%2F%2Fwww.instagram.com%2Fp%2FAbC%2F%3Figsh%3D1&text=%EC%84%B1%EC%88%98%EB%8F%99',
  );
  assert.ok(link);
  assert.equal(link?.url, 'https://www.instagram.com/p/AbC/?igsh=1');
  assert.equal(link?.text, '성수동');
  assert.equal(parseShareDeepLink('https://example.com/?url=x'), null);
  assert.equal(parseShareDeepLink('pinmap://share'), null);
});

test('needsCaptionForExtract: 부분 성공·캡션 요청·경고 없음을 구분한다', () => {
  // 로그인 벽 경고가 있으면 초안이 나와도 캡션 카드를 띄운다.
  assert.equal(
    needsCaptionForExtract({
      seek_text: false,
      warnings: ['인스타그램이 로그인 벽으로 응답해 캡션을 읽지 못했어요. 캡션을 붙여넣으면 정확도가 크게 올라가요.'],
    }),
    true,
  );
  assert.equal(needsCaptionForExtract({ seek_text: true, warnings: [] }), true);
  assert.equal(needsCaptionForExtract({ seek_text: false, warnings: ['지역을 찾지 못했어요.'] }), false);
  assert.equal(needsCaptionForExtract(null), false);
});

type NameInput = NonNullable<Parameters<typeof isNameConfirmed>[0]>;

test('이름이 확실하지 않으면 검색어로 쓰지 않고 주소를 쓴다', () => {
  const extract = {
    draft: { name: '진짜 맛있었어요', address: '서울 성동구 성수이로14길 14 2층', region: '성수동' },
    signals: { name_source: 'first_line', multiple_addresses: false, location_review_reason: null },
    needs_review: ['name'],
  } as unknown as NameInput;
  assert.equal(isNameConfirmed(extract), false);
  assert.equal(recoverySearchQuery(extract as never), '서울 성동구 성수이로14길 14 2층');
});

test('주소로 찾은 상호도 이름 후보가 남아 있으면 확정으로 보지 않는다', () => {
  const extract = {
    draft: { name: '성수연방', address: '서울 성동구 성수이로14길 14', region: '성수동' },
    signals: { name_source: 'address_search', multiple_addresses: false, location_review_reason: null },
    needs_review: ['name'],
  } as unknown as NameInput;
  assert.equal(isNameConfirmed(extract), false);
  assert.equal(recoverySearchQuery(extract as never), '서울 성동구 성수이로14길 14');
});

test('마커·라벨로 읽은 이름은 확정으로 보고 이름으로 검색한다', () => {
  const extract = {
    draft: { name: '안씨토스트', address: '인천 서구 가좌2동 30-48', region: null },
    signals: { name_source: 'label', multiple_addresses: false, location_review_reason: null },
    needs_review: ['region'],
  } as unknown as NameInput;
  assert.equal(isNameConfirmed(extract), true);
  assert.equal([(extract as NameInput).draft.name, (extract as NameInput).draft.region].filter(Boolean).join(' '), '안씨토스트');
});

test('이름 미확인은 확정이 아니다', () => {
  const extract = {
    draft: { name: '이름 미확인', address: '성수이로 78', region: null },
    signals: { name_source: 'fallback', multiple_addresses: false, location_review_reason: null },
    needs_review: ['name'],
  } as unknown as NameInput;
  assert.equal(isNameConfirmed(extract), false);
  assert.equal(recoverySearchQuery(extract as never), '성수이로 78');
});
