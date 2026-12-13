import type { AISummary, Category, CoordAccuracy, DraftPlace, ExtractResponse, MenuItem, PlacePayload } from '../api/types';

const RECOVERY_NAME_SOURCES = new Set(['marker', 'label', 'json_ld', 'map_link', 'map_page', 'region_first', 'map_search']);

/**
 * 인스타그램이 로그인 벽·비공개·삭제 글로 본문을 막았을 때의 안내(2026-12-13).
 * 예전에는 "게시물 설명을 충분히 읽지 못했어요"라는 막막한 문장만 떴다. 인스타 공유는 이 경우가
 * 흔하니, 무엇이 막혔는지 말하고 **가게 이름만 넣으면 이어서 담을 수 있다**는 다음 행동을 준다.
 */
export const INSTAGRAM_BLOCKED_MESSAGE = '인스타에서 글 내용을 막아 뒀어요. 가게 이름만 입력하면 바로 찾아 담아 드릴게요!';
/** 차단된 인스타 글에서 가게 이름을 넣는 칸의 안내. */
export const INSTAGRAM_BLOCKED_PLACEHOLDER = '가게 이름만 입력해 보세요';
/** 분석 결과함(한 줄 목록)에 쓰는 짧은 차단 안내. */
export const INSTAGRAM_BLOCKED_SHORT = '인스타가 내용을 막았어요 · 가게 이름으로 찾기';
/** 차단 문구를 띄울 상황인지(인스타 링크인데 본문을 못 읽었다). */
export function isInstagramBlocked(
  extract: Pick<ExtractResponse, 'signals'> | null | undefined,
): boolean {
  return extract?.signals?.fetched_source === 'instagram_blocked';
}

export function shareLocationReviewMessage(extract: Pick<ExtractResponse, 'draft' | 'candidates' | 'signals'> | null, failed: boolean, error?: string | null): string | null {
  const signals = extract?.signals;
  if (signals?.location_review_reason === 'address_conflict') return '게시물 주소와 지도 주소가 달라요. 실제 주소를 확인해 주세요.';
  if (signals?.location_review_reason === 'map_conflict') return '공유 링크와 지도 검색이 서로 다른 장소를 가리켜요.';
  if (signals?.location_review_reason === 'multiple_matches') return '지도에서 이름이 비슷한 가게를 여러 곳 찾았어요. 동네나 주소로 검색해 주세요.';
  if (signals?.multiple_addresses || extract?.candidates?.length) return '게시물에서 장소 후보가 여러 곳 발견됐어요. 원하는 곳의 주소를 확인해 주세요.';
  if (!failed) return null;
  if (error) return error;
  // 인스타가 막은 글은 '설명을 못 읽었다'가 아니라 **무엇이 막혔는지**와 다음 길을 알려 준다.
  if (isInstagramBlocked(extract)) return INSTAGRAM_BLOCKED_MESSAGE;
  if (signals && (/_(blocked|partial)$/.test(signals.fetched_source) || (signals.has_url && !signals.text_length))) {
    return '게시물 설명을 충분히 읽지 못했어요. 설명을 추가하거나 가게를 검색해 주세요.';
  }
  if (extract?.draft.coord_accuracy === 'approx') return '동네까지만 찾았어요. 검색에서 가게의 정확한 주소를 골라 주세요.';
  return '정확한 가게 위치를 찾지 못했어요. 가게명이나 주소로 검색해 주세요.';
}

/**
 * 추출된 이름을 믿고 검색어로 써도 되는지.
 *
 * 앱은 이름이 확실할 때만 "이름 + 동네"로 검색을 채우고, 아니면 주소(또는 빈 검색어)로 넘긴다.
 * 예전에는 서버가 문장을 이름으로 채워 와도(`진짜 맛있었어요`) 그대로 검색해 엉뚱한 곳을 찾았다.
 */
export function isNameConfirmed(extract: (Pick<ExtractResponse, 'draft' | 'signals'> & {
  needs_review?: string[] | null;
}) | null): boolean {
  if (!extract) return false;
  const name = (extract.draft.name || '').trim();
  if (!name || name === '이름 미확인') return false;
  if ((extract.needs_review ?? []).includes('name')) return false;
  return RECOVERY_NAME_SOURCES.has(extract.signals.name_source);
}

