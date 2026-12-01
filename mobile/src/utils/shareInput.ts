import type { Category, CoordAccuracy, DraftPlace, MenuItem, PlacePayload } from '../api/types';

/**
 * 공유 시트로 들어온 값(URL·텍스트)을 정리한다.
 * 서버(`app/services/extractor.py`)와 같은 규칙으로 링크를 정규화하므로,
 * 같은 게시물을 웹에서 붙여넣은 것과 iOS/Android 공유의 추출 결과가 같아진다.
 */

/** 공유·추적용 쿼리. 인스타 링크에서는 통째로 버리고, 다른 링크에서는 이 키만 지운다. */
export const TRACKING_PARAMS = new Set([
  'igsh',
  'igshid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'hl',
  'img_index',
  'fbclid',
  'gclid',
  'si',
  'ref',
  'ref_src',
  'feature',
]);

export const CATEGORIES: Category[] = ['식당', '카페', '디저트', '바', '기타'];
export const MAX_TAGS = 5;
export const MAX_MENUS = 5;

interface UrlParts {
  scheme: string;
  host: string;
  path: string;
  query: string;
}

function parseUrl(raw: string): UrlParts | null {
  const value = raw.trim();
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, '')}`;
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?/i.exec(withScheme);
  if (!match) return null;
  return {
    scheme: (match[1] ?? 'https').toLowerCase(),
    host: match[2] ?? '',
    path: match[3] ?? '',
    query: match[4] ?? '',
  };
}

function filterQuery(query: string): string {
  if (!query) return '';
  return query
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const key = decodeURIComponent((pair.split('=')[0] ?? '').replace(/\+/g, ' ')).toLowerCase();
      return key.length > 0 && !TRACKING_PARAMS.has(key);
    })
    .join('&');
}

/** 인스타 링크를 `https://www.instagram.com/{p|reel|tv}/{code}/` 형태로 정리한다. */
export function normalizeShareUrl(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  const parts = parseUrl(value);
  if (!parts) return value;

  let host = parts.host.toLowerCase();
  if (host.startsWith('m.')) host = host.slice(2);
  if (host === 'instagr.am') host = 'instagram.com';

  if (!host.endsWith('instagram.com')) {
    const query = filterQuery(parts.query);
    return `${parts.scheme || 'https'}://${parts.host}${parts.path}${query ? `?${query}` : ''}`;
  }

  const shortcode = /^\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(parts.path);
  if (shortcode) {
    const kind = (shortcode[1] ?? '').toLowerCase() === 'reels' ? 'reel' : (shortcode[1] ?? '').toLowerCase();
    return `https://www.instagram.com/${kind}/${shortcode[2]}/`;
  }

  const cleanPath = `/${(parts.path ?? '').replace(/^\/+|\/+$/g, '')}`;
  return cleanPath === '/' ? 'https://www.instagram.com/' : `https://www.instagram.com${cleanPath}/`;
}

export function isInstagramUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const parts = parseUrl(url);
  if (!parts) return false;
  let host = parts.host.toLowerCase();
  if (host.startsWith('m.')) host = host.slice(2);
  if (host === 'instagr.am') host = 'instagram.com';
  return host === 'instagram.com' || host.endsWith('.instagram.com');
}

/** 텍스트 안의 첫 링크. 인스타 공유는 보통 "캡션…\nhttps://www.instagram.com/reel/…" 형태다. */
export function extractFirstUrl(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  if (!value) return null;
  const match = /(?:https?:\/\/|www\.)[^\s<>"']+/i.exec(value);
  if (!match) return null;
  return match[0].replace(/[.,)\]]+$/, '');
}

