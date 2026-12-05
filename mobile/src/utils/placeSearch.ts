import type { Category, Place, PlacePayload, PlaceSearchItem, SourcePlatform } from '../api/types';
import { normalizeForCompare } from './duplicatePlace';

/** 같은 상호와 주소가 확인된 결과에서만 전화번호를 가져온다. */
export function confirmedPlacePhone(place: Pick<Place, 'name' | 'address'>, items: PlaceSearchItem[]): string | null {
  const name = normalizeForCompare(place.name);
  const normalizeAddress = (address: string | null | undefined) => (address ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
  const address = normalizeAddress(place.address);
  if (!name || !address) return null;
  const numbers = new Map<string, string>();
  for (const item of items) {
    if (item.precision !== 'exact' || normalizeForCompare(item.name) !== name) continue;
    if (![item.address, item.road_address].some((candidate) => normalizeAddress(candidate) === address)) continue;
    const display = item.phone?.trim();
    const number = display?.replace(/[\s()-]/g, '');
    if (display && number && /^(?:0\d{8,10}|1\d{7}|\+82\d{8,10})$/.test(number)) numbers.set(number, display);
  }
  return numbers.size === 1 ? numbers.values().next().value ?? null : null;
}

/**
 * 상호명·주소 직접 검색(홈 `+ 담기` → `직접 검색`)에서 쓰는 순수 함수.
 *
 * 화면(PlaceSearchPanel)은 이 파일만 믿고, 검색 결과 한 줄을 "내 지도에 저장할 값"으로
 * 바꾸는 규칙은 여기 한 곳에 둔다(테스트에서 react-native 없이 그대로 검사한다).
 */

/** 담기 시트의 두 갈래. 문구가 바뀌면 테스트도 같이 깨지게 한 곳에 둔다. */
export const ADD_PLACE_TABS = [
  { key: 'link' as const, label: '링크로 담기' },
  { key: 'search' as const, label: '직접 검색' },
];

export type AddPlaceTab = (typeof ADD_PLACE_TABS)[number]['key'];

export const SEARCH_LABELS = {
  placeholder: '가게 이름이나 주소',
  empty: '가게 이름이나 주소를 넣어 주세요.',
  searching: '찾는 중',
  none: '검색 결과가 없어요. 가게명에 동네를 넣어 보세요.',
  noCoords: '좌표가 없어 담을 수 없어요. 다른 결과를 골라 주세요.',
  saved: '저장했어요',
  openMap: '지도에서 보기',
  searchMore: '계속 담기',
  retry: '다시 찾기',
} as const;

const CATEGORY_ORDER: Category[] = ['카페', '맛집', '술집', '쇼핑', '숙소', '기타'];

// 서버가 `category_group`을 주기 전(구버전 서버)에도 업종 문자열로 접을 수 있게 하는 작은 표.
const CATEGORY_WORDS: { category: Category; words: string[] }[] = [
  { category: '카페', words: ['카페', '커피', '디저트', '베이커리', '브런치', '제과'] },
  { category: '술집', words: ['술집', '주점', '호프', '이자카야', '포차', '와인', '칵테일'] },
  {
    category: '맛집',
    words: ['음식점', '식당', '한식', '양식', '일식', '중식', '분식', '고기', '치킨', '국밥', '레스토랑'],
  },
  { category: '쇼핑', words: ['쇼핑', '시장', '백화점', '아울렛', '마켓', '편의점'] },
  { category: '숙소', words: ['숙박', '호텔', '모텔', '펜션', '게스트하우스', '리조트'] },
];

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && (CATEGORY_ORDER as string[]).includes(value);
}

/** 검색 결과의 카테고리(6종). 서버 값을 먼저 믿고, 없으면 업종 문자열에서 접는다. */
export function categoryForSearchItem(item: Pick<PlaceSearchItem, 'category' | 'category_group'>): Category {
  if (isCategory(item.category_group)) return item.category_group;
  const raw = (item.category ?? '').toLowerCase();
  if (raw) {
    for (const { category, words } of CATEGORY_WORDS) {
      if (words.some((word) => raw.includes(word))) return category;
    }
  }
  return '기타';
}

function sourcePlatformFor(item: PlaceSearchItem): SourcePlatform | null {
  if (item.source === 'kakao' && (item.kakao_place_url || item.place_url)) return 'kakao_map';
  if (item.source === 'naver' && item.place_url) return 'naver_map';
  if (item.place_url) return 'web';
  return null;
}

/** 결과 한 줄을 저장 요청으로. 좌표가 없으면 저장할 수 없으므로 `null`. */
export function searchItemToPayload(item: PlaceSearchItem): PlacePayload | null {
  const name = (item.name ?? '').trim();
  if (!name) return null;
  if (item.lat === null || item.lat === undefined || item.lng === null || item.lng === undefined) return null;
  const address = (item.road_address || item.address || '').trim() || null;
  const region = (item.region ?? '').trim().slice(0, 40) || null;
  const sourceUrl = item.kakao_place_url || item.place_url || null;
  return {
    name: name.slice(0, 60),
    category: categoryForSearchItem(item),
    address: address ? address.slice(0, 120) : null,
    region,
    lat: item.lat,
    lng: item.lng,
    // 검색이 준 좌표는 상호·주소 단위다. 동네 중심(approx)만 근사로 남긴다.
    coord_accuracy: item.precision === 'approx' ? 'approx' : 'exact',
    source_url: sourceUrl,
    source_platform: sourcePlatformFor(item),
  };
}

/** 결과 줄의 둘째 줄: 카테고리 · 주소(도로명 우선). 비어 있는 값은 빼고 잇는다. */
export function searchItemSubtitle(item: PlaceSearchItem): string {
  const category = categoryForSearchItem(item);
  const address = (item.road_address || item.address || '').trim();
  if (item.precision === 'approx' && !address) return '동네 중심';
  return [category, address].filter(Boolean).join(' · ');
}

/** 검색 결과 개수 안내(0이면 빈 결과 문구). */
export function searchSummary(count: number, warnings: string[] = []): string | null {
  if (count > 0) return null;
  return warnings.find((warning) => warning.trim().length > 0)?.trim() || SEARCH_LABELS.none;
}