/** 실패한 초안은 검색에만 쓴다. 장소가 여럿이면 어느 주소인지 먼저 고르게 한다. */
export function recoverySearchQuery(extract: (Pick<ExtractResponse, 'draft' | 'candidates'> & {
  signals: Pick<ExtractResponse['signals'], 'name_source' | 'multiple_addresses' | 'location_review_reason'>;
}) | null): string {
  if (!extract || extract.signals.multiple_addresses || extract.candidates?.length) return '';
  const multipleMatches = extract.signals.location_review_reason === 'multiple_matches';
  if (extract.signals.location_review_reason && !multipleMatches) return '';
  const { name, address, region } = extract.draft;
  if (!multipleMatches && address?.trim()) return address.trim();
  const placeName = name.trim();
  if (!placeName || placeName === '이름 미확인'
    || (!multipleMatches && !RECOVERY_NAME_SOURCES.has(extract.signals.name_source))) return '';
  const district = region?.trim();
  return district && !placeName.includes(district) ? `${placeName} ${district}` : placeName;
}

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

/** 링크 출처. 서버(`app/services/extractor.py`의 SOURCE_LABELS)와 같은 키를 쓴다. */
export type SourcePlatform =
  | 'instagram'
  | 'youtube'
  | 'naver_blog'
  | 'kakao_map'
  | 'naver_map'
  | 'tiktok'
  | 'facebook'
  | 'threads'
  | 'x'
  | 'google_map'
  | 'web'
  | 'none';

export const SOURCE_PLATFORM_LABELS: Record<SourcePlatform, string> = {
  instagram: '인스타그램',
  youtube: '유튜브',
  naver_blog: '네이버 블로그',
  kakao_map: '카카오맵',
  naver_map: '네이버 지도',
  tiktok: '틱톡',
  facebook: '페이스북',
  threads: '스레드',
  x: 'X',
  google_map: '구글 지도',
  web: '웹',
  none: '직접 입력',
};

/** 호스트 표. 감지·정규화가 같은 표를 본다(서버와 같은 규칙). */
const SOURCE_HOSTS: Record<Exclude<SourcePlatform, 'none'>, string[]> = {
  instagram: ['instagram.com', 'instagr.am'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  naver_blog: ['blog.naver.com', 'blog.me'],
  kakao_map: ['place.map.kakao.com', 'map.kakao.com', 'kakaomap.com', 'kko.to'],
  naver_map: ['map.naver.com', 'place.naver.com', 'naver.me', 'map.naver.me'],
  tiktok: ['tiktok.com'],
  facebook: ['facebook.com', 'fb.watch'],
  threads: ['threads.net', 'threads.com'],
  x: ['x.com', 'twitter.com'],
  google_map: ['maps.app.goo.gl', 'maps.google.com'],
  web: [],
};

export const CATEGORIES: Category[] = ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];
/** 자유 태그: 서버(`app/services/tags.py`)와 같은 규칙(태그당 12자, 장소당 8개). */
export const MAX_TAGS = 8;
export const MAX_TAG_LENGTH = 12;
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

function bareHost(host: string): string {
  return ((host || '').toLowerCase().split(':')[0] ?? '').replace(/^www\./, '').replace(/^m\./, '');
}

function parseQuery(query: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const pair of (query || '').split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const value = eq < 0 ? '' : pair.slice(eq + 1);
    params.set(decodeParam(key), decodeParam(value));
  }
  return params;
}

/** 링크의 출처 플랫폼. 서버 `detect_source_platform`과 같은 결과를 낸다. */
export function detectSourcePlatform(raw: string | null | undefined): SourcePlatform {
  const value = (raw ?? '').trim();
  if (!value) return 'none';
  if (/^kakaomap:\/\//i.test(value)) return 'kakao_map';
  const parts = parseUrl(value);
  if (!parts) return 'web';
  const host = bareHost(parts.host);
  if (host === 'blog.me') return 'naver_blog';
  if (host === 'google.com' && /^\/maps(?:\/|$)/.test(parts.path)) return 'google_map';
  if (host === 'goo.gl' && parts.path.startsWith('/maps/')) return 'google_map';
  for (const [platform, hosts] of Object.entries(SOURCE_HOSTS) as [SourcePlatform, string[]][]) {
    if (hosts.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))) return platform;
  }
  return 'web';
}

