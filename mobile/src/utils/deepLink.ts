/**
 * 공유 지도 딥링크(`pinmap://m/{slug}`) 해석 (issue #11).
 *
 * 같은 주소가 세 가지 모습으로 들어온다.
 * - 앱 스킴: `pinmap://m/abcd2345`, `pinmap:///m/abcd2345`
 * - 유니버설 링크/웹: `https://pinmap.app/m/abcd2345`
 * - 앞뒤 공백·쿼리·해시가 붙은 형태: `pinmap://m/abcd2345?from=kakao`
 *
 * 공유 코드는 서버가 만든 짧은 코드(혼동하기 쉬운 0·o·1·l·i를 뺀 31자)지만,
 * 링크를 손으로 옮겨 적는 경우를 위해 대문자도 받아 소문자로 맞춘다.
 */

/** 서버 `db.make_share_slug`(8자)와 같은 문자 집합. 여유를 두고 4~32자를 받는다. */
const SLUG_PATTERN = /^[23456789abcdefghjkmnpqrstuvwxyz]{4,32}$/i;

export interface CollectionDeepLink {
  slug: string;
}

function normalizeSlug(raw: string | undefined | null): string | null {
  const slug = (raw ?? '').trim().replace(/\/+$/, '').toLowerCase();
  return SLUG_PATTERN.test(slug) ? slug : null;
}

/** 공유 지도 링크면 `{ slug }`, 아니면 null. */
export function parseCollectionDeepLink(raw: string | null | undefined): CollectionDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;

  // 앱 스킴: pinmap://m/{slug} · pinmap:///m/{slug}
  const appLink = /^pinmap:\/{0,3}m\/([^/?#]+)/i.exec(value);
  if (appLink) {
    const slug = normalizeSlug(appLink[1]);
    return slug ? { slug } : null;
  }

  // 유니버설 링크(웹 공유 페이지): https://…/m/{slug}
  const webLink = /^https?:\/\/[^/?#]+\/m\/([^/?#]+)/i.exec(value);
  if (webLink) {
    const slug = normalizeSlug(webLink[1]);
    return slug ? { slug } : null;
  }

  return null;
}

/** 앱에서 공유 시트로 보낼 딥링크. */
export function buildCollectionDeepLink(slug: string): string {
  return `pinmap://m/${slug}`;
}

/** 공유 링크를 남에게 보낼 때 쓰는 웹 주소(OG 미리보기가 뜨는 쪽). */
export function buildSharePageUrl(slug: string, baseUrl?: string): string {
  const base = (baseUrl ?? '').replace(/\/+$/, '');
  return base ? `${base}/m/${slug}` : `/m/${slug}`;
}
