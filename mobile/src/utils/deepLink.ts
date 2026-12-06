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

/**
 * 근처 알림을 눌렀을 때의 딥링크(`pinmap://p/{placeId}`) (issue #12).
 *
 * 장소 id는 서버가 만드는 `pl_xxxxxxxx` 형태다. 다른 앱 스킴·경로와 섞이지 않게
 * `p` 세그먼트만 받는다.
 */
export interface PlaceDeepLink {
  placeId: string;
}

export function buildPlaceDeepLink(placeId: string): string {
  return `pinmap://p/${placeId}`;
}

/** 장소 딥링크면 `{ placeId }`, 아니면 null. */
export function parsePlaceDeepLink(raw: string | null | undefined): PlaceDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const match = /^pinmap:\/{0,3}p\/([^/?#]+)/i.exec(value);
  if (!match || !match[1]) return null;
  const placeId = decodeURIComponent(match[1]).trim();
  return /^[A-Za-z0-9_-]{3,64}$/.test(placeId) ? { placeId } : null;
}

/**
 * 공유된 장소 하나(`/p/{slug}`) 링크 (3단계 #20).
 *
 * 서버가 `/p/{slug}` 페이지에서 `pinmap://p/{slug}` 를 내보낸다. 알림의 장소 id(`pl_...`)와
 * 경로가 같으므로, slug 문자 집합(0·o·1·l·i 제외)에 맞는 값만 장소 공유로 본다.
 */
export interface SharedPlaceDeepLink {
  slug: string;
}

export function buildSharedPlaceDeepLink(slug: string): string {
  return `pinmap://p/${slug.trim().toLowerCase()}`;
}

export function parseSharedPlaceDeepLink(raw: string | null | undefined): SharedPlaceDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const appLink = /^pinmap:\/{0,3}p\/([^/?#]+)/i.exec(value);
  const webLink = /^https?:\/\/[^/?#]+\/p\/([^/?#]+)/i.exec(value);
  const slug = normalizeSlug((appLink ?? webLink)?.[1]);
  return slug ? { slug } : null;
}

/**
 * 파티 초대 링크(`pinmap://party/{code}`, `https://…/party/{code}`) 해석.
 * 초대 코드는 6자(0·o·1·l·i 제외)이고, 대문자·`PN-` 접두사도 받아 소문자로 맞춘다.
 */
export interface PartyDeepLink {
  code: string;
}

const PARTY_CODE_PATTERN = /^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/i;

function normalizeParty(raw: string | undefined | null): string | null {
  const code = (raw ?? '').trim().replace(/^pn-/i, '').replace(/\/+$/, '').toLowerCase();
  return PARTY_CODE_PATTERN.test(code) ? code : null;
}

export function buildPartyDeepLink(code: string): string {
  return `pinmap://party/${code.trim().toLowerCase()}`;
}

export function parsePartyDeepLink(raw: string | null | undefined): PartyDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const appLink = /^pinmap:\/{0,3}party\/([^/?#]+)/i.exec(value);
  if (appLink) {
    const code = normalizeParty(appLink[1]);
    return code ? { code } : null;
  }
  const webLink = /^https?:\/\/[^/?#]+\/party\/([^/?#]+)/i.exec(value);
  if (webLink) {
    const code = normalizeParty(webLink[1]);
    return code ? { code } : null;
  }
  return null;
}

/**
 * 추천코드 초대 링크(`pinmap://join?ref=PN-AB3K`, `https://…/join?ref=…`) 해석.
 * 한 링크가 파티 코드와 추천코드를 함께 담을 수도 있다: `pinmap://party/k7m2q9?ref=PN-AB3K`.
 */
export interface ReferralDeepLink {
  code: string;
}

const REFERRAL_CODE_PATTERN = /^PN-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/i;

function normalizeReferral(raw: string | null | undefined): string | null {
  let text = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!text) return null;
  if (!text.startsWith('PN-')) text = `PN-${text}`;
  return REFERRAL_CODE_PATTERN.test(text) ? text : null;
}

function queryValue(value: string, key: string): string | null {
  const match = new RegExp(`[?&]${key}=([^&#]+)`, 'i').exec(value);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function buildReferralDeepLink(code: string): string {
  return `pinmap://join?ref=${encodeURIComponent(code.trim().toUpperCase())}`;
}

export function parseReferralDeepLink(raw: string | null | undefined): ReferralDeepLink | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const code = normalizeReferral(queryValue(value, 'ref'));
  return code ? { code } : null;
}

/** 초대 링크 하나에서 파티 코드·추천코드를 함께 읽는다(없는 쪽은 null). */
export interface InviteDeepLink {
  party: PartyDeepLink | null;
  referral: ReferralDeepLink | null;
}

export function parseInviteDeepLink(raw: string | null | undefined): InviteDeepLink | null {
  const party = parsePartyDeepLink(raw);
  const referral = parseReferralDeepLink(raw);
  if (!party && !referral) return null;
  return { party, referral };
}

export function buildFolderDeepLink(code: string): string {
  return `pinmap://f/${code.trim().toLowerCase()}`;
}

export function parseFolderDeepLink(raw: string | null | undefined): { code: string } | null {
  const link = /^(?:pinmap:\/{0,3}|https?:\/\/[^/?#]+\/)f\/([a-z0-9]{8})\/?(?:[?#].*)?$/i.exec((raw ?? '').trim());
  const code = normalizeSlug(link?.[1]);
  return code ? { code } : null;
}
