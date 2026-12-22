import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Place } from '../api/types';
import { milestoneForSave, nextMilestone } from './milestones';
import { badgesFor, topBadge } from './badges';
import { shareCardMessage, storyPlan, storyResultMessage } from '../services/shareCard';
import { QUICK_TAGS, toggleQuickTag } from './tags';
import {
  PRICE_FILTERS,
  formatMenuPrice,
  matchesPriceFilter,
  menuMatches,
  menuMinPrice,
  parseMenuPrice,
} from './menuSearch';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function read(relative: string): string {
  return readFileSync(path.join(SRC, relative), 'utf8');
}

function place(overrides: Partial<Place> = {}): Place {
  return {
    id: 'pl_a',
    canonical_place_key: 'kakao:1',
    name: '성수 카페',
    region: '성수동',
    address: null,
    category: '카페',
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat: 37.54,
    lng: 127.05,
    coord_accuracy: 'manual',
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: '2026-11-01T10:00:00+09:00',
    updated_at: '2026-11-01T10:00:00+09:00',
    has_coords: true,
    coord_label: '37.5400, 127.0500',
    ...overrides,
  } as Place;
}

// --------------------------------------------------------------------------- //
// #18 저장 축하·배지
// --------------------------------------------------------------------------- //
test('#18 20곳 뒤에도 30·50·100·200·500에서 축하한다', () => {
  assert.equal(milestoneForSave(30)?.badge, '30곳');
  assert.equal(milestoneForSave(50)?.count, 50);
  assert.equal(milestoneForSave(100)?.count, 100);
  assert.equal(milestoneForSave(200)?.count, 200);
  assert.equal(milestoneForSave(500)?.count, 500);
  assert.equal(milestoneForSave(31), null);
  // 한 번에 많이 담아도 가장 큰 마일스톤을 건너뛰지 않는다.
  assert.equal(milestoneForSave(60, 35)?.count, 50);
  assert.equal(nextMilestone(27)?.count, 30);
  assert.equal(nextMilestone(30)?.remaining, 20);
  assert.equal(nextMilestone(500), null);
});

test('#18 배지는 저장·방문·또 갈래요·동네/카테고리 마스터로 만들고, 다음 단계를 보여 준다', () => {
  const none = badgesFor({ saved: 2, visited: 0, love: 0 });
  assert.equal(none[0]?.earned, false);
  assert.equal(none[0]?.detail.includes('8곳'), true);

  const active = badgesFor({
    saved: 35,
    visited: 12,
    love: 4,
    regions: [
      { name: '성수동', count: 8 },
      { name: '연남동', count: 4 },
      { name: '한남동', count: 3 },
    ],
    categories: [
      { name: '카페', count: 9 },
      { name: '맛집', count: 5 },
      { name: '술집', count: 3 },
    ],
  });
  const byId = Object.fromEntries(active.map((badge) => [badge.id, badge]));
  assert.equal(byId.collector?.earned, true);
  assert.equal(byId.collector?.label, '수집가 30');
  assert.equal(byId.explorer?.earned, true);
  assert.equal(byId.again?.earned, true);
  assert.equal(byId['region-master']?.earned, true);
  assert.equal(byId['category-master']?.earned, true);
  assert.equal(topBadge(active)?.id, 'category-master');

  // 3곳 이상 담은 동네가 3개가 안 되면 아직 마스터가 아니다.
  const half = badgesFor({ saved: 5, visited: 1, love: 0, regions: [{ name: '성수동', count: 5 }] });
  assert.equal(half.find((badge) => badge.id === 'region-master')?.earned, false);
});

// --------------------------------------------------------------------------- //
// #20·#21 공유 문구·스토리
// --------------------------------------------------------------------------- //
test('#21 공유 문구는 제목·안내·링크 순서이고, 인스타가 없으면 공유 시트로 간다', () => {
  const message = shareCardMessage({
    title: '성수 롬곡 카페',
    subtitle: '성수동 · 카페',
    shareUrl: 'https://pinmap-api.onrender.com/p/ab12cd',
  });
  assert.match(message, /^성수 롬곡 카페 · 성수동 · 카페/);
  assert.match(message, /땅콩에서 저장한 곳이에요/);
  assert.match(message, /https:\/\/pinmap-api\.onrender\.com\/p\/ab12cd$/);
  assert.equal(storyPlan(true), 'instagram');
  assert.equal(storyPlan(false), 'share_sheet');
  assert.match(storyResultMessage('share_sheet') ?? '', /공유 시트/);
  assert.match(storyResultMessage('failed') ?? '', /복사/);
});

