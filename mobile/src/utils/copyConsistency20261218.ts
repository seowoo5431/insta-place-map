/**
 * 7차 A·B·D — "화면에 남은 문구가 지금 입력과 어긋나는" 경우를 한 곳에서 판정한다.
 *
 * 서버 초안(`extract`)을 기준으로 만들어진 안내는 그 뒤에 사용자가 값을 고치거나
 * 위치를 확정해도 화면에 그대로 남았다. 그 결과 저장 확인 화면에서는 주소가 `확인됨`인데
 * 아래에 "후보를 찾지 못했어요"가, 대표 메뉴 칸에는 값이 보이는데 "메뉴 정보를 찾지 못했어요"가
 * 같이 떠 있었다(구름이 7차 A). 화면 코드에 조건이 흩어지지 않게 여기서 규칙만 정하고,
 * 화면은 이 함수의 결과를 그대로 그린다. (서버 응답 스키마는 건드리지 않는다.)
 */
import type { Category, CoordAccuracy } from '../api/types';

/** 메뉴를 못 읽었다는 사실은 메뉴 칸이 **비어 있을 때만** 알린다. */
export const MENU_UNREAD_HINT = '메뉴 정보를 찾지 못했어요. 비워 두어도 저장되고, 상세에서 나중에 채울 수 있어요.';
/** 값이 있을 때 쓰는 입력 방법 안내. */
export const MENU_FORMAT_HINT = '이름과 가격을 띄어 쓰면 가격까지 저장돼요';
/** 빈 칸이 값처럼 읽히지 않도록 예시임을 분명히 적는다(7차 A). */
export const MENU_PLACEHOLDER = '예) 팡도르 7,000원\n아메리카노 6,000원';

/** 대표 메뉴 칸 아래 한 줄. 비어 있고 서버가 못 읽었을 때만 '못 읽었다'를 말한다. */
export function menuFieldHint(menusText: string, menusUnread: boolean): string {
  if (!menusText.trim() && menusUnread) return MENU_UNREAD_HINT;
  return MENU_FORMAT_HINT;
}

/** 주소 검색 결과 한 줄. 검색 결과가 사용자가 지금 고친 값보다 뒤처지지 않게 출처를 구분한다. */
export interface SearchNotice {
  text: string;
  /** 앱이 초안을 보고 스스로 돌린 검색(사용자가 누른 검색이 아니다). */
  auto: boolean;
}

export interface SearchNoticeState {
  /** 지금 폼의 좌표가 확정됐는가. */
  coordsOk: boolean;
  address: string;
  /** 그 주소가 아직 '확인 필요'인가. */
  addressNeedsReview: boolean;
}

/**
 * 주소 칸 아래 안내를 보일지 정한다.
 *
 * 앱이 스스로 돌린 검색의 "후보를 찾지 못했어요"는 **아직 위치가 확정되지 않았을 때만** 의미가 있다.
 * 주소·좌표가 이미 확정됐는데 그 문장이 남아 있으면 "확인됨" 바로 아래에서 스스로를 부정한다(7차 A).
 * 사용자가 직접 누른 검색의 결과는 그대로 보여 준다 — 방금 누른 일에 대한 답이기 때문이다.
 */
export function searchNoticeText(notice: SearchNotice | null, state: SearchNoticeState): string | null {
  if (!notice) return null;
  if (!notice.auto) return notice.text;
  const settled = state.coordsOk && state.address.trim().length > 0 && !state.addressNeedsReview;
  return settled ? null : notice.text;
}

/**
 * 세부 업종 한 줄. 사용자가 카테고리를 서버 초안과 다르게 골랐다면 초안의 세부 업종은
 * 더 이상 그 장소를 설명하지 않으므로 보이지도, 저장되지도 않게 한다(7차 A 전수 확인).
 */
export function categoryDetailText(
  draftCategory: Category | null | undefined,
  currentCategory: Category | null | undefined,
  detail: string | null | undefined,
): string | null {
  const text = (detail ?? '').trim();
  if (!text) return null;
  if (!draftCategory || !currentCategory || draftCategory !== currentCategory) return null;
  return `세부 업종: ${text}`;
}

/** 세부 업종을 저장해도 되는지(화면과 저장이 같은 규칙을 쓴다). */
export function keepsCategoryDetail(
  draftCategory: Category | null | undefined,
  currentCategory: Category | null | undefined,
  detail: string | null | undefined,
): boolean {
  return categoryDetailText(draftCategory, currentCategory, detail) !== null;
}

/**
 * 미니 지도 미리보기 아래 한 줄.
 *
 * 예전에는 `동네 중심 좌표 · 37.56630, 126.99120` 처럼 원시 좌표를 그대로 적었다.
 * 사용자는 그 숫자로 무엇을 할 수 없고, 화면만 어려워 보인다(7차 B).
 */
export function coordinateCaption(accuracy: CoordAccuracy | null | undefined): string {
  switch (accuracy) {
    case 'exact':
      return '가게 위치에 표시돼요';
    case 'approx':
      return '동네 중심에 표시돼요';
    case 'manual':
      return '직접 넣은 위치에 표시돼요';
    default:
      return '표시한 위치예요';
  }
}

/**
 * 8차 C — `signals.name_source` 는 서버 내부 값(`caption`, `map_search`, `address_search` …)이다.
 * 그대로 화면에 적으면 사용자는 `이름 근거 caption` 같은 개발 용어를 보게 된다.
 * 사람이 읽는 말로 바꾼다(구름이 8차 C: `이름은 게시물 글에서 찾았어요` 식).
 */
