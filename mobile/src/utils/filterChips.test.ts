import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NO_CHIP_FILTERS,
  activeChips,
  chipFiltersEqual,
  chipFiltersOff,
  chipOn,
  normalizeChipFilters,
  onlyChip,
  toggleChip,
  type ChipFilters,
  type ChipSelection,
} from './filterChips';

/**
 * 2026-12-15 — 지도 위 필터 칩은 **한 번에 하나만** 켜지고, 켜진 칩을 다시 누르면 꺼진다.
 *
 * 서우 님 지시: *"이건 알아서 해줘. 단 클릭 및 클릭 취소했을 때 명확히 오류 없이 만들어줘"*.
 * 예전 동작의 두 가지 문제를 여기서 못 박는다.
 * - '안 간 곳'(status)과 '맛집'(category)이 동시에 켜졌다.
 * - '안 간 곳'·'다녀온'을 다시 눌러도 `setStatus(chip.key)` 라서 풀리지 않았다.
 */

/** 켜져 있는 칸의 이름들(테스트 읽기용). */
function activeKeys(filters: ChipFilters): string[] {
  const keys: string[] = [];
  if (filters.status) keys.push(`status:${filters.status}`);
  if (filters.category) keys.push(`category:${filters.category}`);
  if (filters.tag) keys.push(`tag:${filters.tag}`);
  if (filters.openNow) keys.push('openNow');
  if (filters.price) keys.push(`price:${filters.price}`);
  if (filters.region) keys.push(`region:${filters.region}`);
  if (filters.sub) keys.push(`sub:${filters.sub}`);
  return keys;
}

const BEFORE: ChipSelection = { kind: 'status', key: 'before' };
const VISITED: ChipSelection = { kind: 'status', key: 'visited' };
const ALL: ChipSelection = { kind: 'status', key: null };
const FOOD: ChipSelection = { kind: 'category', key: '맛집' };
const CAFE: ChipSelection = { kind: 'category', key: '카페' };
const OPEN_NOW: ChipSelection = { kind: 'openNow' };
const CHEAP: ChipSelection = { kind: 'price', key: 'cheap' };
const REGION: ChipSelection = { kind: 'region', key: '연남동' };
const TAG: ChipSelection = { kind: 'tag', key: '데이트' };

test('칩은 한 번에 하나만 켜진다: 안 간 곳 + 맛집이 함께 켜지지 않는다', () => {
  const afterStatus = toggleChip(NO_CHIP_FILTERS, BEFORE);
  assert.deepEqual(activeKeys(afterStatus), ['status:before']);

  // '안 간 곳'이 켜진 상태에서 '맛집'을 누르면 상태는 풀리고 카테고리만 남는다.
  const afterCategory = toggleChip(afterStatus, FOOD);
  assert.deepEqual(activeKeys(afterCategory), ['category:맛집']);
  assert.equal(afterCategory.status, null);
  assert.equal(chipOn(afterCategory, FOOD), true);
  assert.equal(chipOn(afterCategory, BEFORE), false);
  // '전체' 칩도 '맛집'과 함께 켜져 보이지 않는다.
  assert.equal(chipOn(afterCategory, ALL), false);
});

test('클릭 취소: 켜진 칩을 다시 누르면 꺼져서 전체로 돌아간다', () => {
  for (const chip of [BEFORE, VISITED, FOOD, CAFE, OPEN_NOW, CHEAP, REGION, TAG]) {
    const on = toggleChip(NO_CHIP_FILTERS, chip);
    assert.equal(activeKeys(on).length, 1, `${JSON.stringify(chip)} 는 하나만 켠다`);
    assert.equal(chipOn(on, chip), true);
    const off = toggleChip(on, chip);
    assert.deepEqual(off, NO_CHIP_FILTERS, `${JSON.stringify(chip)} 를 다시 누르면 전체`);
    assert.equal(chipFiltersOff(off), true);
    assert.equal(chipOn(off, ALL), true);
  }
});

test("'전체' 칩은 어떤 조합에서도 모든 칩을 끈다", () => {
  let filters = toggleChip(NO_CHIP_FILTERS, BEFORE);
  filters = toggleChip(filters, FOOD); // 단일 선택이라 맛집만 남는다
  filters = toggleChip(filters, OPEN_NOW);
  assert.deepEqual(activeKeys(filters), ['openNow']);
  assert.deepEqual(toggleChip(filters, ALL), NO_CHIP_FILTERS);
  // 이미 전체일 때 '전체'를 또 눌러도 그대로다(중복 적용 없음).
  assert.deepEqual(toggleChip(NO_CHIP_FILTERS, ALL), NO_CHIP_FILTERS);
});