// --------------------------------------------------------------------------- //
// #28 저장 직후 원탭 태그
// --------------------------------------------------------------------------- //
test('#28 원탭 태그는 더하고 빼며, 8개가 꽉 차면 더하지 않는다', () => {
  assert.ok(QUICK_TAGS.includes('데이트'));
  assert.ok(QUICK_TAGS.includes('가성비'));
  assert.deepEqual(toggleQuickTag([], '데이트'), { tags: ['데이트'], added: true, full: false });
  assert.deepEqual(toggleQuickTag(['데이트'], '데이트'), { tags: [], added: false, full: false });
  const full = toggleQuickTag(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], '데이트');
  assert.equal(full.full, true);
  assert.equal(full.tags.length, 8);
});

// --------------------------------------------------------------------------- //
// #55 메뉴·가격
// --------------------------------------------------------------------------- //
test('#55 메뉴 가격을 읽고, 가격 칩으로 거르고, 검색어에 걸린 메뉴를 찾는다', () => {
  assert.equal(parseMenuPrice('아메리카노 4,500'), 4500);
  assert.equal(parseMenuPrice('1.2만원'), 12000);
  assert.equal(parseMenuPrice('8'), null);
  assert.equal(formatMenuPrice(6500), '6,500원');

  const cheap = place({ id: 'cheap', menus: [{ name: '팡도르', price: 4500 }] });
  const pricey = place({ id: 'pricey', menus: [{ name: '스테이크', price: 32000 }] });
  assert.equal(menuMinPrice(cheap), 4500);
  assert.equal(matchesPriceFilter(cheap, 'under_5000'), true);
  assert.equal(matchesPriceFilter(pricey, 'under_5000'), false);
  assert.equal(matchesPriceFilter(pricey, null), true);
  assert.equal(PRICE_FILTERS.length, 4);
  assert.deepEqual(menuMatches(cheap, '팡도르').map((menu) => menu.name), ['팡도르']);
  // 서버가 준 강조가 있으면 그것을 우선 쓴다.
  assert.deepEqual(
    menuMatches(place({ menus: [{ name: '팡도르', price: 4500 }], menu_matches: [{ name: '팡도르', price: 4500 }] }), '다른말'),
    [{ name: '팡도르', price: 4500 }],
  );
});

// --------------------------------------------------------------------------- //
// 화면 연결
// --------------------------------------------------------------------------- //
test('#18·#20·#21·#28·#55 가 실제 화면에 붙어 있다', () => {
  const placeDetail = read('screens/PlaceDetailScreen.tsx');
  assert.match(placeDetail, /SharePlaceSheet/);
  assert.match(placeDetail, /이곳 공유하기/);

  const sheet = read('components/SharePlaceSheet.tsx');
  assert.match(sheet, /shareToStory/);
  assert.match(sheet, /include_visits/);
  assert.match(sheet, /story_url/);

  const shared = read('screens/SharedMapScreen.tsx');
  assert.match(shared, /또 갈래요/);
  // 2026-12-07 단순화에서 친구 피드(둘러보기)를 뺐다. 따라간 지도를 볼 곳이 없어
  // '이 사람 지도 따라가기' 버튼은 걷어 냈다(서버 API는 그대로).
  assert.doesNotMatch(shared, /followCollection/);
  assert.doesNotMatch(shared, /이 사람 지도 따라가기/);

  const shareMap = read('screens/ShareMapScreen.tsx');
  assert.match(shareMap, /includeVisits/);

  const confirm = read('screens/ShareConfirmScreen.tsx');
  assert.match(confirm, /QUICK_TAGS/);
  assert.match(confirm, /왜 저장했나요/);

  const home = read('screens/HomeScreen.tsx');
  assert.match(home, /PRICE_FILTERS/);
  assert.match(home, /staleUnvisitedPlaces/);

  const account = read('screens/AccountScreen.tsx');
  assert.match(account, /badgesFor/);
  // 2026-12-23 서우 님: 내 정보는 알기 쉬운 짧은 말로 — '도장 깨기' → '다녀온 비율'.
  assert.match(account, /다녀온 비율/);

  const card = read('components/PlaceCard.tsx');
  assert.match(card, /menu_matches/);
});