function buildUrl(parts: UrlParts, query: string): string {
  return `${parts.scheme || 'https'}://${parts.host}${parts.path}${query ? `?${query}` : ''}`;
}

function trackingFreeUrl(parts: UrlParts): string {
  return buildUrl(parts, filterQuery(parts.query));
}

/** `watch?v=`, `/shorts/`, `/live/`, `youtu.be/` 어느 표기에서든 영상 id. */
function youtubeVideoId(parts: UrlParts): string | null {
  const host = bareHost(parts.host);
  const path = parts.path ?? '';
  if (host.endsWith('youtu.be')) {
    const short = /^\/([A-Za-z0-9_-]{6,})/.exec(path);
    return short?.[1] ?? null;
  }
  if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    const pathMatch = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{6,})/.exec(path);
    if (pathMatch) return pathMatch[1] ?? null;
    const video = parseQuery(parts.query).get('v');
    if (video && /^[A-Za-z0-9_-]{6,}$/.test(video)) return video;
  }
  return null;
}

function naverBlogRef(parts: UrlParts): { blogId: string | null; logNo: string | null } {
  const query = parseQuery(parts.query);
  let blogId = query.get('blogId') ?? null;
  let logNo = query.get('logNo') ?? null;
  const match = /^\/?([A-Za-z0-9_.-]+)\/(\d{3,})\/?$/.exec(parts.path ?? '');
  if (match) {
    blogId = match[1] ?? null;
    logNo = match[2] ?? null;
  }
  return { blogId, logNo };
}

const KAKAO_PLACE_PATTERNS = [/place\.map\.kakao\.com\/(\d+)/i, /map\.kakao\.com\/(?:p\/)?(\d+)/i, /[?&]placeId=(\d+)/i];
const NAVER_PLACE_PATTERNS = [
  /map\.naver\.com\/(?:p\/)?(?:entry\/)?place\/(\d+)/i,
  /(?:m\.)?place\.naver\.com\/(?:[a-z]+\/)?(\d+)/i,
  /map\.naver\.com\/.*?\/place\/(\d+)/i,
  /[?&](?:pid|placeId)=(\d+)/i,
];

function matchPlaceId(patterns: RegExp[], url: string): string | null {
  for (const pattern of patterns) {
    const found = pattern.exec(url);
    if (found?.[1]) return found[1];
  }
  return null;
}

function filterQuery(query: string): string {
  if (!query) return '';
  return query
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const key = decodeParam(pair.split('=')[0] ?? '').toLowerCase();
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

  const platform = detectSourcePlatform(value);

  if (platform === 'instagram') {
    let host = parts.host.toLowerCase();
    if (host.startsWith('m.')) host = host.slice(2);
    if (host === 'instagr.am') host = 'instagram.com';

    const shortcode = /^\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/.exec(parts.path);
    if (shortcode) {
      const kind = (shortcode[1] ?? '').toLowerCase() === 'reels' ? 'reel' : (shortcode[1] ?? '').toLowerCase();
      return `https://www.instagram.com/${kind}/${shortcode[2]}/`;
    }

    const cleanPath = `/${(parts.path ?? '').replace(/^\/+|\/+$/g, '')}`;
    return cleanPath === '/' ? 'https://www.instagram.com/' : `https://www.instagram.com${cleanPath}/`;
  }

  if (platform === 'youtube') {
    const video = youtubeVideoId(parts);
    return video ? `https://www.youtube.com/watch?v=${video}` : trackingFreeUrl(parts);
  }

  if (platform === 'naver_blog') {
    const { blogId, logNo } = naverBlogRef(parts);
    if (blogId && logNo) return `https://blog.naver.com/${blogId}/${logNo}`;
    return trackingFreeUrl(parts).replace('://m.blog.naver.com', '://blog.naver.com');
  }

  if (platform === 'tiktok') {
    const post = /^\/@([\w.]+)\/(video|photo)\/(\d+)\/?$/.exec(parts.path);
    if (post) return `https://www.tiktok.com/@${post[1]}/${post[2]}/${post[3]}`;
  }

  if (platform === 'kakao_map' || platform === 'naver_map') {
    const url = trackingFreeUrl(parts);
    if (platform === 'kakao_map') {
      const id = matchPlaceId(KAKAO_PLACE_PATTERNS, url);
      if (id) return `https://place.map.kakao.com/${id}`;
    } else {
      const id = matchPlaceId(NAVER_PLACE_PATTERNS, url);
      if (id) {
        const params = parseQuery(parts.query);
        const coordinateKeys = ['lat', 'lng', 'y', 'x'];
        const coordinates = coordinateKeys.flatMap((key) => {
          const value = params.get(key);
          return value ? [`${key}=${encodeURIComponent(value)}`] : [];
        });
        return `https://map.naver.com/p/entry/place/${id}${coordinates.length ? `?${coordinates.join('&')}` : ''}`;
      }
    }
    return url;
  }

  return trackingFreeUrl(parts);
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
  /** 네이티브 공유 모듈이 본문에서 첫 링크를 골라 webUrl에도 넣는 경우. */
  preferPlatformLink?: boolean;
}

