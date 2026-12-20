import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PartyItem } from '../api/types';
import type { PartyRoomItem } from './partySimple';
import {
  PARTY_ROUTE_LIMIT,
  canPlanPartyRoute,
  mergePartyItems,
  normalizePartyCodeInput,
  normalizePartyItems,
  optimisticVote,
  partyCountsLabel,
  partyInviteText,
  partyItemMeta,
  partyItemNames,
  partyLeaveLabel,
  partyMembersLabel,
  partyRoutePlaces,
  partyRouteSkipped,
  partyRouteTitle,
  partyRoomHint,
  partyVoteLabel,
  pendingPartyItem,
  rankedPartyItems,
} from './partySimple';

/**
 * 2026-12-14 파티(단순·깔끔) 단위 검사.
 *
 * 서우 님 기준: "기능은 있되 단순하고 깔끔, 빠르게 기능, 한눈에 사용". 그래서 예전 파티 화면의
 * 부가기능(캘린더·방장 설정·투두)은 없고, 아래 네 가지만 소스로 잠근다.
 * 1) 목록 → 방 → 담기 → 동선 (한눈에 이어지는 4단계)
 * 2) ❤️ 투표는 **누르는 즉시** 화면에 반영된다(낙관적 UI)
 * 3) 담기는 이미 받아 둔 내 장소에서 고르고, 올리는 순간 목록에 먼저 붙는다
 * 4) `이걸로 동선 짜기`는 기존 `RouteScreen`으로 바로 넘긴다
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));
const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');

function item(overrides: Partial<PartyItem> & { id: string }): PartyItem {
  return {
    place_id: null,
    name: '가게',
    region: '대전',
    address: null,
    category: '맛집',
    lat: 36.35,
    lng: 127.38,
    note: null,
    added_by_name: '서우',
    mine: false,
    has_coords: true,
    vote_count: 0,
    voted_by_me: false,
    rank: 0,
    created_at: '2026-12-14T03:00:00Z',
    ...overrides,
  };
}

test('카드·머리말 숫자는 `3명 · 5곳` 한 줄로 읽힌다', () => {
  assert.equal(partyCountsLabel(3, 5), '3명 · 5곳');
  assert.equal(partyCountsLabel(0, 0), '1명 · 0곳'); // 명수는 1 아래로 내려가지 않는다
  assert.equal(partyMembersLabel([{ name: '서우' }, { name: '성희' }], 2, 4), '서우, 성희 · 2명 · 4곳');
  assert.equal(
    partyMembersLabel([{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }], 4, 1),
    'A, B, C 외 1명 · 4명 · 1곳',
  );
  assert.equal(partyRoomHint({ member_count: 2, place_count: 0 }).startsWith('아직 담긴 곳이 없어요'), true);
  assert.match(partyRoomHint({ member_count: 2, place_count: 3 }), /2명/);
});

test('초대 코드는 링크·대문자·공백·PN- 접두사를 모두 받는다', () => {
  assert.equal(normalizePartyCodeInput('k7m2q9'), 'k7m2q9');
  assert.equal(normalizePartyCodeInput('  K7M2Q9 '), 'k7m2q9');
  assert.equal(normalizePartyCodeInput('PN-K7M2Q9'), 'k7m2q9');
  assert.equal(normalizePartyCodeInput('pinmap://party/k7m2q9'), 'k7m2q9');
  assert.equal(normalizePartyCodeInput('https://pinmap-api.onrender.com/party/k7m2q9'), 'k7m2q9');
  assert.equal(normalizePartyCodeInput('k7 m2 q9'), 'k7m2q9');
  // 0·o·1·l·i 가 섞인 코드와 5자리는 코드가 아니다(서버 문자 집합과 같다).
  assert.equal(normalizePartyCodeInput('k7m2q0'), null);
  assert.equal(normalizePartyCodeInput('k7m2q'), null);
  assert.equal(normalizePartyCodeInput(''), null);
});

test('초대 문구는 서버 문구를 먼저 쓰고, 없으면 링크·코드를 담는다', () => {
  assert.equal(
    partyInviteText({ title: '금요일', invite_code: 'k7m2q9', deep_link: 'pinmap://party/k7m2q9', share_text: '서버 문구' }),
    '서버 문구',
  );
  const text = partyInviteText({
    title: '금요일',
    invite_code: 'k7m2q9',
    deep_link: 'pinmap://party/k7m2q9',
    share_url: 'https://pinmap-api.onrender.com/party/k7m2q9',
  });
  assert.match(text, /금요일/);
  assert.match(text, /https:\/\/pinmap-api\.onrender\.com\/party\/k7m2q9/);
  assert.match(text, /k7m2q9/);
});

test('❤️ 는 서버 응답 전에 화면에서 먼저 오르고 내린다(낙관적 UI)', () => {
  const items = [item({ id: 'a', vote_count: 2 }), item({ id: 'b', vote_count: 0 })];
  const voted = optimisticVote(items, 'a', true);
  assert.equal(voted[0]?.vote_count, 3);
  assert.equal(voted[0]?.voted_by_me, true);
  assert.equal(voted[1], items[1], '다른 줄은 그대로 둔다');
  const undone = optimisticVote(voted, 'a', false);
  assert.equal(undone[0]?.vote_count, 2);
  assert.equal(undone[0]?.voted_by_me, false);
  // 같은 상태를 다시 눌러도 숫자가 흔들리지 않는다(중복 요청 방지).
  assert.equal(optimisticVote(undone, 'a', false)[0]?.vote_count, 2);
  // 득표는 0 아래로 내려가지 않는다.
  assert.equal(optimisticVote([item({ id: 'c', vote_count: 0, voted_by_me: true })], 'c', false)[0]?.vote_count, 0);
  // 화면 전용 표시(pending)는 그대로 남는다.
  const pending = optimisticVote([{ ...item({ id: 'd' }), pending: true }], 'd', true);
  assert.equal(pending[0]?.pending, true);
});

test('목록은 득표 많은 순, 같은 득표는 원래 순서(화면이 튀지 않게)', () => {
  const ranked = rankedPartyItems([
    item({ id: 'a', vote_count: 1, name: 'A' }),
    item({ id: 'b', vote_count: 3, name: 'B' }),
    item({ id: 'c', vote_count: 1, name: 'C' }),
  ]);
  assert.deepEqual(ranked.map((entry) => entry.id), ['b', 'a', 'c']);
  assert.deepEqual(ranked.map((entry) => entry.rank), [1, 2, 3]);
});

test('서버 응답으로 맞추되 아직 서버에 없는 방금 담은 줄은 남긴다', () => {
  const current: PartyRoomItem[] = [
    { ...item({ id: 'pending:pl_1', name: '새 가게' }), pending: true },
    item({ id: 'x', name: '있던 가게', vote_count: 2 }),
  ];
  const merged = mergePartyItems(current, [item({ id: 'x', name: '있던 가게', vote_count: 2 })]);
  assert.deepEqual(merged.map((entry) => entry.name), ['있던 가게', '새 가게']);
  assert.equal(merged.find((entry) => entry.name === '새 가게')?.pending, true);
  // 서버가 실제 줄로 돌려주면 pending 은 사라진다.
  const server = [item({ id: 'pl_1', name: '새 가게', place_id: 'pl_1' })];
  const replaced = mergePartyItems(current, server);
  assert.equal(replaced.some((entry) => entry.pending), false);
  assert.equal(replaced.some((entry) => entry.id === 'pending:pl_1'), false);
});

test('참여 전(미리보기) 응답도 화면이 안심하고 그릴 수 있게 채운다', () => {
  const preview = normalizePartyItems([
    {
      ...item({ id: 'p1', name: '성심당', vote_count: 2 }),
      added_by_name: undefined as unknown as string,
      mine: undefined as unknown as boolean,
      voted_by_me: undefined as unknown as boolean,
    },
  ]);
  assert.equal(preview[0]?.added_by_name, '');
  assert.equal(preview[0]?.mine, false);
  assert.equal(preview[0]?.voted_by_me, false);
  assert.equal(preview[0]?.rank, 1);
  assert.equal(partyItemMeta(preview[0]!), '맛집 · 멤버 담음');
});

test('동선은 득표 상위 4곳 중 좌표가 있는 곳만 넘긴다', () => {
  const items = [
    item({ id: 'a', name: 'A', vote_count: 5 }),
    item({ id: 'b', name: 'B', vote_count: 4 }),
    item({ id: 'c', name: 'C', vote_count: 3 }),
    item({ id: 'd', name: 'D', vote_count: 2 }),
    item({ id: 'e', name: 'E', vote_count: 1 }),
    item({ id: 'f', name: 'F', vote_count: 9, lat: null, lng: null, has_coords: false }),
  ];
  const places = partyRoutePlaces(items);
  assert.equal(PARTY_ROUTE_LIMIT, 4);
  assert.deepEqual(places.map((place) => place.name), ['A', 'B', 'C', 'D']);
  assert.equal(places[0]?.lat, 36.35);
  assert.equal(canPlanPartyRoute(items), true);
  // 좌표가 없는 곳(F)은 득표가 높아도 동선 자리를 잡아먹지 않는다.
  assert.equal(partyRouteSkipped(items), 1);
  const withMissing = [item({ id: 'g', vote_count: 9, lat: null, lng: null }), item({ id: 'h' }), item({ id: 'i' })];
  assert.equal(partyRouteSkipped(withMissing), 1);
  assert.equal(partyRoutePlaces(withMissing).length, 2);
  // 좌표 있는 곳이 2곳 미만이면 동선 버튼을 끈다.
  assert.equal(canPlanPartyRoute([item({ id: 'only' })]), false);
});

test('담는 순간 목록에 먼저 붙는 줄(서버 id 와 겹치지 않는 pending id)', () => {
  const place = {
    id: 'pl_1',
    canonical_place_key: null,
    name: '레시피제과',
    region: '대전',
    address: null,
    category: '카페' as const,
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before' as const,
    lat: 36.4,
    lng: 127.4,
    coord_accuracy: null,
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: '2026-12-14T03:00:00Z',
    updated_at: '2026-12-14T03:00:00Z',
    has_coords: true,
    coord_label: '',
  };
  const pending = pendingPartyItem(place, '서우');
  assert.equal(pending.id, 'pending:pl_1');
  assert.equal(pending.place_id, 'pl_1');
  assert.equal(pending.pending, true);
  assert.equal(pending.vote_count, 0);
  assert.equal(pending.mine, true);
  assert.equal(partyItemMeta(pending), '카페 · 내가 담음');
});

test('작은 문구들: 나가기/삭제·동선 제목·하트 이름', () => {
  assert.equal(partyLeaveLabel(true), '파티 삭제');
  assert.equal(partyLeaveLabel(false), '파티 나가기');
  assert.equal(partyRouteTitle('금요일 저녁'), '금요일 저녁 동선');
  assert.equal(partyRouteTitle('  '), '파티 동선');
  assert.equal(partyVoteLabel({ name: '성심당', vote_count: 0, voted_by_me: false }), '성심당 가고 싶어요');
  assert.equal(partyVoteLabel({ name: '성심당', vote_count: 3, voted_by_me: true }), '성심당 투표 취소, 3표');
  assert.deepEqual([...partyItemNames([item({ id: 'a', name: '성심당' })])], ['성심당']);
});

test('지도 시트 머리말: `동선` 옆에 `파티` 알약 하나만 더 있다', () => {
  const home = read('screens/HomeScreen.tsx');
  // 입구는 prop 선언·구조 분해·호출 각 한 번 = 3번.
  assert.equal(home.match(/onOpenParty/g)?.length, 3, '파티 입구는 시트 머리말 알약 하나뿐이어야 한다');
  assert.match(home, /style={styles\.partyPill}/);
  assert.match(home, /style={styles\.routePill}/);
  // 두 알약은 같은 줄(headActions)에서 동선·파티 순서로 선다.
  assert.match(home, /<View style=\{styles\.headActions\}>[\s\S]*partyPill[\s\S]*routePill/);
  // 2026-12-14: 375pt에서 폴더 이름이 잘리지 않게 알약은 **둘째 줄**(footer)에 붙는다.
  assert.match(home, /footer=\{!showMapSearch \? \(/);
  assert.match(home, /headActions: \{ flexDirection: 'row', alignItems: 'center', gap: spacing\.sm \}/);
  // 파티는 흰 알약(눌리기 쉬운 hitSlop) — 채움은 동선 하나만 쓴다.
  assert.match(home, /accessibilityLabel="파티 — 함께 맛집 고르기"/);
  assert.match(home, /hitSlop=\{7\}/);
});

test('파티 방: 한눈에 보는 목록 + 하단 고정 버튼 두 개(담기·동선)', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  // 2026-12-14: 375pt에서 두 버튼이 50:50 으로 들어가게 글자를 줄였다(`내 맛집 담기`·
  // `이걸로 동선 짜기`는 아이콘+글자가 163pt를 넘어 잘렸다). 뜻은 아이콘과 화면 문장이 맡는다.
  assert.match(room, /label="맛집 담기"/);
  assert.match(room, /label="동선 짜기"/);
  // 두 버튼이 50:50 으로 꽉 차게 — 폭은 바깥 View(footerSlot)가 정한다.
  assert.match(room, /<View style=\{styles\.footerSlot\}>[\s\S]*?label="맛집 담기"/);
  assert.match(room, /<View style=\{styles\.footerSlot\}>[\s\S]*?label="동선 짜기"/);
  assert.match(room, /footerSlot: \{ flex: 1 \}/);
  // 참여 전에는 담기·동선 대신 `파티 참여하기` 하나만.
  assert.match(room, /label="파티 참여하기"/);
  // ❤️ 버튼은 34pt 알약 + hitSlop 6 = 터치 46px. (2026-12-20 시안: 최소 폭 52px)
  assert.match(room, /vote: \{\s*minWidth: 52,\s*height: 34/);
  assert.match(room, /hitSlop=\{6\}/);
  // 목록 줄은 사진(내 장소·남의 가게) 또는 카테고리 아이콘 + 이름 + 누가 담았는지 + 득표.
  assert.match(room, /partyItemMeta\(item\)/);
  assert.match(room, /partyVoteLabel\(item\)/);
});

test('❤️ 는 화면 먼저·서버 다음(실패하면 되돌린다)', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  const vote = room.slice(room.indexOf('const vote = useCallback'), room.indexOf('/** 내 맛집 담기'));
  assert.ok(vote.length > 0, 'vote 핸들러를 찾지 못했다');
  const optimisticAt = vote.indexOf('optimisticVote(current, item.id, liked)');
  const requestAt = vote.indexOf('api.votePartyPlace');
  assert.ok(optimisticAt > 0 && requestAt > optimisticAt, '서버 요청보다 화면 반영이 먼저여야 한다');
  assert.match(vote, /optimisticVote\(current, item\.id, !liked\)/, '실패하면 반대로 되돌려야 한다');
  assert.match(vote, /mergePartyItems\(current, response\.items\)/);
});

test('담기는 이미 받아 둔 내 장소에서 고르고, 올리는 순간 목록에 먼저 붙는다', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  const add = room.slice(room.indexOf('const addPlaces = useCallback'), room.indexOf('이걸로 동선 짜기 —'));
  assert.match(add, /pendingPartyItem\(place, myName\)/);
  assert.match(add, /api\.addPartyPlace\(code, \{ place_id: place\.id \}\)/);
  // 새 요청 없이 부모가 이미 받은 장소를 쓴다.
  assert.match(room, /myPlaces: Place\[\]/);
  assert.match(room, /<PartyAddSheet/);
  assert.match(room, /places=\{myPlaces\.filter/);

  const sheet = read('components/PartyAddSheet.tsx');
  assert.match(sheet, /accessibilityRole="checkbox"/);
  assert.match(sheet, /이미 담김/);
  assert.match(sheet, /새 요청 없이/);
  assert.match(sheet, /minHeight: touchSize/);
});

test('`이걸로 동선 짜기`는 기존 동선 화면으로 바로 넘긴다', () => {
  const room = read('screens/PartyRoomScreen.tsx');
  assert.match(room, /const places = partyRoutePlaces\(items\)/);
  assert.match(room, /onOpenRoute\(places, partyRouteTitle\(party\.title\)\)/);
  const app = readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /<PartyRoomScreen[\s\S]{0,600}onOpenRoute=\{handleOpenRoute\}/);
  assert.match(app, /<RouteScreen/);
});

test('파티는 목록 → 방 두 화면으로 이어지고, 딥링크로 오면 방부터 연다', () => {
  const app = readFileSync(path.join(MOBILE, 'App.tsx'), 'utf8');
  assert.match(app, /<PartyListScreen/);
  assert.match(app, /onOpenRoom=\{handleOpenPartyRoom\}/);
  assert.match(app, /refreshKey=\{partyRefresh\}/);
  // 초대 링크(`pinmap://party/{code}`, `…/party/{code}`)는 그 방을 연다.
  assert.match(app, /const partyLink = parsePartyDeepLink\(url\);/);
  assert.match(app, /setPartyCode\(partyLink\.code\)/);
  // 예전처럼 '더 이상 쓸 수 없어요'로 막지 않는다.
  assert.equal(app.includes('이 초대 링크는 더 이상 쓸 수 없어요'), false);
  // 전체화면은 화면 안 오버레이(스와이프 뒤로가기)로 쌓는다.
  assert.match(app, /<EdgeSwipeBack onBack=\{handleClosePartyRoom\}>/);
  // 탭 바는 파티 화면에서 숨는다.
  assert.match(app, /!partyListOpen &&\n    !partyCode &&/);
});

test('부가기능(캘린더·방장 설정·투두)은 화면에 드러나지 않는다', () => {
  const files = ['screens/PartyListScreen.tsx', 'screens/PartyRoomScreen.tsx', 'components/PartyAddSheet.tsx'];
  for (const file of files) {
    const source = read(file);
    for (const copy of ['calendar.ics', '캘린더', '투두', '할 일', 'DateRangeCalendar', '강퇴']) {
      assert.ok(!source.includes(copy), `${file} 에 '${copy}' 가 남아 있다`);
    }
  }
});

test('새 화면은 디자인 토큰만 쓴다(색·여백 하드코딩 없음) — 44px 터치 유지', () => {
  const files = ['screens/PartyListScreen.tsx', 'screens/PartyRoomScreen.tsx', 'components/PartyAddSheet.tsx'];
  for (const file of files) {
    const source = read(file);
    assert.doesNotMatch(source, /#[0-9A-Fa-f]{6}\b/, `${file}: 색을 직접 적었다`);
    assert.doesNotMatch(source, /rgba\(/, `${file}: 색을 직접 적었다`);
    assert.match(source, /from '\.\.\/theme'/, `${file}: 토큰을 쓰지 않는다`);
  }
  const list = read('screens/PartyListScreen.tsx');
  assert.match(list, /minHeight: touchSize/);
  assert.match(list, /import \{ AppText as Text \} from '\.\.\/components\/AppText'/);
  const room = read('screens/PartyRoomScreen.tsx');
  assert.match(room, /import \{ AppText as Text \} from '\.\.\/components\/AppText'/);
  assert.equal(room.includes("from 'react-native';\nimport { AppText"), false);
});

test('파티 목록은 이름 한 칸으로 만들고, 만든 링크를 바로 복사한다', () => {
  const list = read('screens/PartyListScreen.tsx');
  assert.match(list, /api\.createParty\(\{ title: title \|\| null \}\)/);
  assert.match(list, /writeClipboard\(loadClipboardWriter, partyInviteText\(created\)\)/);
  assert.match(list, /label="새 파티"/);
  assert.match(list, /label="코드로 참여"/);
  assert.match(list, /normalizePartyCodeInput\(code\)/);
  // 실패하면 화면에 그대로 남아 다시 시도할 수 있다.
  assert.match(list, /setFormError\(toUserMessage\(failure\)\)/);
});
