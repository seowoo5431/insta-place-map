/**
 * 매장 사진(네이버·구글) 갤러리 주소 계산(2026-12-12).
 *
 * 서버는 사진 목록을 두 모양으로 준다.
 * - 네이버: 이미 절대 주소인 썸네일(`https://search.pstatic.net/...`).
 * - 구글: 사진 바이트 경로(`/venue-photos/{token}`). 이 경로는 예전 웹뷰 위젯용 HTML 이라
 *   그대로 `<Image>` 에 넣으면 그림이 아니라 문서가 온다. 그래서 `/image?w=` 를 붙인다.
 *
 * 카드에서 넘겨 보는 사진은 800px, 눌러서 크게 볼 때는 1600px(서버 상한)로 받는다.
 * 출처 링크(`credit`)는 이 계산과 상관없이 사진 아래 한 줄이 그대로 맡는다.
 */

/** 카드·갤러리에서 그리는 사진 폭(px). */
export const VENUE_PHOTO_FRAME_WIDTH = 800;
/** 전체화면으로 눌러 볼 때 받는 폭(px). 서버 `photo_thumbs.MAX_WIDTH`. */
export const VENUE_PHOTO_VIEWER_WIDTH = 1600;

/** 사진 바이트 경로인지(`/venue-photos/{token}` 또는 `/venue-photos/{token}/image`). */
function isVenuePhotoPath(url: string): boolean {
  return /\/venue-photos\/[^/?#]+(?:\/image)?(?:[?#]|$)/.test(url);
}

/**
 * 서버가 준 사진 주소 하나를 앱이 그릴 수 있는 절대 이미지 주소로 바꾼다.
 * 빈 값이면 `null`(그 자리는 넘긴다).
 */
export function venuePhotoUri(url: unknown, baseUrl: string, width: number = VENUE_PHOTO_FRAME_WIDTH): string | null {
  const raw = typeof url === 'string' ? url.trim() : '';
  if (!raw) return null;
  const base = (baseUrl || '').replace(/\/+$/, '');
  const absolute = /^https?:\/\//i.test(raw) ? raw : `${base}${raw.startsWith('/') ? '' : '/'}${raw}`;
  // 구글 사진 경로는 그림이 아니라 위젯 HTML 이므로 이미지 경로를 붙인다.
  if (/\/venue-photos\/[^/?#]+(?:[?#]|$)/.test(absolute) && !/\/venue-photos\/[^/?#]+\/image(?:[?#]|$)/.test(absolute)) {
    return `${absolute.replace(/[?#].*$/, '')}/image?w=${Math.round(width)}`;
  }
  return absolute;
}

/** 사진 목록(서버 응답)을 갤러리 주소 배열로. 빈 값·중복은 버린다. */
export function venueGalleryUris(
  urls: unknown[] | null | undefined,
  baseUrl: string,
  width: number = VENUE_PHOTO_FRAME_WIDTH,
): string[] {
  if (!Array.isArray(urls)) return [];
  const seen = new Set<string>();
  const uris: string[] = [];
  for (const url of urls) {
    const uri = venuePhotoUri(url, baseUrl, width);
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    uris.push(uri);
  }
  return uris;
}

/** 확대 보기용 주소: 같은 사진을 더 큰 폭으로(우리가 줄여 주는 사진만). */
export function venuePhotoViewerUri(uri: string, width: number = VENUE_PHOTO_VIEWER_WIDTH): string {
  if (!uri || !isVenuePhotoPath(uri)) return uri;
  if (!/\/venue-photos\/[^/?#]+\/image/.test(uri)) return uri;
  const px = Math.round(width);
  if (/[?&]w=\d+/.test(uri)) return uri.replace(/([?&])w=\d+/, `$1w=${px}`);
  return `${uri}${uri.includes('?') ? '&' : '?'}w=${px}`;
}

/** 갤러리 주소들 → 전체화면 사진 보기 항목. 캡션은 매장 이름 한 줄. */
export function venueViewerPhotos(uris: string[], name?: string | null): {
  id: string; uri: string; caption: string | null;
}[] {
  return uris
    .map((uri, index) => ({ id: `venue-${index}`, uri: venuePhotoViewerUri(uri), caption: name?.trim() || null }))
    .filter((photo) => Boolean(photo.uri));
}

/** Use only the normalized image address, with a server-only legacy widget fallback. */
export function venueSinglePhotoSource(path: unknown, baseUrl: string, width: number): {
  uri: string;
  widgetUri: string | null;
} | null {
  const uri = venuePhotoUri(path, baseUrl, width);
  if (!uri) return null;
  const root = baseUrl.replace(/\/+$/, '');
  const serverPath = root && uri.startsWith(root + '/venue-photos/') ? uri.slice(root.length) : '';
  const widgetPath = /^(\/venue-photos\/[^/?#]+)\/image(?:[?#]|$)/.exec(serverPath)?.[1];
  return { uri, widgetUri: widgetPath ? root + widgetPath : null };
}
