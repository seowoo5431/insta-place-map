import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeBase64UrlText,
  normalizeAppAccountToken,
  purchaseAccountToken,
  purchaseApplyDecision,
  receiptAppAccountToken,
} from './iapAccountToken';

const TOKEN_A = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
const TOKEN_B = '11111111-2222-3333-4444-555555555555';

/** StoreKit 서명 트랜잭션(JWS) 모양 — payload만 base64url로 인코딩한다. */
function jws(payload: Record<string, unknown>, header = '{"alg":"ES256"}'): string {
  const encode = (text: string) =>
    Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode(header)}.${encode(JSON.stringify(payload))}.signature`;
}

test('normalizeAppAccountToken: 공백·대소문자를 맞춘다', () => {
  assert.equal(normalizeAppAccountToken(` ${TOKEN_A.toUpperCase()} `), TOKEN_A);
  assert.equal(normalizeAppAccountToken(''), null);
  assert.equal(normalizeAppAccountToken(null), null);
  assert.equal(normalizeAppAccountToken(42), null);
});

test('decodeBase64UrlText: 한글 JSON도 그대로 읽는다', () => {
  const text = JSON.stringify({ appAccountToken: TOKEN_A, name: '성심당' });
  const encoded = Buffer.from(text, 'utf8').toString('base64url');
  assert.equal(decodeBase64UrlText(encoded), text);
  assert.equal(decodeBase64UrlText('***'), null);
});

test('receiptAppAccountToken: 서명 트랜잭션의 appAccountToken을 꺼낸다', () => {
  assert.equal(receiptAppAccountToken(jws({ transactionId: '200001', appAccountToken: TOKEN_A })), TOKEN_A);
  assert.equal(receiptAppAccountToken(jws({ appAccountToken: TOKEN_A.toUpperCase() })), TOKEN_A);
});

test('receiptAppAccountToken: 값이 없는 예전 결제·Android 토큰은 null', () => {
  assert.equal(receiptAppAccountToken(jws({ transactionId: '200001' })), null);
  assert.equal(receiptAppAccountToken('play-purchase-token'), null);
  assert.equal(receiptAppAccountToken('a.b'), null);
  assert.equal(receiptAppAccountToken(null), null);
});

test('purchaseApplyDecision: 지금 계정의 결제만 자동 적용한다', () => {
  assert.equal(
    purchaseApplyDecision({ receiptToken: TOKEN_A, accountToken: TOKEN_A, explicit: false }),
    'apply',
  );
  // A가 시작한 결제가 B 로그인 상태에 도착했다 → B에게 붙이지 않고, 트랜잭션도 마무리하지 않는다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: TOKEN_A, accountToken: TOKEN_B, explicit: true }),
    'skip_mismatch',
  );
  // 내 계정 토큰을 아직 못 받았으면 함부로 붙이지 않는다(서버에서 다시 확인된다).
  assert.equal(
    purchaseApplyDecision({ receiptToken: TOKEN_A, accountToken: null, explicit: true }),
    'skip_mismatch',
  );
});

test('purchaseApplyDecision: 예전 결제는 직접 요청할 때만 적용한다', () => {
  assert.equal(purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_A, explicit: false }), 'skip_unknown');
  assert.equal(purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_A, explicit: true }), 'apply');
});

test('purchaseAccountToken: Android 구매의 obfuscatedAccountId 를 계정 식별값으로 읽는다(7차)', () => {
  assert.equal(purchaseAccountToken({ obfuscatedAccountIdAndroid: TOKEN_A.toUpperCase() }, 'play-token'), TOKEN_A);
  // 식별값 없이 시작된 예전 Play 결제는 null(자동 적용 금지).
  assert.equal(purchaseAccountToken({ obfuscatedAccountIdAndroid: null }, 'play-token'), null);
  // iOS 는 구매 필드 → 서명 거래(JWS) 순으로 읽는다.
  assert.equal(purchaseAccountToken({ appAccountToken: TOKEN_A }, 'play-token'), TOKEN_A);
  assert.equal(purchaseAccountToken({}, jws({ appAccountToken: TOKEN_B })), TOKEN_B);
});

// --------------------------------------------------------------------------- //
// A(결제 시작) → B(계정 전환) → A(복귀): Play 테스트 결제 시뮬레이션(7차 점검)
// --------------------------------------------------------------------------- //
test('Play: A가 시작한 결제는 B 로그인 상태에 적용하지 않고, A 로 돌아오면 한 번 적용한다', () => {
  const purchase = { obfuscatedAccountIdAndroid: TOKEN_A };
  const receipt = 'play-purchase-token';
  const startedByA = purchaseAccountToken(purchase, receipt);

  // 1) B 로 로그인한 채 A 의 결제가 늦게 도착했다 → 서버로 보내지도, 마무리하지도 않는다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: startedByA, accountToken: TOKEN_B, explicit: false, platform: 'android' }),
    'skip_mismatch',
  );
  // 2) 결제 시트가 열려 있어도(명시적 요청) 남의 계정 결제는 적용하지 않는다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: startedByA, accountToken: TOKEN_B, explicit: true, platform: 'android' }),
    'skip_mismatch',
  );
  // 3) A 로 복귀하면 그 계정의 결제로 확인되어 적용·승인한다(그 뒤로는 서버가 거래를 A 에 묶어 둔다).
  assert.equal(
    purchaseApplyDecision({ receiptToken: startedByA, accountToken: TOKEN_A, explicit: false, platform: 'android' }),
    'apply',
  );
});

test('Play: 계정 식별값이 없는 구형 결제는 자동 적용하지 않는다(직접 복원만)', () => {
  // 6차 F 는 Android 를 무조건 적용했지만, 그때는 늦게 온 결제가 다른 계정에 붙을 수 있었다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_B, explicit: false, platform: 'android' }),
    'skip_unknown',
  );
  // '구매 복원'을 누른 요청에서만 적용한다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_B, explicit: true, platform: 'android' }),
    'apply',
  );
  // 내 계정 토큰을 아직 못 받았어도 식별값이 있는 결제를 함부로 붙이지 않는다.
  assert.equal(
    purchaseApplyDecision({ receiptToken: TOKEN_A, accountToken: null, explicit: true, platform: 'android' }),
    'skip_mismatch',
  );
});
