import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Place, PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import {
  VISIT_PHOTO_LIMIT,
  VISIT_PHOTO_NOTICES,
  VISIT_PHOTO_OPEN_DELAY_MS,
  VISIT_PHOTO_PROMPT,
  runVisitPhotoFlow,
  shouldAskVisitPhoto,
  visitPhotoCount,
  visitPhotoRoomLeft,
  withVisitPhotos,
} from './visitPhotoPrompt';
import {
  TOGETHER_SHARE_HEAD,
  TOGETHER_SHARE_NOTE,
  runTogetherShare,
  togetherShareMessage,
  togetherShareTitle,
} from './togetherShare';

/**
 * 2026-12-15 — 땅콩의 두 1탭 동작.
 *
 * 1) '다녀왔어요' 도장을 **새로 찍으면** 그 자리에서 "방문 사진을 남길까요?" 를 묻고,
 *    '사진 추가'를 고르면 앨범이 바로 열려 `kind='visit'` 사진으로 서버에 올라간다.
 *    (예전에는 지도 카드에 사진을 올릴 길이 없었고, 상세에서도 '방문 사진' 칸을 찾아야 했다.)
 * 2) '같이 가자' — 공유 링크를 받아 중간 시트 없이 공유 창을 바로 연다.
 *
 * 여기서는 react-native 없이 돌 수 있는 순수 부분(문구·판단·순서)을 검사하고, 화면이 그
 * 부분을 실제로 쓰는지는 소스로 확인한다.
 */

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const read = (relative: string) => readFileSync(join(mobileRoot, 'src', relative), 'utf8');

const photo: PlacePhoto = {
  id: 'ph_test',
  url: '/api/photos/ph_test?e=1&s=x',
  kind: 'visit',
  caption: null,
  width: 1200,
  height: 900,
  byte_size: 1234,
  created_at: '2026-12-15T10:00:00+09:00',
};

const picked: PickedPhoto = {
  base64: 'aGVsbG8=',
  mime: 'image/jpeg',
  width: 1200,
  height: 900,
  byteSize: 5,
};

const place = { id: 'p1', name: '레시피제과', visit_photos: [], visit_photo_count: 0 } as unknown as Place;

// --------------------------------------------------------------------------- //
// 1) 방문 사진: 언제 묻고, 무엇을 보여 주는가
// --------------------------------------------------------------------------- //
test('도장을 새로 찍었을 때만 방문 사진을 묻는다', () => {
  assert.equal(shouldAskVisitPhoto(true), true);
  assert.equal(shouldAskVisitPhoto(false), false);
});

test('방문 사진 문구는 제안한 그대로다', () => {
  assert.equal(VISIT_PHOTO_PROMPT.title, '방문 사진을 남길까요?');
  assert.equal(VISIT_PHOTO_PROMPT.message, '찍어 둔 사진이 있으면 지금 바로 추가할 수 있어요.');
  assert.equal(VISIT_PHOTO_PROMPT.confirmLabel, '사진 추가');
  assert.equal(VISIT_PHOTO_PROMPT.cancelLabel, '나중에');
  // 카드가 닫히는 모션 뒤에 앨범을 연다(iOS 는 Modal 위에서 present 를 거절한다).
  assert.ok(VISIT_PHOTO_OPEN_DELAY_MS >= 200 && VISIT_PHOTO_OPEN_DELAY_MS <= 600);
  assert.equal(VISIT_PHOTO_NOTICES.added, '방문 사진을 남겼어요');
});

test('방문 사진 자리는 5장까지다(서버 PHOTO_MAX_PER_PLACE와 같다)', () => {
  assert.equal(VISIT_PHOTO_LIMIT, 5);
  assert.equal(visitPhotoRoomLeft(0), true);
  assert.equal(visitPhotoRoomLeft(undefined), true);
  assert.equal(visitPhotoRoomLeft(null), true);
  assert.equal(visitPhotoRoomLeft(4), true);
  assert.equal(visitPhotoRoomLeft(5), false);
  assert.equal(visitPhotoRoomLeft(9), false);
});