export function nameSourceText(source: string | null | undefined): string | null {
  switch ((source ?? '').trim()) {
    case 'caption':
    case 'text':
    case 'marker':
    case 'label':
    case 'bracket':
    case 'quote':
    case 'region_first':
    case 'first_line':
    case 'hashtag':
    case 'account':
      return '이름은 게시물 글에서 찾았어요';
    case 'map_search':
    case 'map_page':
    case 'map_link':
    case 'address_search':
      return '이름은 지도에서 찾았어요';
    case 'json_ld':
      return '이름은 게시물 정보에서 찾았어요';
    case 'blog_title':
    case 'video_title':
      return '이름은 게시물 제목에서 찾았어요';
    case 'ai':
      return '이름은 AI가 찾았어요';
    default:
      return null;
  }
}

/** "AI 확인 정도" 줄에 붙는 이름 출처 문장. 없으면 빈 문자열. */
export function nameSourceSuffix(source: string | null | undefined): string {
  const text = nameSourceText(source);
  return text ? ` · ${text}` : '';
}

/** 사용자가 고쳤는지 비교할 수 있는 칸(서버 경고문이 가리키는 칸). */
export interface WarningEditableFields {
  name: string;
  region: string;
  address: string;
  latText: string;
  lngText: string;
  menusText: string;
}

/**
 * 8차 C A-6 후속 — 접힌 저장 확인 화면의 서버 경고문을 계속 보여 줄지.
 *
 * 서버 경고문("게시물 주소와 지도 주소가 달라요" 등)은 서버 초안을 기준으로 한 기록이다.
 * 사용자가 관련 칸(상호명·동네·주소·위치·대표 메뉴)을 직접 고치면 그 문장은 지금 값 옆에
 * 서 있지 않아야 한다(고친 값 옆에 경고가 그대로 서 있으면 다시 모순으로 읽힌다).
 * 접힌 화면에서는 숨기고, 펼친 상세 영역(`warningsBox`)에서만 기록으로 남긴다.
 */
export function inlineWarningsVisible(
  detailsOpen: boolean,
  manualEntry: boolean,
  warnings: string[] | null | undefined,
  baseline: WarningEditableFields | null | undefined,
  values: WarningEditableFields,
): boolean {
  if (detailsOpen || manualEntry) return false;
  if (!warnings || warnings.length === 0) return false;
  if (!baseline) return true;
  const same = (a: string, b: string) => a.trim() === b.trim();
  const edited = !same(baseline.name, values.name)
    || !same(baseline.region, values.region)
    || !same(baseline.address, values.address)
    || !same(baseline.latText, values.latText)
    || !same(baseline.lngText, values.lngText)
    || !same(baseline.menusText, values.menusText);
  return !edited;
}

/** 값 비교에 쓰는 칸(초안과 지금 폼). */
export interface EditableFields {
  name: string;
  region: string;
  address: string;
  latText: string;
  lngText: string;
}

/**
 * "확인 필요" 배지를 남길 항목만 돌려준다(7차 A 전수 확인).
 *
 * 배지는 "서버가 이 값을 확인하지 못했다"는 뜻인데, 사용자가 그 칸을 직접 채우거나 고치면
 * 더 이상 서버 주장에 대한 질문이 아니다. 그런데도 `확인 필요`가 남아 있으면, 방금 지웠던
 * "후보를 찾지 못했어요"와 같은 모순이 배지에서 반복된다. 고친 칸만 배지에서 뺀다.
 */
export function editedReviewFields(
  needsReview: string[] | null | undefined,
  baseline: EditableFields,
  values: EditableFields,
  coordsOk: boolean,
): string[] {
  const fixed = new Set<string>();
  if (values.name.trim() !== baseline.name.trim()) fixed.add('name');
  if (values.region.trim() !== baseline.region.trim()) fixed.add('region');
  if (values.address.trim() !== baseline.address.trim()) fixed.add('address');
  const coordsChanged = values.latText.trim() !== baseline.latText.trim()
    || values.lngText.trim() !== baseline.lngText.trim();
  if (coordsChanged && coordsOk) fixed.add('coords');
  return (needsReview ?? []).filter((field) => !fixed.has(field));
}

/** 지도 화면에서 검색창·필터 칩을 그릴지. 저장한 곳이 정말 하나도 없으면 둘 다 숨긴다(7차 D). */
export function showMapChrome(input: {
  placeCount: number;
  loading: boolean;
  query: string;
  mapSearching: boolean;
  hasFilters: boolean;
  error: boolean;
}): boolean {
  const trulyEmpty = input.placeCount === 0
    && !input.loading
    && !input.query
    && !input.mapSearching
    && !input.hasFilters
    && !input.error;
  return !trulyEmpty;
}

/**
 * 12차 E: 경고 목록에 남으면 안 되는 문장을 걷어 낸다.
 *
 * 메뉴를 못 읽은 것은 **메뉴 칸의 조용한 안내**로만 알린다(6차 A 결정). 서버가 메뉴 관련
 * 경고를 보내도 경고 목록에는 올리지 않는다. 같은 문장이 두 번 오면 하나만 남긴다.
 */
export function visibleWarnings(warnings: string[] | null | undefined): string[] {
  const result: string[] = [];
  for (const warning of warnings ?? []) {
    const text = (warning ?? '').trim();
    if (!text) continue;
    if (text.includes('대표 메뉴') || text.includes('메뉴를 읽지') || text.includes('메뉴 정보를 찾지')) continue;
    if (!result.includes(text)) result.push(text);
  }
  return result;
}
