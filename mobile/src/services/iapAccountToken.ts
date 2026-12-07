/**
 * 광고 제거 결제를 계정에 묶는 순수 로직(StoreKit `appAccountToken`).
 *
 * 앱은 광고 제거를 살 때 서버가 계정마다 발급한 UUID를 구매 요청의 `appAccountToken`으로 넣는다.
 * Apple은 그 값을 서명된 거래에 함께 넣어 주므로, 영수증만 보고도 "누가 시작한 결제인지"를
 * 알 수 있다. 계정을 바꿔도 다른 계정이 그 결제의 혜택을 받으면 안 되고, 예전 결제(값이 없음)는
 * 사용자가 직접 '구매 복원'을 눌렀을 때만 적용한다.
 *
 * 이 파일은 expo 모듈을 쓰지 않는다(단위 테스트 대상).
 */

/** UUID 문자열을 비교할 수 있게 정규화한다(대소문자·공백 차이 무시). */
export function normalizeAppAccountToken(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  return text.length > 0 ? text : null;
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url 문자열 → UTF-8 텍스트. 해석할 수 없으면 null. */
export function decodeBase64UrlText(segment: string): string | null {
  const clean = (segment || '').replace(/=+$/, '');
  if (!clean) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const value = BASE64URL_ALPHABET.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    // Hermes·Node 모두 TextDecoder 를 제공한다(없으면 직접 조합).
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
  try {
    return decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

/**
 * iOS 영수증(StoreKit 서명 트랜잭션 JWS)에서 `appAccountToken`을 꺼낸다.
 * 서명은 확인하지 않는다(신뢰는 서버의 App Store Server API 검증이 얻는다). 값이 없거나
 * Android 구매 토큰처럼 JWS가 아니면 null이다.
 */
export function receiptAppAccountToken(receipt: string | null | undefined): string | null {
  const text = (receipt || '').trim();
  if (!text || text.split('.').length !== 3) return null;
  const payload = decodeBase64UrlText(text.split('.')[1] ?? '');
  if (!payload) return null;
  try {
    const body = JSON.parse(payload) as { appAccountToken?: unknown };
    return normalizeAppAccountToken(body.appAccountToken);
  } catch {
    return null;
  }
}

export type PurchaseApplyDecision =
  /** 지금 로그인한 계정의 결제다 → 적용하고 트랜잭션을 마무리한다. */
  | 'apply'
  /** 다른 계정(또는 이 계정에 발급된 적 없는 토큰)의 결제다 → 적용하지도, 마무리하지도 않는다. */
  | 'skip_mismatch'
  /** 어느 계정의 결제인지 알 수 없다(예전 결제) → 자동 적용 금지, 사용자의 '구매 복원'만. */
  | 'skip_unknown';

/**
 * 영수증을 지금 계정에 자동으로 적용해도 되는지.
 *
 * - `accountToken`: 지금 로그인한 계정의 appAccountToken(없으면 null — 아직 서버에서 못 받음).
 * - `explicit`: 사용자가 이 자리에서 직접 결제했거나 '구매 복원'을 눌렀는지.
 *   예전 결제(토큰 없음)도 이때만 적용한다.
 */
export function purchaseApplyDecision(input: {
  receiptToken: string | null;
  accountToken: string | null;
  explicit: boolean;
  /** 결제가 일어난 스토어. Android 구매 토큰에는 appAccountToken 이 없다(6차 점검 F). */
  platform?: 'ios' | 'android' | 'other' | null;
}): PurchaseApplyDecision {
  const receiptToken = normalizeAppAccountToken(input.receiptToken);
  const accountToken = normalizeAppAccountToken(input.accountToken);
  if (!receiptToken) {
    // Android(Play Billing) 구매 토큰은 JWS가 아니라 appAccountToken 을 꺼낼 수 없다.
    // Play 구매는 기기의 Play 계정에 묶여 있고 서버가 Play Developer API로 검증하므로,
    // 시트가 닫힌 뒤 늦게 온 결제라도 적용하고 acknowledge 해야 3일 뒤 자동 환불되지 않는다.
    if (input.platform === 'android') return 'apply';
    return input.explicit ? 'apply' : 'skip_unknown';
  }
  if (!accountToken) return 'skip_mismatch';
  return receiptToken === accountToken ? 'apply' : 'skip_mismatch';
}