test('방문 사진 장수는 서버 카운트를 먼저 믿는다', () => {
  assert.equal(visitPhotoCount({ visit_photo_count: 3, visit_photos: [photo] }), 3);
  assert.equal(visitPhotoCount({ visit_photos: [photo, photo] }), 2);
  assert.equal(visitPhotoCount({}), 0);
});

test('withVisitPhotos 는 카드·상세가 바로 새 사진을 보게 한다', () => {
  const next = withVisitPhotos(place, [photo]);
  assert.equal(next.visit_photo_count, 1);
  assert.deepEqual(next.visit_photos, [photo]);
  // 원본은 건드리지 않는다(React 상태 불변).
  assert.equal(place.visit_photo_count, 0);
});

// --------------------------------------------------------------------------- //
// 2) 방문 사진 흐름: 묻기 → 앨범 → 업로드
// --------------------------------------------------------------------------- //
test("'나중에'를 고르면 앨범을 열지 않는다", async () => {
  let pickedCalled = false;
  let uploaded = false;
  const result = await runVisitPhotoFlow({
    ask: async () => false,
    pick: async () => { pickedCalled = true; return picked; },
    upload: async () => { uploaded = true; return [photo]; },
  });
  assert.deepEqual(result, { status: 'skipped' });
  assert.equal(pickedCalled, false);
  assert.equal(uploaded, false);
});

test('앨범에서 취소하면 아무 것도 올리지 않는다', async () => {
  const result = await runVisitPhotoFlow({
    ask: async () => true,
    pick: async () => null,
    upload: async () => [photo],
  });
  assert.deepEqual(result, { status: 'skipped' });
});

test("'사진 추가'를 고르면 한 장을 kind='visit' 으로 올린다", async () => {
  const seen: PickedPhoto[] = [];
  const result = await runVisitPhotoFlow({
    ask: async () => true,
    pick: async () => picked,
    upload: async (asset) => { seen.push(asset); return [photo]; },
  });
  assert.deepEqual(result, { status: 'added', photos: [photo] });
  assert.deepEqual(seen, [picked]);
});

test('묻지 않고 바로 올리는 길도 있다(상세의 방문 사진 칸)', async () => {
  const result = await runVisitPhotoFlow({
    pick: async () => picked,
    upload: async () => [photo],
  });
  // ask 를 넘기지 않으면 묻지 않는다(버튼을 이미 눌렀으므로).
  assert.deepEqual(result, { status: 'added', photos: [photo] });
});