test('클릭·취소를 여러 번 반복해도 상태가 어긋나지 않는다', () => {
  const chips: ChipSelection[] = [BEFORE, FOOD, VISITED, OPEN_NOW, REGION, CHEAP, TAG, CAFE];
  let filters: ChipFilters = NO_CHIP_FILTERS;
  for (let round = 0; round < 20; round += 1) {
    for (const chip of chips) {
      // 켜기: 정확히 그 칩 하나만 켜진다(다른 칩이 남아 있으면 안 된다).
      filters = toggleChip(filters, chip);
      assert.deepEqual(activeKeys(filters), activeOnly(chip), `켜기 ${JSON.stringify(chip)}`);
      // 취소: 모두 꺼진다.
      filters = toggleChip(filters, chip);
      assert.equal(chipFiltersOff(filters), true, `취소 ${JSON.stringify(chip)}`);
    }
  }
});

test('같은 칩을 연달아 눌러도 중복 적용되지 않는다(켜짐 → 꺼짐 → 켜짐)', () => {
  let filters = toggleChip(NO_CHIP_FILTERS, FOOD);
  const first = filters;
  filters = toggleChip(filters, FOOD);
  assert.equal(chipFiltersOff(filters), true);
  filters = toggleChip(filters, FOOD);
  assert.deepEqual(filters, first);
  assert.equal(chipFiltersEqual(filters, onlyChip(FOOD)), true);
});

test('영업 중→다른 칩, 다른 칩→영업 중 모두 하나만 남는다', () => {
  const open = toggleChip(NO_CHIP_FILTERS, OPEN_NOW);
  assert.deepEqual(activeKeys(open), ['openNow']);
  const cafe = toggleChip(open, CAFE);
  assert.deepEqual(activeKeys(cafe), ['category:카페']);
  assert.equal(cafe.openNow, false);
  const backToOpen = toggleChip(cafe, OPEN_NOW);
  assert.deepEqual(activeKeys(backToOpen), ['openNow']);
});

test('지역·가격·태그·세부 업종도 서로 배타적이다', () => {
  let filters = toggleChip(NO_CHIP_FILTERS, REGION);
  filters = toggleChip(filters, CHEAP);
  assert.deepEqual(activeKeys(filters), ['price:cheap']);
  filters = toggleChip(filters, TAG);
  assert.deepEqual(activeKeys(filters), ['tag:데이트']);
  filters = toggleChip(filters, { kind: 'sub', key: '베이커리' });
  assert.deepEqual(activeKeys(filters), ['sub:베이커리']);
});

test('예전에 저장된 다중 필터는 단일 선택으로 바로잡힌다', () => {
  // 2026-12-15 이전 화면 상태: 상태 + 카테고리 + 태그가 함께 켜져 있었다.
  const legacy: ChipFilters = { ...NO_CHIP_FILTERS, status: 'before', category: '맛집', tag: '데이트' };
  assert.equal(activeChips(legacy).length, 3);
  const restored = normalizeChipFilters(legacy);
  assert.deepEqual(activeKeys(restored), ['status:before']);
  // 깨끗한 상태는 그대로 둔다.
  const clean = toggleChip(NO_CHIP_FILTERS, FOOD);
  assert.deepEqual(normalizeChipFilters(clean), clean);
  assert.deepEqual(normalizeChipFilters(NO_CHIP_FILTERS), NO_CHIP_FILTERS);
});

/** 칩 하나만 켰을 때 기대하는 활성 칸. */
function activeOnly(chip: ChipSelection): string[] {
  switch (chip.kind) {
    case 'status': return chip.key ? [`status:${chip.key}`] : [];
    case 'category': return [`category:${chip.key}`];
    case 'tag': return [`tag:${chip.key}`];
    case 'openNow': return ['openNow'];
    case 'price': return [`price:${chip.key}`];
    case 'region': return [`region:${chip.key}`];
    case 'sub': return [`sub:${chip.key}`];
    default: return [];
  }
}
