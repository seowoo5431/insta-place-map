import type { MenuItem } from '../api/types';

/**
 * 상세 화면의 메뉴 줄.
 *
 * 서버가 주는 메뉴는 세 종류가 섞여 있다 — 착한가격업소(이름·가격), 헤이유미(이름·가격),
 * 네이버 플레이스(이름·가격·설명·메뉴 사진). 화면은 **가격이 있는** 메뉴만 그린다.
 * 같은 이름이 다른 가격으로 두 번 오면 어느 쪽이 맞는지 알 수 없으므로 둘 다 뺀다
 * (`pricedVenueMenus`와 같은 규칙). 설명·사진은 네이버에서 온 것만 붙는다.
 */
export interface VenueMenuRow {
  name: string;
  price: number;
  description: string | null;
  image: string | null;
}

const INVALID = /^(대표메뉴|메뉴|가격|미확인|정보없음|없음|[-–—]+)$/;
const MAX_ROWS = 12;

function clean(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text : null;
}

export function venueMenuRows(menus: readonly MenuItem[] | null | undefined, limit = MAX_ROWS): VenueMenuRow[] {
  if (!menus?.length) return [];
  const byName = new Map<string, VenueMenuRow>();
  const conflicts = new Set<string>();
  for (const menu of menus) {
    const name = (menu?.name ?? '').trim();
    const key = name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    if (!key || INVALID.test(key)) continue;
    const price = menu.price;
    if (typeof price !== 'number' || !Number.isSafeInteger(price) || price <= 0) continue;
    const previous = byName.get(key);
    if (!previous) {
      byName.set(key, { name, price, description: clean(menu.description), image: clean(menu.image) });
    } else if (previous.price !== price) {
      conflicts.add(key);
    }
  }
  return [...byName]
    .filter(([key]) => !conflicts.has(key))
    .map(([, row]) => row)
    .slice(0, Math.max(0, limit));
}