export type ShareSource = 'instagram' | 'web' | 'text' | 'empty';

export function publicShareTitle(value?: string | null): string | undefined {
  const title = value?.replace(/\s+/g, ' ').trim();
  if (!title) return undefined;
  const withoutPlatform = title.replace(/\s+[|·–—-]\s+(?:instagram|youtube|tiktok|네이버 블로그|인스타그램|유튜브|틱톡)$/i, '');
  if (/^(?:(?:instagram|youtube|tiktok|naver blog|인스타그램|유튜브|틱톡|네이버 블로그)(?:\s+사진\s+및\s+동영상)?|웹|공유한 링크)$/i.test(withoutPlatform)) return undefined;
  return withoutPlatform.slice(0, 180);
}

export function analysisReceivedTime(timestamp: number, now = new Date()): string | undefined {
  const received = new Date(timestamp);
  if (!Number.isFinite(received.getTime()) || timestamp <= 0) return undefined;
  const time = received.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true });
  if (received.toDateString() === now.toDateString()) return `오늘 ${time}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (received.toDateString() === yesterday.toDateString()) return `어제 ${time}`;
  const day = received.toLocaleDateString('ko-KR', {
    year: received.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric',
  });
  return `${day} ${time}`;
}

export interface SharedPayload {
  /** 정규화된 링크. 없으면 null. */
  url: string | null;
  /** 링크를 제외한 캡션 텍스트. 없으면 ''. */
  caption: string;
  /** 공유 시트가 넘긴 원문. */
  sharedText: string;
  isInstagram: boolean;
  /** 인스타·유튜브·블로그·지도·틱톡·웹 중 어디서 왔는지. */
  platform: SourcePlatform;
  source: ShareSource;
  hasCaption: boolean;
}

export function supportedShareLinks(text: string): string[] {
  const links = [...text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"']+/gi)]
    .map(([link]) => link.replace(/[.,)\]]+$/, ''))
    .filter((link) => detectSourcePlatform(link) !== 'web')
    .map(normalizeShareUrl);
  return [...new Set(links)];
}

/**
 * 공유 시트 값 → 추출 요청 입력.
 * - iOS: webUrl 이 채워지고 text 에 캡션+링크가 함께 올 수 있다.
 * - Android(갤럭시): 대개 text 에 "캡션 … https://…" 한 덩어리로 온다.
 */
export function parseSharedIntent(input: SharedIntentInput): SharedPayload {
  const sharedText = (input.text ?? '').trim();
  const webUrl = (input.webUrl ?? '').trim();
  const platformLink = supportedShareLinks(sharedText)[0] ?? '';
  const candidate = (input.preferPlatformLink && platformLink) || webUrl || platformLink || extractFirstUrl(sharedText) || '';
  const url = candidate ? normalizeShareUrl(candidate) : null;
  const caption = stripUrls(sharedText) || stripUrls(input.meta?.title).slice(0, 300);
  const isInstagram = isInstagramUrl(url);
  const platform = detectSourcePlatform(url);
  const source: ShareSource = url ? (isInstagram ? 'instagram' : 'web') : caption ? 'text' : 'empty';
  return { url, caption, sharedText, isInstagram, platform, source, hasCaption: caption.length > 0 };
}

/** 캡션·본문을 붙여넣도록 다시 권할 만한 서버 경고(로그인 벽·본문 차단). */
const CAPTION_HINT_WORDS = ['캡션', '본문'];

/**
 * 추출이 부분 성공했을 때도 캡션 붙여넣기 카드를 띄울지.
 * 서버는 로그인 벽·본문 차단이면 `warnings`에 캡션 안내를 남긴다.
 */
export function needsCaptionForExtract(
  extract: { seek_text?: boolean; warnings?: string[] } | null | undefined,
): boolean {
  if (!extract) return false;
  if (extract.seek_text) return true;
  return (extract.warnings ?? []).some((warning) =>
    CAPTION_HINT_WORDS.some((word) => warning.includes(word)),
  );
}

export function describeShareSource(payload: SharedPayload | null): string {
  if (!payload) return '';
  switch (payload.source) {
    case 'instagram':
      return '인스타그램 링크';
    case 'web': {
      const label = SOURCE_PLATFORM_LABELS[payload.platform] ?? '웹';
      return payload.platform === 'web' ? '웹 링크' : `${label} 링크`;
    }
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

export function pricedVenueMenus(menus: readonly MenuItem[]): { name: string; price: number }[] {
  const byName = new Map<string, { name: string; price: number }>();
  const conflicts = new Set<string>();
  for (const { name: label, price } of menus) {
    const name = label.trim();
    const key = name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    if (!key || /^(대표메뉴|메뉴|가격|미확인|정보없음|없음|[-–—]+)$/.test(key)) continue;
    if (typeof price !== 'number' || !Number.isSafeInteger(price) || price <= 0) continue;
    const previous = byName.get(key);
    if (!previous) byName.set(key, { name, price });
    else if (previous.price !== price) conflicts.add(key);
  }
  return [...byName].filter(([key]) => !conflicts.has(key)).map(([, menu]) => menu);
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

/**
 * 자유 태그 정리: 앞의 `#`·중복·너무 긴 값을 걷어내고 최대 8개.
 * `vocab`은 예전 호출부 호환용이며, 더 이상 사전에 없는 태그를 버리지 않는다.
 */
