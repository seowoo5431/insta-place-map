/**
 * 정책·지원 페이지 주소 (issue #4).
 *
 * 서버가 `/privacy`·`/terms`·`/support` 를 직접 그리므로, 앱은 **API 주소와 같은 도메인**의
 * 페이지를 연다. 스토어 심사에 넣는 URL과 앱에서 여는 URL이 같은 문서가 된다.
 *
 * ```ts
 * legalUrl('privacy')            // https://api.example.com/privacy
 * legalUrl('terms', 'https://x') // https://x/terms
 * ```
 */

export type LegalPage = 'privacy' | 'terms' | 'support';

export const LEGAL_PATHS: Record<LegalPage, string> = {
  privacy: '/privacy',
  terms: '/terms',
  support: '/support',
};

export const LEGAL_LABELS: Record<LegalPage, string> = {
  privacy: '개인정보 처리방침',
  terms: '이용약관',
  support: '고객 지원',
};

/** `baseUrl`(기본은 앱의 API 주소) 뒤에 정책 페이지 경로를 붙인다. */
export function legalUrl(page: LegalPage, baseUrl: string): string {
  return `${(baseUrl || '').trim().replace(/\/+$/, '')}${LEGAL_PATHS[page]}`;
}
