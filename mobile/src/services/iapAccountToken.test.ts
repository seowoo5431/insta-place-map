import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeBase64UrlText,
  normalizeAppAccountToken,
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

test('purchaseApplyDecision: Android 구매 토큰은 appAccountToken 없이도 적용한다(6차 F)', () => {
  // Play 구매 토큰은 JWS 가 아니라 appAccountToken 을 꺼낼 수 없다. 기기의 Play 계정에
  // 묶인 결제이므로, 시트가 닫힌 뒤 늦게 도착해도 적용해 3일 뒤 자동 환불을 막는다.
  assert.equal(purchaseApplyDecision({ receiptToken: null, accountToken: null, explicit: false, platform: 'android' }), 'apply');
  assert.equal(purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_A, explicit: false, platform: 'android' }), 'apply');
  // iOS 는 기존 규칙을 유지한다(모르는 결제는 자동 적용하지 않는다).
  assert.equal(purchaseApplyDecision({ receiptToken: null, accountToken: TOKEN_A, explicit: false, platform: 'ios' }), 'skip_unknown');
});
