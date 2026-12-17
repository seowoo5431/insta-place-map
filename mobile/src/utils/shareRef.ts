/**
 * 공유 링크에 서버가 준 ref id를 싣는다(D, 2026-12-18).
 *
 * 서버는 기존 `share_url`·`deep_link`를 그대로 두고 `share_url_ref`·`deep_link_ref`를
 * 추가로 준다(PR #134). 앱은 새 필드가 있으면 그쪽을 쓰고, 옛 서버면 기존 값을 쓴다.
 * ref id는 공유물을 가리키는 짧은 문자열(`m-<slug>`, `p-<slug>`, `f-<code>`, `party-<code>`)이고
 * 개인정보가 아니다.
 */

export interface ShareLinkFields {
  share_url?: string | null;
  share_url_ref?: string | null;
}

/** 복사·공유·화면에 쓸 주소. ref가 붙은 주소가 있으면 그것을 쓴다. */
export function shareUrlWithRef(share: ShareLinkFields): string {
  const withRef = (share.share_url_ref ?? '').trim();
  if (withRef) return withRef;
  return (share.share_url ?? '').trim();
}

/**
 * 서버가 만든 공유 문구(예: 폴더 `join_text`) 안의 주소를 ref가 붙은 주소로 바꾼다.
 *
 * 문구 전체를 앱에서 다시 쓰지 않고 주소만 바꿔, 서버 문구가 바뀌어도 앱이 뒤처지지 않게 한다.
 */
export function textWithShareRef(text: string, share: ShareLinkFields): string {
  const base = (share.share_url ?? '').trim();
  const withRef = (share.share_url_ref ?? '').trim();
  if (!text || !base || !withRef || base === withRef) return text;
  return text.split(base).join(withRef);
}
