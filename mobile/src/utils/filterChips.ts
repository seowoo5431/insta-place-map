/**
 * 지도 상단 필터 칩의 선택 규칙(2026-12-15).
 *
 * 서우 님 지시: *"클릭 및 클릭 취소했을 때 명확히 오류 없이"* — 칩 줄은 **한 번에 하나만**
 * 켜지고, 켜진 칩을 다시 누르면 꺼져서 '전체'로 돌아간다.
 *
 * 예전에는 상태(안 간 곳·다녀온)·카테고리(맛집…)·지금 영업 중·가격·동네·세부 업종 칩이
 * 각자 켜져서 '안 간 곳'과 '맛집'이 동시에 하얗게 켜졌고, '전체' 칩도 상태만 보아
 * '전체' + '맛집'처럼 두 칩이 함께 켜진 것처럼 보였다. 게다가 '안 간 곳'·'다녀온'은
 * `setStatus(chip.key)` 만 해서 **다시 눌러도 풀리지 않았다**(전체로 돌아갈 수 없었다).
 *
 * 여기서는 화면 없이 검사할 수 있게 '다음 칩 상태'만 계산한다. 화면은 결과를 그대로 반영한다.
 */

import type { Category, PlaceStatus } from '../api/types';

/** 지도 위 필터 칩이 만드는 필터 값(칩 하나 = 이 중 하나만 켜진다). */
export interface ChipFilters {
  status: PlaceStatus | null;
  category: Category | null;
  tag: string | null;
  openNow: boolean;
  price: string | null;
  region: string | null;
  sub: string | null;
}

/** 칩 하나를 누른 것. `'전체'`는 `{ kind: 'status', key: null }`. */
export type ChipSelection =
  | { kind: 'status'; key: PlaceStatus | null }
  | { kind: 'category'; key: Category }
  | { kind: 'tag'; key: string }
  | { kind: 'openNow' }
  | { kind: 'price'; key: string }
  | { kind: 'region'; key: string }
  | { kind: 'sub'; key: string };

/** 아무 칩도 켜지 않은 상태('전체'). */
export const NO_CHIP_FILTERS: ChipFilters = {
  status: null,
  category: null,
  tag: null,
  openNow: false,
  price: null,
  region: null,
  sub: null,
};

/** 두 칩 상태가 같은지(칩의 켜짐 표시·토글 판정에 쓴다). */
export function chipFiltersEqual(left: ChipFilters, right: ChipFilters): boolean {
  return left.status === right.status
    && left.category === right.category
    && left.tag === right.tag
    && left.openNow === right.openNow
    && left.price === right.price
    && left.region === right.region
    && left.sub === right.sub;
}

/** 아무 칩도 켜지지 않았는지('전체' 칩이 켜진 상태). */
export function chipFiltersOff(filters: ChipFilters): boolean {
  return chipFiltersEqual(filters, NO_CHIP_FILTERS);
}

/** 이 칩 **하나만** 켠 상태. `'전체'`는 모두 끈 상태다. */
export function onlyChip(selection: ChipSelection): ChipFilters {
  switch (selection.kind) {
    case 'status':
      return selection.key === null ? { ...NO_CHIP_FILTERS } : { ...NO_CHIP_FILTERS, status: selection.key };
    case 'category':
      return { ...NO_CHIP_FILTERS, category: selection.key };
    case 'tag':
      return { ...NO_CHIP_FILTERS, tag: selection.key };
    case 'openNow':
      return { ...NO_CHIP_FILTERS, openNow: true };
    case 'price':
      return { ...NO_CHIP_FILTERS, price: selection.key };
    case 'region':
      return { ...NO_CHIP_FILTERS, region: selection.key };
    case 'sub':
      return { ...NO_CHIP_FILTERS, sub: selection.key };
    default:
      return { ...NO_CHIP_FILTERS };
  }
}

/** 지금 켜져 있는 칩들(우선순위 순). 정상 상태에서는 0개나 1개다. */
export function activeChips(filters: ChipFilters): ChipSelection[] {
  const chips: ChipSelection[] = [];
  if (filters.status) chips.push({ kind: 'status', key: filters.status });
  if (filters.category) chips.push({ kind: 'category', key: filters.category });
  if (filters.tag) chips.push({ kind: 'tag', key: filters.tag });
  if (filters.openNow) chips.push({ kind: 'openNow' });
  if (filters.price) chips.push({ kind: 'price', key: filters.price });
  if (filters.region) chips.push({ kind: 'region', key: filters.region });
  if (filters.sub) chips.push({ kind: 'sub', key: filters.sub });
  return chips;
}

/**
 * 여러 칸이 함께 켜진 상태(예전에 저장된 화면 상태)를 단일 선택으로 바로잡는다.
 * 앞 순서(상태 → 카테고리 → 태그 → 영업 중 → 가격 → 동네 → 세부 업종) 하나만 남긴다.
 */
export function normalizeChipFilters(filters: ChipFilters): ChipFilters {
  const chips = activeChips(filters);
  const first = chips[0];
  if (!first || chips.length <= 1) return { ...filters };
  return onlyChip(first);
}

/** 이 칩이 지금 켜져 있는지 = 그 칩 하나만 켜진 상태와 같다. */
export function chipOn(filters: ChipFilters, selection: ChipSelection): boolean {
  return chipFiltersEqual(filters, onlyChip(selection));
}

/**
 * 칩을 눌렀을 때의 다음 상태.
 *
 * - 다른 칩이 켜져 있으면 그 칩은 꺼지고 이 칩만 켜진다(단일 선택).
 * - 이미 이 칩 하나만 켜져 있으면 모두 꺼진다(클릭 취소 → '전체').
 * - `'전체'`는 언제나 모두 끈다.
 */
export function toggleChip(filters: ChipFilters, selection: ChipSelection): ChipFilters {
  if (selection.kind === 'status' && selection.key === null) return { ...NO_CHIP_FILTERS };
  const only = onlyChip(selection);
  if (chipFiltersEqual(filters, only)) return { ...NO_CHIP_FILTERS };
  return only;
}