test('업로드가 실패하면 화면이 보여 줄 문장으로 돌려준다', async () => {
  const result = await runVisitPhotoFlow({
    ask: async () => true,
    pick: async () => picked,
    upload: async () => { throw new Error('방문 사진은 장소당 5장까지 붙일 수 있어요.'); },
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.status === 'failed' ? result.message : '', '방문 사진은 장소당 5장까지 붙일 수 있어요.');
});

test('앨범을 열다 실패해도 던지지 않는다', async () => {
  const result = await runVisitPhotoFlow({
    ask: async () => true,
    pick: async () => { throw new Error('사진첩 접근을 허용해 주셔야 사진을 붙일 수 있어요.'); },
    upload: async () => [photo],
    describeError: (error) => (error instanceof Error ? error.message : '실패'),
  });
  assert.equal(result.status, 'failed');
  assert.match(result.status === 'failed' ? result.message : '', /사진첩 접근/);
});

// --------------------------------------------------------------------------- //
// 3) '같이 가자' 문구
// --------------------------------------------------------------------------- //
test('공유 문구는 세 줄이다 — 같이 가자 / 이름·동네 / 링크', () => {
  const message = togetherShareMessage(
    { id: 'p1', name: '레시피제과', region: '대전 동구' },
    { share_url: 'https://pinmap.app/s/abc234' },
  );
  assert.equal(
    message,
    `${TOGETHER_SHARE_HEAD}\n레시피제과 · 대전 동구\n${TOGETHER_SHARE_NOTE}\nhttps://pinmap.app/s/abc234`,
  );
  // 5차 F: 링크 앞에 '땅콩에서 보낸' 한 줄이 늘고, 링크는 계속 마지막 줄이다.
  assert.equal(message.split('\n').length, 4);
});

test('동네가 없으면 이름만, 이름도 없으면 서버 이름을 쓴다', () => {
  assert.equal(
    togetherShareMessage({ id: 'p1', name: '운탄 중리점' }, { share_url: 'https://pinmap.app/s/x' }),
    `${TOGETHER_SHARE_HEAD}\n운탄 중리점\n${TOGETHER_SHARE_NOTE}\nhttps://pinmap.app/s/x`,
  );
  // 서버가 준 동네가 있으면 장소 객체보다 우선한다.
  assert.equal(
    togetherShareMessage(
      { id: 'p1', name: '옛 이름', region: '서구' },
      { share_url: 'https://pinmap.app/s/y', name: '새 이름', region: '유성구' },
    ),
    `${TOGETHER_SHARE_HEAD}\n새 이름 · 유성구\n${TOGETHER_SHARE_NOTE}\nhttps://pinmap.app/s/y`,
  );
  assert.equal(togetherShareTitle({ id: 'p1', name: '레시피제과' }), '레시피제과 같이 가자');
});

// --------------------------------------------------------------------------- //
// 4) '같이 가자' 흐름: 링크 → 공유 창
// --------------------------------------------------------------------------- //
test('링크를 받아 곧바로 공유 창을 연다(중간 시트 없음)', async () => {
  const sheets: { title: string; message: string }[] = [];
  const result = await runTogetherShare(
    { id: 'p1', name: '레시피제과', region: '대전 동구' },
    {
      ensureLink: async () => ({ share_url: 'https://pinmap.app/s/abc234', region: '대전 동구' }),
      openSheet: async (payload) => { sheets.push(payload); return { ok: true }; },
    },
  );
  assert.deepEqual(result, { status: 'shared' });
  // url 은 넘기지 않는다 — message 안의 주소가 곧 링크다(2026-12-17 카톡 중복 카드 수정).
  assert.deepEqual(sheets, [{
    title: '레시피제과 같이 가자',
    message: `${TOGETHER_SHARE_HEAD}\n레시피제과 · 대전 동구\n${TOGETHER_SHARE_NOTE}\nhttps://pinmap.app/s/abc234`,
  }]);
});

test('사용자가 공유 창을 그냥 닫으면 실패가 아니다', async () => {
  const result = await runTogetherShare(
    { id: 'p1', name: '레시피제과' },
    {
      ensureLink: async () => ({ share_url: 'https://pinmap.app/s/abc234' }),
      openSheet: async () => ({ ok: false, dismissed: true }),
    },
  );
  assert.deepEqual(result, { status: 'dismissed' });
});

test('링크를 못 받으면 공유 창을 열지 않고 안내한다', async () => {
  let opened = false;
  const result = await runTogetherShare(
    { id: 'p1', name: '레시피제과' },
    {
      ensureLink: async () => { throw new Error('서버 점검 중'); },
      openSheet: async () => { opened = true; return { ok: true }; },
      describeError: () => '지금은 공유할 수 없어요. 잠시 뒤 다시 시도해 주세요.',
    },
  );
  assert.equal(opened, false);
  assert.deepEqual(result, { status: 'failed', message: '지금은 공유할 수 없어요. 잠시 뒤 다시 시도해 주세요.' });
});

test('공유 링크가 비어 있으면 열지 않는다', async () => {
  const result = await runTogetherShare(
    { id: 'p1', name: '레시피제과' },
    { ensureLink: async () => ({ share_url: '' }), openSheet: async () => ({ ok: true }) },
  );
  assert.equal(result.status, 'failed');
});

// --------------------------------------------------------------------------- //
// 5) 화면 연결 (소스 검사)
// --------------------------------------------------------------------------- //
test('지도 카드는 도장을 찍은 뒤에만 방문 사진을 권한다', () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /shouldAskVisitPhoto\(next\)/);
  assert.match(home, /if \(stamped\) void offerVisitPhotoToCard\(stamped\);/);
  assert.match(home, /offerVisitPhoto\(api, place\.id\)/);
  assert.match(home, /withVisitPhotos\(prev, result\.photos\)/);
  assert.match(home, /VISIT_PHOTO_NOTICES\.full/);
});

