import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PartyItem } from '../api/types';
import { ApiError, type ApiClient } from '../api/client';
import {
  PARTY_PHOTO_LOOKUP_LIMIT,
  partyPhotoKey,
  partyPhotoSignature,
  partyPhotoTargets,
} from './partyPhoto';
import {
  cachedPartyPhoto,
  rememberPartyPhoto,
  resetPartyPhotoCache,
  resolvePartyPhoto,
} from '../services/partyPhotos';

/**
 * 2026-12-14 "파티 UI·사진 연동 다듬기" 회귀 검사.
 *
 * 서우 님: "다듬어줘. 깔끔하고투박하지않게" — 두 가지를 숫자·구조로 잠근다.
 * 1. 지도 시트 머리말: 제목 줄에서 알약을 떼어 375pt에서도 폴더 이름이 잘리지 않는다.
 * 2. 파티 방: 남이 담은 가게도 실제 사진이 뜬다(내 장소는 즉시, 남의 곳은 이름+좌표로 찾는다).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function item(partial: Partial<PartyItem>): PartyItem {
  return {
    id: partial.id ?? 'pi_1',
    place_id: partial.place_id ?? null,
    name: partial.name ?? '성심당 본점',
    region: '대전 중구',
    address: '대전 중구 대종로 480',
    category: '맛집',
    lat: partial.lat ?? 36.3271,
    lng: partial.lng ?? 127.4272,
    note: null,
    added_by_name: '성희',
    mine: false,
    has_coords: true,
    vote_count: 1,
    voted_by_me: false,
    rank: 1,
    created_at: '2026-12-14T04:00:00Z',
  };
}

test('사진 열쇠: 내 장소는 place:, 남의 곳은 이름+좌표(소수 4자리)로 묶인다', () => {
  assert.equal(partyPhotoKey(item({ place_id: 'pl_abc' })), 'place:pl_abc');
  assert.equal(
    partyPhotoKey(item({ name: '  성심당   본점 ', lat: 36.32712345, lng: 127.42729876 })),
    'geo:성심당 본점@36.3271,127.4273',
  );
  // 좌표가 조금 흔들려도(같은 소수 4자리 칸 = 약 11m) 같은 가게는 같은 열쇠 — 다시 묻지 않는다.
  assert.equal(
    partyPhotoKey(item({ name: '성심당 본점', lat: 36.327101, lng: 127.427201 })),
    partyPhotoKey(item({ name: '성심당 본점', lat: 36.327149, lng: 127.427249 })),
  );
  // 좌표도 id 도 없으면 찾을 방법이 없다.
  assert.equal(partyPhotoKey({ ...item({ name: '이름만 있는 곳' }), place_id: null, lat: null, lng: null }), null);
});

test('사진을 찾을 후보: 내 사진이 있는 줄은 빼고, 남의 곳은 앞 12곳만 묻는다', () => {
  const items = [
    item({ id: 'a', place_id: 'pl_1', name: '내 가게' }),
    item({ id: 'b', name: '남의 가게 1' }),
    item({ id: 'c', name: '남의 가게 1' }), // 같은 가게가 두 줄이면 한 번만
    ...Array.from({ length: 20 }, (_, index) => item({ id: `g${index}`, name: `남의 가게 ${index + 2}` })),
  ];
  const targets = partyPhotoTargets(items, { hasPhoto: new Set(['pl_1']) });
  assert.equal(targets[0]?.key, 'geo:남의 가게 1@36.3271,127.4272');
  assert.equal(targets.filter((target) => target.kind === 'geo').length, PARTY_PHOTO_LOOKUP_LIMIT);
  assert.equal(new Set(targets.map((target) => target.key)).size, targets.length);
  // 사진이 이미 있는 내 장소는 묻지 않는다.
  assert.equal(targets.some((target) => target.kind === 'place'), false);
  // 내 장소라도 사진을 모르면 한 묶음 요청 대상으로 남는다.
  const withMine = partyPhotoTargets([item({ place_id: 'pl_2' })]);
  assert.deepEqual(withMine.map((target) => target.kind), ['place']);
  // 좌표 없는 남의 후보는 이름만으로 찾지 않는다(지도 이름표 조회는 좌표가 필요하다).
  const noCoords = partyPhotoTargets([{ ...item({ name: '좌표 없음' }), lat: null, lng: null }]);
  assert.equal(noCoords.length, 0);
});

test('사진 지문: 후보가 그대로면 ❤️ 한 번에 다시 묻지 않는다', () => {
  const items = [item({ id: 'a', place_id: 'pl_1' }), item({ id: 'b', name: '남의 가게' })];
  const first = partyPhotoSignature(partyPhotoTargets(items));
  // 득표만 바뀐 같은 목록.
  const voted = items.map((entry) => ({ ...entry, vote_count: entry.vote_count + 1 }));
  assert.equal(partyPhotoSignature(partyPhotoTargets(voted)), first);
  // 새 가게가 들어오면 지문이 달라진다.
  assert.notEqual(partyPhotoSignature(partyPhotoTargets([...items, item({ id: 'c', name: '새 가게' })])), first);
});

test('사진 캐시: 찾은 사진은 다시 묻지 않고, 없는 곳은 10분만 기억한다', () => {
  resetPartyPhotoCache();
  assert.equal(cachedPartyPhoto('geo:x'), undefined);
  rememberPartyPhoto('geo:x', 'https://example.com/a.jpg');
  assert.equal(cachedPartyPhoto('geo:x'), 'https://example.com/a.jpg');
  rememberPartyPhoto('geo:y', null);
  assert.equal(cachedPartyPhoto('geo:y'), null);
  resetPartyPhotoCache();
  assert.equal(cachedPartyPhoto('geo:x'), undefined);
  assert.equal(cachedPartyPhoto('geo:y'), undefined);
});

test('남의 가게 사진: 이름이 같을 때만 붙이고, 한도(429)는 "사진 없음"으로 기억하지 않는다', async () => {
  const target = {
    kind: 'geo' as const,
    key: 'geo:성심당 본점@36.3271,127.4272',
    name: '성심당 본점',
    lat: 36.3271,
    lng: 127.4272,
  };
  const fake = (result: () => Promise<unknown>) => ({
    baseUrl: 'https://api.test',
    getMapSymbol: result,
  }) as unknown as ApiClient;

  resetPartyPhotoCache();
  const hit = await resolvePartyPhoto(fake(async () => ({
    place: { name: '성심당 본점' }, saved: null, photo_path: '/venue-photos/naver-1', attribution: null,
  })), target);
  // 서버 사진 경로는 그림 경로(`/image?w=`)로 바뀌고, 다시 물을 때는 캐시로 답한다.
  assert.equal(hit, 'https://api.test/venue-photos/naver-1/image?w=160');
  assert.equal(cachedPartyPhoto(target.key), hit);

  resetPartyPhotoCache();
  const wrong = await resolvePartyPhoto(fake(async () => ({
    place: { name: '다른 가게' }, saved: null, photo_path: '/venue-photos/naver-2', attribution: null,
  })), target);
  assert.equal(wrong, null);
  assert.equal(cachedPartyPhoto(target.key), null, '이름이 다르면 사진 없음으로 남는다');

  resetPartyPhotoCache();
  const limited = await resolvePartyPhoto(fake(async () => {
    throw new ApiError('한도', { status: 429, code: 'rate_limited', retryAfterSec: 12 });
  }), target);
  assert.equal(limited, null);
  assert.equal(cachedPartyPhoto(target.key), undefined, '잠시 뒤 다시 물어볼 수 있어야 한다');
});

test('지도 시트 머리말: 제목 줄은 점·이름·개수·····✕ 만, 알약은 둘째 줄이다', () => {
  const header = read('components/SsokSheetHeader.tsx');
  // 둘째 줄(부제 + footer)을 그리고, 첫 줄에는 footer 를 넣지 않는다.
  assert.match(header, /subtitle \|\| footer \? \(/);
  assert.match(header, /styles\.subRow/);
  const rowStart = header.indexOf('<View style={styles.row}>');
  const secondLine = header.indexOf('subtitle || footer');
  const footerSlot = header.indexOf('{footer ?? null}');
  assert.ok(rowStart > 0 && secondLine > rowStart, '둘째 줄 머리말을 찾지 못했다');
  assert.ok(footerSlot > secondLine, '알약이 둘째 줄 뒤에 있어야 한다');
  assert.equal(/footer/.test(header.slice(rowStart, secondLine)), false, '알약이 제목 줄에 남아 있다');
  // 부제는 말줄임, 알약은 오른쪽.
  assert.match(header, /subtitle: \{ flex: 1,/);
  assert.match(header, /subRow: \{ flexDirection: 'row', alignItems: 'center', gap: spacing\.sm, minHeight: 32/);
});

test('파티 방: 사진은 내 장소 즉시 → 남의 곳은 한 요청/이름+좌표로 채운다', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  // 내 장소 사진이 있으면 그것부터.
  assert.match(room, /const ownPhoto = primaryPhoto\(own\?\.photos\)/);
  // 내 장소인데 사진이 없으면 venue-bundles 한 요청으로 미리 받는다.
  assert.match(room, /prewarmVenueBundles\(api, placeTargets\.map\(\(target\) => target\.placeId\)\)/);
  assert.match(room, /setTimeout\(readCache, 1800\)/);
  // 남의 곳은 이름+좌표로 찾는다(두 줄씩, 후보 상한은 util 이 정한다).
  assert.match(room, /resolvePartyPhoto\(api, target\)/);
  // 못 찾으면 카테고리 아이콘 — 목록은 그대로 뜬다.
  assert.match(room, /categoryIcon\(item\.category\)/);
  // ❤️ 한 번에 사진 요청이 다시 나가지 않는다(지문 의존).
  assert.match(room, /\}, \[api, photoSignature\]\);/);
});

test('파티 방 머리말: `초대` 글자가 절대 잘리지 않는다(폭 고정 + 말줄임 금지)', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  assert.match(room, /sharePill: \{[\s\S]{0,400}flexShrink: 0/);
  assert.match(room, /sharePill: \{[\s\S]{0,200}minWidth: 62/);
  assert.match(room, /<Text kind="tight" style=\{styles\.sharePillText\} numberOfLines=\{1\}>초대<\/Text>/);
  // 채움은 하단 `동선 짜기` 하나 — 초대는 흰 알약 + 헤어라인.
  assert.match(room, /sharePill: \{[\s\S]{0,400}backgroundColor: colors\.surface,[\s\S]{0,120}borderColor: colors\.lineStrong/);
});

test('파티 목록·담기 시트: 무거운 검은 버튼을 몰지 않고 여백·모서리를 고른다', () => {
  const list = read('screens/PartyListScreen.tsx');
  // 하단은 한 줄에 두 버튼(채움 하나 + 회색 하나).
  assert.match(list, /footer: \{\s*flexDirection: 'row'/);
  assert.match(list, /footerSlot: \{ flex: 1 \}/);
  assert.match(list, /variant="secondary"/);
  // 새 파티는 이름 한 칸 + `만들기` 한 버튼 — 취소·만들기 두 줄 버튼을 걷어냈다.
  assert.match(list, /composerHead/);
  assert.match(list, /size="sm"/);
  assert.equal(list.includes('label="취소"'), false);
  // 카드: 회색 면 + 큰 모서리 + 56pt 사진(테두리로 상자를 치지 않는다).
  assert.match(list, /card: \{[\s\S]{0,200}backgroundColor: colors\.card/);
  assert.match(list, /cover: \{ width: 56, height: 56/);
  assert.equal(/borderWidth/.test(list.slice(list.indexOf('card: {'), list.indexOf('cover:'))), false);

  const sheet = read('components/PartyAddSheet.tsx');
  // 시트 손잡이 + 진행 표시는 버튼 하나로만(스피너 줄을 겹치지 않는다).
  assert.match(sheet, /styles\.handle/);
  assert.equal(sheet.includes('ActivityIndicator'), false);
  // 고른 줄은 앰버 면, 체크는 동그란 토글.
  assert.match(sheet, /rowOn: \{ backgroundColor: colors\.peanutSoft \}/);
  assert.match(sheet, /checkOn: \{ backgroundColor: colors\.primary, borderColor: colors\.primary \}/);
});

test('다듬은 화면도 디자인 토큰만 쓴다(색 하드코딩 없음)', () => {
  for (const file of [
    'screens/HomeScreen.tsx',
    'screens/PartyListScreen.tsx',
    'screens/PartyRoomScreen.tsx',
    'components/PartyAddSheet.tsx',
    'components/SsokSheetHeader.tsx',
  ]) {
    const source = read(file);
    assert.doesNotMatch(source, /#[0-9A-Fa-f]{6}\b/, `${file}: 색을 직접 적었다`);
  }
});