/** 링크를 걷어낸 나머지(=캡션 후보). */
export function stripUrls(text: string | null | undefined): string {
  const value = text ?? '';
  if (!value.trim()) return '';
  return value
    .replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export interface SharedIntentInput {
  text?: string | null;
  webUrl?: string | null;
  meta?: { title?: string | null } | null;
}

export type ShareSource = 'instagram' | 'web' | 'text' | 'empty';

export interface SharedPayload {
  /** 정규화된 링크. 없으면 null. */
  url: string | null;
  /** 링크를 제외한 캡션 텍스트. 없으면 ''. */
  caption: string;
  /** 공유 시트가 넘긴 원문. */
  sharedText: string;
  isInstagram: boolean;
  source: ShareSource;
  hasCaption: boolean;
}

/**
 * 공유 시트 값 → 추출 요청 입력.
 * - iOS: webUrl 이 채워지고 text 에 캡션+링크가 함께 올 수 있다.
 * - Android(갤럭시): 대개 text 에 "캡션 … https://…" 한 덩어리로 온다.
 */
export function parseSharedIntent(input: SharedIntentInput): SharedPayload {
  const sharedText = (input.text ?? '').trim();
  const webUrl = (input.webUrl ?? '').trim();
  const candidate = webUrl || extractFirstUrl(sharedText) || '';
  const url = candidate ? normalizeShareUrl(candidate) : null;
  const caption = stripUrls(sharedText);
  const isInstagram = isInstagramUrl(url);
  const source: ShareSource = url ? (isInstagram ? 'instagram' : 'web') : caption ? 'text' : 'empty';
  return { url, caption, sharedText, isInstagram, source, hasCaption: caption.length > 0 };
}

export function describeShareSource(payload: SharedPayload | null): string {
  if (!payload) return '';
  switch (payload.source) {
    case 'instagram':
      return '인스타그램 링크';
    case 'web':
      return '웹 링크';
    case 'text':
      return '공유한 텍스트';
    default:
      return '공유한 내용 없음';
  }
}

// --------------------------------------------------------------------------- //
// 딥링크 (`pinmap://share?url=…&text=…`)
// --------------------------------------------------------------------------- //
export interface ShareDeepLink {
  url: string | null;
  text: string | null;
  title: string | null;
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** 웹의 `/share?url=&text=` 와 같은 역할을 하는 앱 딥링크. 아니면 null. */
export function parseShareDeepLink(raw: string | null | undefined): ShareDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const queryIndex = value.indexOf('?');
  if (queryIndex < 0) return null;
  if (!/^pinmap:\/\/(share)?\/?$/i.test(value.slice(0, queryIndex))) return null;

  const params = new Map<string, string>();
  for (const pair of value.slice(queryIndex + 1).split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const val = eq < 0 ? '' : pair.slice(eq + 1);
    params.set(decodeParam(key), decodeParam(val));
  }
  const url = params.get('url')?.trim() || null;
  const text = params.get('text')?.trim() || null;
  const title = params.get('title')?.trim() || null;
  if (!url && !text) return null;
  return { url, text, title };
}

// --------------------------------------------------------------------------- //
// 숫자·메뉴·태그
// --------------------------------------------------------------------------- //
export function formatNumber(value: number): string {
  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatPrice(price: number | null | undefined): string {
  if (price === null || price === undefined) return '';
  return `${formatNumber(price)}원`;
}

export function parsePrice(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const value = Number(digits);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
  return value;
}

const MENU_LINE = /^(.*?)[\s:·/|,-]*([0-9][0-9,]{2,9})\s*원?$/;

/** "팡도르 7,000원" 처럼 한 줄에 하나. 가격이 없으면 이름만 남긴다. */
export function parseMenuLines(value: string): MenuItem[] {
  return (value ?? '')
    .split('\n')
    .map((line) => line.trim().replace(/^[-•*]\s*/, ''))
    .filter((line) => line.length > 0)
    .slice(0, MAX_MENUS)
    .map((line) => {
      const match = MENU_LINE.exec(line);
      const name = (match?.[1] ?? line).trim().slice(0, 40);
      const price = match ? parsePrice(match[2] ?? '') : null;
      return { name: name || line.slice(0, 40), price };
    })
    .filter((item) => item.name.length > 0);
}

export function formatMenuLines(menus: MenuItem[] | null | undefined): string {
  return (menus ?? [])
    .map((item) => (item.price === null || item.price === undefined ? item.name : `${item.name} ${formatPrice(item.price)}`))
    .join('\n');
}

export function clampTags(tags: string[] | null | undefined, vocab?: string[]): string[] {
  const seen: string[] = [];
  for (const raw of tags ?? []) {
    const tag = String(raw ?? '').trim();
    if (!tag) continue;
    if (vocab && vocab.length > 0 && !vocab.includes(tag)) continue;
    if (!seen.includes(tag)) seen.push(tag);
    if (seen.length >= MAX_TAGS) break;
  }
  return seen;
}

// --------------------------------------------------------------------------- //
// 초안 → 폼 → 저장 본문
// --------------------------------------------------------------------------- //
export interface DraftFormValues {
  name: string;
  region: string;
  address: string;
  category: Category;
  summary: string;
  note: string;
  station: string;
  menusText: string;
  tags: string[];
  latText: string;
  lngText: string;
  coordAccuracy: CoordAccuracy | null;
}

export function formValuesFromDraft(draft: DraftPlace | null | undefined): DraftFormValues {
  return {
    name: draft?.name ?? '',
    region: draft?.region ?? '',
    address: draft?.address ?? '',
    category: draft?.category ?? '기타',
    summary: draft?.summary ?? '',
    note: draft?.note ?? '',
    station: draft?.station ?? '',
    menusText: formatMenuLines(draft?.menus),
    tags: clampTags(draft?.tags),
    latText: draft?.lat === null || draft?.lat === undefined ? '' : String(draft.lat),
    lngText: draft?.lng === null || draft?.lng === undefined ? '' : String(draft.lng),
    coordAccuracy: draft?.coord_accuracy ?? null,
  };
}

export type FieldErrors = Partial<Record<'name' | 'region' | 'address' | 'summary' | 'note' | 'station' | 'coords', string>>;

export type BuildResult =
  | { ok: true; payload: PlacePayload }
  | { ok: false; errors: FieldErrors; message: string };

function parseCoord(raw: string, min: number, max: number): number | null | 'invalid' {
  const value = raw.trim();
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return 'invalid';
  return parsed;
}

export function buildPlacePayload(
  values: DraftFormValues,
  source: { sourceUrl?: string | null; sourceText?: string | null } = {},
): BuildResult {
  const errors: FieldErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = '가게명을 입력해 주세요.';
  else if (name.length > 60) errors.name = '가게명은 60자까지 저장돼요.';
  if (values.region.trim().length > 40) errors.region = '지역은 40자까지 저장돼요.';
  if (values.address.trim().length > 120) errors.address = '주소는 120자까지 저장돼요.';
  if (values.summary.trim().length > 200) errors.summary = '한줄 소개는 200자까지 저장돼요.';
  if (values.note.trim().length > 200) errors.note = '메모는 200자까지 저장돼요.';
  if (values.station.trim().length > 60) errors.station = '가까운 역은 60자까지 저장돼요.';

  const category = CATEGORIES.includes(values.category) ? values.category : '기타';
  const lat = parseCoord(values.latText, -90, 90);
  const lng = parseCoord(values.lngText, -180, 180);
  if (lat === 'invalid' || lng === 'invalid') errors.coords = '위도(-90~90)와 경도(-180~180)를 확인해 주세요.';
  else if ((lat === null) !== (lng === null)) errors.coords = '위도와 경도는 함께 입력해 주세요.';

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, message: Object.values(errors)[0] ?? '입력값을 확인해 주세요.' };
  }

  const payload: PlacePayload = {
    name,
    region: values.region.trim() || null,
    address: values.address.trim() || null,
    category,
    menus: parseMenuLines(values.menusText),
    summary: values.summary.trim() || null,
    tags: clampTags(values.tags),
    note: values.note.trim() || null,
    station: values.station.trim() || null,
    lat: lat === 'invalid' ? null : lat,
    lng: lng === 'invalid' ? null : lng,
    source_url: source.sourceUrl ?? null,
    source_text: source.sourceText ?? null,
    coord_accuracy: values.coordAccuracy ?? (lat !== null && lng !== null ? 'manual' : null),
  };
  return { ok: true, payload };
}