test('상세 화면도 도장을 찍은 뒤 같은 카드로 묻는다', () => {
  const detail = read('screens/PlaceDetailScreen.tsx');
  assert.match(detail, /offerVisitPhotoAfterStamp/);
  assert.match(detail, /if \(stamped\) void offerVisitPhotoAfterStamp\(\);/);
  assert.match(detail, /offerVisitPhoto\(api, place\.id\)/);
  assert.match(detail, /uploadVisitPhotoFromLibrary\(api, place\.id\)/);
  assert.match(detail, /visitPhotoRoomLeft\(visitPhotos\.length\)/);
  // 상세 화면 자체는 <Modal> 이 아니고, 확인 카드는 앱 공용 오버레이 호스트(2bd11dc)가 그린다.
  assert.doesNotMatch(detail, /<Modal/);
});

test('방문 사진 업로드는 한 곳에서 kind=visit 으로 나간다', () => {
  const service = read('services/visitPhotoFlow.ts');
  assert.match(service, /kind: 'visit'/);
  assert.match(service, /requestInAppConfirm/);
  assert.match(service, /VISIT_PHOTO_OPEN_DELAY_MS/);
  assert.match(service, /runVisitPhotoFlow/);
  // 시스템 알림창은 카드 호스트가 없을 때만 쓴다(카드가 있으면 requestInAppConfirm).
  assert.match(service, /requestInAppConfirm/);
  assert.match(service, /Alert\.alert/);
});

test("'같이 가자'는 카드·상세 모두 1탭 공유로 연결된다", () => {
  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /paper-plane-outline/);
  assert.match(home, /같이 가자/);
  assert.match(home, /sharePlaceTogether\(api, place\)/);

  const detail = read('screens/PlaceDetailScreen.tsx');
  // 기존 테스트(sokpinUi20261212·phase3Ux)가 공유 버튼 라벨을 찾는다 — 2026-12-18 AI 테스터(소라)가
  // 종이비행기만으로는 못 찾았다고 해, 눈에 보이는 이름(`같이 가자`)을 붙이고 라벨도 그에 맞딘다.
  assert.match(detail, /accessibilityLabel="같이 가자 — 이곳 공유하기"/);
  assert.match(detail, />같이 가자<\/Text>/);
  assert.match(detail, /onPress=\{\(\) => void shareTogether\(\)\}/);
  // 범위 설정·링크 폐기는 길게 눌러 기존 시트에서 연다(기능을 잃지 않는다).
  assert.match(detail, /onLongPress=\{\(\) => setShareOpen\(true\)\}/);
  assert.match(detail, /SharePlaceSheet/);

  const service = read('services/togetherShare.ts');
  assert.match(service, /api\.sharePlace\(place\.id\)/);
  // 같은 링크를 `message` 와 `url` 양쪽으로 보내면 카톡이 미리보기 카드를 두 장 붙인다.
  assert.match(service, /Share\.share\(\{ title: payload\.title, message: payload\.message \}\)/);
  assert.equal(service.includes('url: payload.url'), false);
  assert.match(service, /inFlight/);
});
