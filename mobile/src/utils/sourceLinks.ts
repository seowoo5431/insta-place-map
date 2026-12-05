/**
 * 저장한 장소의 **원본 게시물 열기**.
 *
 * 인스타·유튜브·블로그·지도·틱톡 링크를 저장해 두면, 나중에 "그 게시물 다시 보기"가
 * 필요하다. 여기서는 `source_url` + `source_platform` 만 받아
 * - 플랫폼별 버튼 글자·아이콘(`sourceOpenLabel` / `openIconFor`)
 * - 안전한 주소 검증(`safeSourceUrl`: http/https 만, `javascript:`·`data:` 등 차단)
 * - `Linking.openURL` 호출과 실패 처리(`openSourcePost`)
 * 를 맡는다. 화면은 `sourcePostTarget()` 하나로 카드에 필요한 값을 받는다.
 *
 * `https://` 주소를 그대로 열면 iOS Universal Link / Android App Link 가 동작해
 * 해당 앱이 설치돼 있으면 앱 안의 게시물로, 없으면 브라우저로 열린다.
 * 이 파일은 react-native 를 import 하지 않는다(순수 함수만 두어 node 테스트에서 그대로 검사).
 */

import { detectSourcePlatform, SOURCE_PLATFORM_LABELS, type SourcePlatform } from './shareInput';

/** 플랫폼별 버튼 글자. `web`·출처 없음은 포괄적인 한 문장을 쓴다. */
export const SOURCE_OPEN_LABELS: Record<SourcePlatform, string> = {
  instagram: '인스타그램 게시물 보기',
  youtube: '유튜브 영상 보기',
  naver_blog: '네이버 블로그 글 보기',
  kakao_map: '카카오맵에서 보기',
  naver_map: '네이버 지도에서 보기',
  tiktok: '틱톡 영상 보기',
  facebook: '페이스북 게시물 보기',
  threads: '스레드 게시물 보기',
  x: 'X 게시물 보기',
  google_map: '구글 지도에서 보기',
  web: '원본 링크 열기',
  none: '원본 링크 열기',
};

/** 플랫폼별 아이콘(Ionicons 이름). `SourceBadge` 의 출처 아이콘과 같은 표를 쓴다. */
export const SOURCE_OPEN_ICONS: Record<SourcePlatform, string> = {
  instagram: 'logo-instagram',
  youtube: 'logo-youtube',
  naver_blog: 'document-text-outline',
  kakao_map: 'map-outline',
  naver_map: 'map-outline',
  tiktok: 'logo-tiktok',
  facebook: 'logo-facebook',
  threads: 'chatbubbles-outline',
  x: 'chatbox-outline',
  google_map: 'map-outline',
  web: 'globe-outline',
  none: 'link-outline',
};

/** 카드에 함께 적는 한 줄 안내. */
export const SOURCE_OPEN_HINT = '앱이 있으면 앱으로, 없으면 브라우저로 열려요';

export const SOURCE_URL_INVALID = '원본 주소가 올바르지 않아 열 수 없어요.';
export const SOURCE_OPEN_FAILURE = '원본 게시물을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.';

