/**
 * '평생 광고 제거(4,900원)' **판매 노출 결정** — 2026-12-14 무료 출시(무료+광고) 버전.
 *
 * App Store 심사는 "눌러도 아무 일이 없는 구매 버튼"을 리젝 사유로 잡는다. 그래서 판매 중이
 * 아닐 때(=`PINMAP_AD_FREE_SALE` 스위치가 꺼져 있거나, 스토어가 상품을 돌려주지 않는
 * 미승인·비활성 상태)는 구매 버튼·가격·'스토어 결제 준비 중' 안내를 화면에 **아예 그리지 않는다**.
 *
 * 입구가 네 곳(내 정보 '앱' 그룹 · AI 한도 시트 · 하단 광고 슬롯 · 구매 시트)이라, 판단을 여기
 * 한 곳에 모아 둔다. 한 곳만 조건을 빠뜨려 죽은 버튼이 남는 일을 막는다.
 *
 * 다시 켜는 법(사업자등록 → 유료 앱 계약 → 상품 승인 뒤):
 *   `PINMAP_AD_FREE_SALE=on` 으로 빌드한다(`app.config.ts` → `extra.adFreeSaleEnabled`).
 *   스위치를 켜도 스토어가 상품을 안 주면 여전히 숨긴다(심사 안전을 위해 두 겹으로 막는다).
 */

export interface AdFreeSaleState {
  /** 빌드 스위치(`AD_FREE_SALE_ENABLED`). false 면 켤 수 있는 상태여도 판매 UI 를 그리지 않는다. */
  enabled: boolean;
  /** 스토어 어댑터가 상품을 받아 왔는지(App 의 `iapReady` · `isStorePurchaseAvailable()`). */
  storeReady: boolean;
  /** 이미 광고 제거를 산 계정인지(서버 `me.user.ad_free`). */
  adFree?: boolean;
}

/** 구매 버튼(가격·구매 시트 입구)을 그려도 되는가. 둘 다 참일 때만 판다. */
export function canSellAdFree(state: AdFreeSaleState): boolean {
  return state.enabled === true && state.storeReady === true;
}

/**
 * 내 정보 '광고 제거' 줄의 상태.
 * - `buy`: 판매 중 — 가격과 함께 구매 시트로 넘긴다.
 * - `applied`: 판매는 안 하지만 이 계정은 이미 산 상태 — '적용됨'만 조용히 보여 준다(누를 것 없음).
 * - `hidden`: 그 줄 자체를 그리지 않는다.
 */
export type AdFreeRowState = 'buy' | 'applied' | 'hidden';

export function adFreeRowState(saleVisible: boolean, adFree: boolean | undefined): AdFreeRowState {
  if (saleVisible) return 'buy';
  return adFree === true ? 'applied' : 'hidden';
}

/** 하단 광고 슬롯·AI 한도 시트의 '광고 제거' 권유를 그려도 되는가(이미 산 계정에는 권하지 않는다). */
export function showsAdFreeUpsell(state: AdFreeSaleState): boolean {
  return canSellAdFree(state) && state.adFree !== true;
}

/** 판매하지 않을 때 구매 시트에 남기는 한 줄(버튼 대신). */
export const AD_FREE_NOT_ON_SALE_MESSAGE = '지금은 광고 제거 상품을 판매하지 않아요.';