export function clampTags(tags: string[] | null | undefined, _vocab?: string[]): string[] {
  const seen: string[] = [];
  for (const raw of tags ?? []) {
    const tag = String(raw ?? '').replace(/^[#＃\s]+/, '').replace(/\s+/g, ' ').trim();
    if (!tag || tag.length > MAX_TAG_LENGTH) continue;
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
  /** 세부 업종(초안의 `category_detail`). 저장하면 `sub_category`로 간다(5차 점검 F3). */
  subCategory: string;
  summary: string;
  note: string;
  station: string;
  menusText: string;
  tags: string[];
  latText: string;
  lngText: string;
  coordAccuracy: CoordAccuracy | null;
}

/** 저장 폼을 채울 수 있는 초안. 캡처처럼 이름이 비어 있을 수 있는 초안도 받는다. */
export type DraftInput = Omit<Partial<DraftPlace>, 'name'> & { name?: string | null };

export function formValuesFromDraft(draft: DraftInput | null | undefined): DraftFormValues {
  return {
    name: draft?.name ?? '',
    region: draft?.region ?? '',
    address: draft?.address ?? '',
    category: draft?.category ?? '기타',
    // 초안은 세부 업종을 `category_detail`로 준다. 저장 페이로드는 `subCategory`로 받는다.
    subCategory: draft?.category_detail ?? '',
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

/**
 * 서버 초안에서 사람이 고친 값이 있는지(나가기 전에 확인창을 띄울지) 판단한다.
 *
 * 초안이 없으면(직접 입력 화면) 비교할 기준이 없으므로 `false`.
 * 공백만 다른 경우는 고친 것으로 보지 않는다(가게명·지역·주소 등은 앞뒤 공백을 버린 뒤 비교).
 */
export function draftFormChanged(
  baseline: DraftFormValues | null | undefined,
  values: DraftFormValues,
): boolean {
  if (!baseline) return false;
  const text = (pair: [string, string]) => pair[0].trim() === pair[1].trim();
  const same =
    text([baseline.name, values.name]) &&
    text([baseline.region, values.region]) &&
    text([baseline.address, values.address]) &&
    text([baseline.summary, values.summary]) &&
    text([baseline.note, values.note]) &&
    text([baseline.station, values.station]) &&
    text([baseline.menusText, values.menusText]) &&
    baseline.category === values.category &&
    baseline.subCategory === values.subCategory &&
    baseline.latText.trim() === values.latText.trim() &&
    baseline.lngText.trim() === values.lngText.trim() &&
    baseline.coordAccuracy === values.coordAccuracy &&
    baseline.tags.join('\u0000') === values.tags.join('\u0000');
  return !same;
}

export type BuildResult =
  | { ok: true; payload: PlacePayload }
  | { ok: false; errors: FieldErrors; message: string };

function platformForSave(value: string | null | undefined): SourcePlatform | null {
  return value && value !== 'none' && value in SOURCE_PLATFORM_LABELS ? (value as SourcePlatform) : null;
}

function parseCoord(raw: string, min: number, max: number): number | null | 'invalid' {
  const value = raw.trim();
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return 'invalid';
  return parsed;
}

export function buildPlacePayload(
  values: DraftFormValues,
  source: {
    sourceUrl?: string | null;
    sourcePhotoUrl?: string | null;
    sourceText?: string | null;
    sourcePlatform?: string | null;
    /** AI 핵심 요약(있으면 장소와 함께 저장해 상세에서 다시 보여 준다). */
    aiSummary?: AISummary | null;
    /** 세부 업종(추출 초안의 `category_detail`, #45). */
    subCategory?: string | null;
  } = {},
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
    sub_category: source.subCategory?.trim().slice(0, 40) || null,
    menus: parseMenuLines(values.menusText),
    summary: values.summary.trim() || null,
    ai_summary: source.aiSummary ?? null,
    tags: clampTags(values.tags),
    note: values.note.trim() || null,
    station: values.station.trim() || null,
    lat: lat === 'invalid' ? null : lat,
    lng: lng === 'invalid' ? null : lng,
    source_url: source.sourceUrl ?? null,
    ...(source.sourcePhotoUrl ? { source_photo_url: source.sourcePhotoUrl } : {}),
    source_text: source.sourceText ?? null,
    source_platform: platformForSave(source.sourcePlatform),
    coord_accuracy: values.coordAccuracy ?? (lat !== null && lng !== null ? 'manual' : null),
  };
  return { ok: true, payload };
}

/** 후보를 바꾸면 이전 장소의 위치를 이어 쓰지 않는다. */
export interface ReviewCandidateInput {
  name: string;
  region: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  precision: 'exact' | 'approx' | null;
}
function candidateHasCoordinates(candidate: { lat: number | null; lng: number | null }): boolean {
  return typeof candidate.lat === 'number' && Number.isFinite(candidate.lat) && Math.abs(candidate.lat) <= 90
    && typeof candidate.lng === 'number' && Number.isFinite(candidate.lng) && Math.abs(candidate.lng) <= 180;
}
export function formValuesForCandidate(previous: DraftFormValues, candidate: ReviewCandidateInput): DraftFormValues {
  const located = candidateHasCoordinates(candidate);
  return { ...previous, name: candidate.name.trim(), region: candidate.region ?? '', address: candidate.address ?? '',
    latText: located ? String(candidate.lat) : '', lngText: located ? String(candidate.lng) : '',
    coordAccuracy: located ? (candidate.precision === 'approx' ? 'approx' : 'exact') : null };
}
/** 동명이점이 여럿이면 첫 번째 위치를 임의 적용하지 않는다. */
export function singleLocatedCandidate<T extends { lat: number | null; lng: number | null }>(items: T[]): T | null {
  return items.length === 1 && candidateHasCoordinates(items[0]!) ? items[0]! : null;
}