/** 스킴은 http/https 만 허용하고, 공백·제어문자·꺾쇠는 주소로 보지 않는다. */
const HTTP_URL = /^https?:\/\/[^\s\u0000-\u001F<>"']+$/i;
/** 호스트는 문자·숫자·점·하이픈(과 포트)만. `https://` 만 있는 값은 걸러진다. */
const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i;

/**
 * 열어도 되는 원본 주소인지 검사한다. 통과하면 다듬은 주소, 아니면 `null`.
 * `javascript:`·`data:`·`file:`·앱 스킴(`intent:` 등)은 모두 거절한다.
 */
export function safeSourceUrl(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (!HTTP_URL.test(value)) return null;
  const rest = value.slice(value.indexOf('://') + 3);
  const host = (rest.split(/[/?#]/)[0] ?? '').toLowerCase();
  if (!host || !HOST.test(host)) return null;
  if (!/[a-z0-9]/i.test(host.replace(/\./g, ''))) return null;
  return value;
}

/** 출처 플랫폼. 값이 없거나 모르는 값이면 주소로 다시 판별한다. */
export function platformForSource(
  platform: string | null | undefined,
  url: string | null | undefined,
): SourcePlatform {
  const given = (platform ?? '').trim();
  if (given && given !== 'none' && given in SOURCE_PLATFORM_LABELS) return given as SourcePlatform;
  return detectSourcePlatform(safeSourceUrl(url) ?? url);
}

/** 플랫폼별 버튼 글자. 원본 주소가 안전하지 않으면 `null`(버튼을 숨긴다). */
export function sourceOpenLabel(
  url: string | null | undefined,
  platform: string | null | undefined,
): string | null {
  if (!safeSourceUrl(url)) return null;
  return SOURCE_OPEN_LABELS[platformForSource(platform, url)];
}

/** 버튼 아이콘(Ionicons 이름). 원본 주소가 없거나 안전하지 않으면 `link-outline`. */
export function openIconFor(
  url: string | null | undefined,
  platform: string | null | undefined,
): string {
  if (!safeSourceUrl(url)) return SOURCE_OPEN_ICONS.none;
  return SOURCE_OPEN_ICONS[platformForSource(platform, url)];
}

/** 카드에 보여 줄 도메인(`instagram.com`, `blog.naver.com`). */
export function sourceUrlDomain(url: string | null | undefined): string | null {
  const safe = safeSourceUrl(url);
  if (!safe) return null;
  const rest = safe.slice(safe.indexOf('://') + 3);
  const host = (rest.split(/[/?#]/)[0] ?? '').toLowerCase();
  if (!host) return null;
  return host.replace(/^www\./, '').replace(/^m\./, '');
}

/** `https://www.` 를 뺀 짧은 미리보기. 길면 말줄임표로 자른다. */
export function sourceUrlPreview(url: string | null | undefined, maxLength = 48): string | null {
  const safe = safeSourceUrl(url);
  if (!safe) return null;
  const body = safe
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');
  const limit = Math.max(8, maxLength);
  if (body.length <= limit) return body;
  return `${body.slice(0, limit - 1)}…`;
}

export interface SourcePostTarget {
  /** 검증을 통과한 주소(이 값을 그대로 연다). */
  url: string;
  platform: SourcePlatform;
  /** 버튼 글자. 예) `인스타그램 게시물 보기` */
  label: string;
  /** Ionicons 이름. */
  icon: string;
  /** 예) `instagram.com` */
  domain: string | null;
  /** 예) `instagram.com/reel/C8x…` */
  preview: string;
}

/**
 * 화면 카드에 필요한 값을 한 번에 만든다. 원본 주소가 없거나 안전하지 않으면 `null`.
 */
export function sourcePostTarget(
  url: string | null | undefined,
  platform: string | null | undefined,
): SourcePostTarget | null {
  const safe = safeSourceUrl(url);
  if (!safe) return null;
  const resolved = platformForSource(platform, safe);
  return {
    url: safe,
    platform: resolved,
    label: SOURCE_OPEN_LABELS[resolved],
    icon: SOURCE_OPEN_ICONS[resolved],
    domain: sourceUrlDomain(safe),
    preview: sourceUrlPreview(safe) ?? safe,
  };
}

/** `Linking` 을 그대로 쓰지 않고 테스트에서 가짜 구현을 넣을 수 있게 최소 모양만 의존한다. */
export interface SourceLinkOpener {
  openURL(url: string): Promise<unknown>;
}

export type SourceOpenResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

/**
 * 원본 게시물을 연다. 예외는 던지지 않고 안내 문구로 돌려준다(앱이 죽지 않게).
 * 주소가 안전하지 않으면 열지 않고 곧바로 실패를 돌려준다.
 */
export async function openSourcePost(
  url: string | null | undefined,
  opener: SourceLinkOpener,
): Promise<SourceOpenResult> {
  const safe = safeSourceUrl(url);
  if (!safe) return { ok: false, message: SOURCE_URL_INVALID };
  try {
    await opener.openURL(safe);
    return { ok: true, url: safe };
  } catch {
    return { ok: false, message: SOURCE_OPEN_FAILURE };
  }
}
