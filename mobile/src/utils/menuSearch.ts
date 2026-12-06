/**
 * 메뉴·가격 필터(#55) — 서버와 같은 규칙의 앱 쪽 계산.
 *
 * 서버 `GET /api/places?price_filter=…`가 1차로 거르고, 게스트·폴더처럼 서버 필터를
 * 타지 않는 경로에서는 이 함수가 같은 결과를 만든다. 카드에서는 `menu_matches`(서버)를
 * 우선 쓰고, 없으면 내려온 메뉴에서 직접 찾는다.
 */

import type { MenuItem, Place } from '../api/types';

export interface PriceFilter {
  key: string;
  label: string;
  maxPrice: number;
}

/** 화면 칩 순서. 서버(`app/services/menu_search.py`)와 같은 키·금액. */
export const PRICE_FILTERS: PriceFilter[] = [
  { key: 'under_5000', label: '5천원 이하', maxPrice: 5000 },
  { key: 'under_10000', label: '1만원 이하', maxPrice: 10000 },
  { key: 'under_20000', label: '2만원 이하', maxPrice: 20000 },
  { key: 'under_30000', label: '3만원 이하', maxPrice: 30000 },
];

export function priceFilterByKey(key: string | null | undefined): PriceFilter | null {
  if (!key) return null;
  return PRICE_FILTERS.find((item) => item.key === key) ?? null;
}

/** 메뉴 이름에 적힌 가격("아메리카노 4,500")까지 읽는다. */
export function parseMenuPrice(raw: string | null | undefined): number | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const match = text.match(/(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(만|천)?\s*원?/);
  if (!match) return null;
  let value = Number(match[1]?.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  if (match[2] === '만') value *= 10000;
  else if (match[2] === '천') value *= 1000;
  else if (value < 100) return null;
  return Math.round(value);
}

export function menuPrice(menu: MenuItem): number | null {
  if (typeof menu.price === 'number' && Number.isFinite(menu.price)) return menu.price;
  return parseMenuPrice(menu.name);
}

export function menuMinPrice(place: Pick<Place, 'menus'>): number | null {
  const prices = (place.menus ?? []).map(menuPrice).filter((price): price is number => price !== null);
  return prices.length ? Math.min(...prices) : null;
}

/** 가격 칩에 맞는 메뉴가 하나라도 있는지. 키가 없으면 통과. */
export function matchesPriceFilter(place: Pick<Place, 'menus'>, key: string | null | undefined): boolean {
  const filter = priceFilterByKey(key);
  if (!filter) return true;
  return (place.menus ?? []).some((menu) => {
    const price = menuPrice(menu);
    return price !== null && price <= filter.maxPrice;
  });
}

/** 검색어가 메뉴 이름에 걸린 항목(카드 강조). 서버 `menu_matches`가 있으면 그것을 쓴다. */
export function menuMatches(place: Pick<Place, 'menus' | 'menu_matches'>, query: string): MenuItem[] {
  if (place.menu_matches?.length) return place.menu_matches;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return (place.menus ?? []).filter((menu) => words.some((word) => menu.name.toLowerCase().includes(word))).slice(0, 3);
}

/** `8,000원` 표기. */
export function formatMenuPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '';
  return `${Math.round(price).toLocaleString('ko-KR')}원`;
}
