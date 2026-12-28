import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AD_FREE_NOT_ON_SALE_MESSAGE,
  adFreeRowState,
  canSellAdFree,
  showsAdFreeUpsell,
} from './adFreeSale';

/**
 * 2026-12-14 무료 출시용 '광고 제거' 숨김 검사.
 *
 * 결정: App Store 심사는 **눌러도 아무 일이 없는 구매 버튼**을 리젝 사유로 잡는다.
 * 사업자등록증 미제출로 유료 결제가 막혀 있으므로, 판매 중이 아니면(빌드 스위치 off 또는
 * 스토어가 상품을 안 줄 때) 앱 어디에도 구매 버튼·가격·'스토어 결제 준비 중' 안내를 남기지 않는다.
 * 대신 `PINMAP_AD_FREE_SALE=on` 한 줄로 다시 켤 수 있게 스위치를 남겨 둔다.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const MOBILE = fileURLToPath(new URL('../..', import.meta.url));
const read = (relative: string) => readFileSync(path.join(SRC, relative), 'utf8');
const readMobile = (relative: string) => readFileSync(path.join(MOBILE, relative), 'utf8');

const selling = { enabled: true, storeReady: true, adFree: false };

test('판매 판단: 스위치와 스토어 상품이 모두 준비됐을 때만 판다', () => {
  assert.equal(canSellAdFree(selling), true);
  assert.equal(canSellAdFree({ ...selling, enabled: false }), false, '무료 출시 빌드는 판매하지 않는다');
  assert.equal(canSellAdFree({ ...selling, storeReady: false }), false, '스토어가 상품을 안 주면(미승인·비활성) 팔지 않는다');
  assert.equal(canSellAdFree({ enabled: false, storeReady: false }), false);
});

test("내 정보 '광고 제거' 줄: 판매 중이면 구매, 아니면 산 계정에게만 '적용됨', 그 밖엔 숨김", () => {
  assert.equal(adFreeRowState(true, false), 'buy');
  assert.equal(adFreeRowState(true, true), 'buy');
  assert.equal(adFreeRowState(false, true), 'applied', '판매를 닫아도 이미 산 계정에는 상태를 남긴다');
  assert.equal(adFreeRowState(false, false), 'hidden', '팔지 않는 상품의 빈 줄을 남기지 않는다');
  assert.equal(adFreeRowState(false, undefined), 'hidden');
});

test('광고 슬롯·한도 시트의 권유: 팔 때만, 이미 산 계정에는 하지 않는다', () => {
  assert.equal(showsAdFreeUpsell(selling), true);
  assert.equal(showsAdFreeUpsell({ ...selling, adFree: true }), false);
  assert.equal(showsAdFreeUpsell({ ...selling, enabled: false }), false);
  assert.equal(showsAdFreeUpsell({ ...selling, storeReady: false }), false);
});

test('판매하지 않을 때의 안내는 상품·가격을 말하지 않는다', () => {
  assert.match(AD_FREE_NOT_ON_SALE_MESSAGE, /판매하지 않아요/);
  assert.doesNotMatch(AD_FREE_NOT_ON_SALE_MESSAGE, /4,900|광고 제거를 사/);
});

test("구매 시트에는 '스토어 결제 준비 중' 같은 죽은 버튼이 남지 않는다", () => {
  const sheet = read('components/AdFreeSheet.tsx');
  assert.ok(!sheet.includes('스토어 결제 준비 중'), '죽은 구매 버튼 문구가 남아 있다');
  assert.match(sheet, /\{purchaseAvailable \? `\$\{priceLabel\} · 한 번 결제` : AD_FREE_NOT_ON_SALE_MESSAGE\}|: AD_FREE_NOT_ON_SALE_MESSAGE/, '판매 중이 아니면 가격 대신 안내를 쓴다');
  // 구매 버튼은 판매 중일 때만 그린다(그 밖에는 null).
  assert.match(sheet, /\{adFree \? \([\s\S]*?\) : purchaseAvailable \? \([\s\S]*?\) : null\}/);
});

test('내 정보 설정 화면은 판매 중이 아니면 구매·복원 줄을 그리지 않는다', () => {
  const account = read('screens/AccountScreen.tsx');
  assert.match(account, /adFreeSaleVisible/);
  assert.match(account, /const adFreeRow = adFreeRowState\(adFreeSaleVisible, isAdFree\)/);
  // 광고 제거 줄은 adFreeRow 가 hidden 이면 아예 렌더하지 않는다.
  assert.match(account, /\{adFreeRow !== 'hidden' \? \(/);
  // 구매 복원은 판매 중이고 아직 안 산 계정에서만 보인다.
  assert.match(account, /\{onRestorePurchases && adFreeRow === 'buy' \? \(/);
  // 2026-12-15 미니멀 개편: 긴 하단 설명은 화면에서 걷어냈다. 그래서 판매를 닫았을 때
  // '광고 제거를 사면' 같은 판매 문구가 설정 화면 어디에도 남지 않는다.
  assert.doesNotMatch(account, /광고 제거를 사면/);
  // AI 분석 한도는 줄 오른쪽 값(오늘 X/15회 · 무제한) 하나로만 알린다(12차: 무료 15회).
  assert.match(account, /value=\{quotaText \?\? '한도 정보 없음'\}/);
});

test('한도 시트·광고 슬롯도 판매 중이 아니면 광고 제거 입구를 그리지 않는다', () => {
  const quota = read('components/AiQuotaSheet.tsx');
  assert.match(quota, /adFreeAvailable = false/, '기본값은 "팔지 않음"(심사 안전)이어야 한다');
  assert.match(quota, /\{adFreeAvailable \? \(\n\s*<PressableScale accessibilityRole="button" onPress=\{onBuyAdFree\}/);
  assert.match(quota, /REWARDED_UNAVAILABLE_MESSAGE_NO_SALE/);

  const slot = read('components/AdBannerSlot.tsx');
  assert.match(slot, /\bonUpgrade\?: \(\) => void;/, '광고 제거 입구는 선택(없으면 숨김)이어야 한다');
  const banner = read('components/AdMobBanner.tsx');
  assert.match(banner, /\bonUpgrade\?: \(\) => void;/);
});

test('앱은 판매 가능 여부를 한 곳에서 계산해 네 입구에 같이 넘긴다', () => {
  const app = readMobile('App.tsx');
  assert.match(app, /const adFreeCanSell = canSellAdFree\(adFreeSale\)/);
  assert.match(app, /visible=\{adFreeOpen && adFreeCanSell\}/);
  assert.match(app, /onUpgrade=\{adFreeUpsell \? \(\) => setAdFreeOpen\(true\) : undefined\}/);
  assert.match(app, /adFreeSaleVisible=\{adFreeCanSell\}/);
  assert.match(app, /adFreeAvailable=\{adFreeUpsell\}/);
  assert.match(app, /if \(screen === 'adFree' && !adFreeCanSell\) return;/);
  assert.match(app, /if \(!adFreeCanSell\) return;\n\s*setQuotaSheetOpen\(false\);/);
});

test('판매 스위치는 빌드 환경변수 하나로 다시 켤 수 있고, 기본은 꺼짐(무료 출시)', () => {
  const config = readMobile('app.config.ts');
  assert.match(config, /const AD_FREE_SALE_ENABLED = \['on', 'true', '1'\]\.includes\(/);
  assert.match(config, /envText\('PINMAP_AD_FREE_SALE'\)/);
  assert.match(config, /adFreeSaleEnabled: AD_FREE_SALE_ENABLED,/);
  // 기본값(환경변수 없음)이 꺼짐인지: 화이트리스트 매칭이라 빈 문자열은 false 다.
  assert.equal(['on', 'true', '1'].includes(''), false);
  assert.doesNotMatch(config, /PINMAP_AD_FREE_SALE.*!== 'false'/, '기본값이 켜짐이면 무료 출시 빌드에서 버튼이 다시 보인다');

  const runtime = read('config.ts');
  assert.match(runtime, /adFreeSaleEnabled === true/);
});
