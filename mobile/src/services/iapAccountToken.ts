/**
 * 광고 제거 결제를 계정에 묶는 순수 로직(StoreKit `appAccountToken` · Play `obfuscatedAccountId`).
 *
 * 앱은 광고 제거를 살 때 서버가 계정마다 발급한 UUID를 구매 요청의 `appAccountToken`(iOS) /
 * `obfuscatedAccountId`(Android)로 넣는다. Apple은 그 값을 서명된 거래에 함께 넣고, Play는
 * 서버 조회(`purchases.products.get`)의 `obfuscatedExternalAccountId`로 돌려준다. 그래서
 * 영수증만 보고도 "누가 시작한 결제인지"를 알 수 있다. 계정을 바꿔도 다른 계정이 그 결제의
 * 혜택을 받으면 안 되고, 식별값이 없는 예전 결제는 사용자가 직접 '구매 복원'을 눌렀을 때만 적용한다.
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

/**
 * 구매 결과에서 결제를 시작한 계정의 식별값을 꺼낸다.
 *
 * - iOS: 구매에 실린 `appAccountToken` → 서명 거래(JWS) 안의 `appAccountToken`
 * - Android: 앱이 결제를 시작할 때 넣은 `obfuscatedAccountId` 가 Play 구매에 실려
 *   `obfuscatedAccountIdAndroid` 로 돌아온다(7차 점검).
 * 값이 없으면 null(규격 이전·식별값 없이 시작된 결제)이다.
 */
export function purchaseAccountToken(
  purchase: { appAccountToken?: string | null; obfuscatedAccountIdAndroid?: string | null },
  receipt?: string | null,
): string | null {
  const direct = normalizeAppAccountToken(purchase.appAccountToken);
  const android = normalizeAppAccountToken(purchase.obfuscatedAccountIdAndroid);
  return direct ?? android ?? receiptAppAccountToken(receipt);
}

export type PurchaseApplyDecision =
  /** 지금 로그인한 계정의 결제다 → 적용하고 트랜잭션을 마무리한다. */
  | 'apply'
  /** 다른 계정(또는 이 계정에 발급된 적 없는 토큰)의 결제다 → 적용하지도, 마무리하지도 않는다. */
  | 'skip_mismatch'
  /** 어느 계정의 결제인지 알 수 없다(규격 이전 결제) → 자동 적용 금지, 사용자의 '구매 복원'만. */
  | 'skip_unknown';

/**
 * 영수증을 지금 계정에 자동으로 적용해도 되는지.
 *
 * - `receiptToken`: 구매에 실린 계정 식별값(iOS `appAccountToken` · Android `obfuscatedAccountIdAndroid`).
 * - `accountToken`: 지금 로그인한 계정의 값(없으면 null — 아직 서버에서 못 받았을 수도 있다).
 * - `explicit`: 사용자가 이 자리에서 직접 결제했거나 '구매 복원'을 눌렀는지.
 *   식별값이 없는 예전 결제도 이때만 적용한다.
 *
 * 두 스토어에 같은 규칙이다. 예전(6차 F)에는 Android 구매 토큰에 식별값이 없어 늦게 온 결제를
 * 무조건 적용했는데, 그러면 B 로 로그인한 상태에 A 의 결제가 붙을 수 있었다(7차 점검). 이제는
 * Android 도 결제를 시작할 때 식별값을 넣으므로, 값이 없는 결제는 예전 결제와 같이 다룬다.
 */
export function purchaseApplyDecision(input: {
  receiptToken: string | null;
  accountToken: string | null;
  explicit: boolean;
  /** 결제가 일어난 스토어(화면·로그용 표시). 판단은 두 스토어가 같다. */
  platform?: 'ios' | 'android' | 'other' | null;
}): PurchaseApplyDecision {
  const receiptToken = normalizeAppAccountToken(input.receiptToken);
  const accountToken = normalizeAppAccountToken(input.accountToken);
  if (!receiptToken) return input.explicit ? 'apply' : 'skip_unknown';
  if (!accountToken) return 'skip_mismatch';
  return receiptToken === accountToken ? 'apply' : 'skip_mismatch';
}
