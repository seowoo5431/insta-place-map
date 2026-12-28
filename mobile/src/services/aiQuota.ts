/**
 * 서버가 보낸 AI 분석 한도와 광고 보상을 화면에 표시한다.
 *
 * 서버(`GET /api/billing/quota`, `429 ai_daily_limit_reached`)가 기준이다. 이 파일은
 * 그 값을 화면 문구·버튼 상태로 바꾸는 순수 계산과, 광고를 본 뒤 한도를 받는 흐름만 둔다.
 * (react-native를 import하지 않아 단위 테스트로 확인할 수 있다.)
 */

import { toUserMessage, type ApiClient } from '../api/client';
import type { AiQuota } from '../api/types';

export const AI_QUOTA_LIMIT_CODE = 'ai_daily_limit_reached';

export const REWARDED_UNAVAILABLE_MESSAGE =
  '지금은 광고를 볼 수 없어요. TestFlight·스토어 앱에서 광고를 보거나, 평생 광고 제거를 사면 AI 분석을 무제한으로 쓸 수 있어요.';
/**
 * 광고 제거를 팔지 않는 빌드(무료 출시)에서 같은 상황에 쓰는 문장.
 * 팔지 않는 상품을 권하면 "작동하지 않는 구매 안내"가 되므로 문장에서 뺀다.
 */
export const REWARDED_UNAVAILABLE_MESSAGE_NO_SALE =
  '지금은 광고를 볼 수 없어요. 앱을 다시 열거나 잠시 뒤에 한 번 더 시도해 주세요.';
export const REWARDED_NOT_COMPLETED_MESSAGE = '광고를 끝까지 봐야 보상을 받을 수 있어요. 다시 시도해 주세요.';

function knownBonus(quota: AiQuota | null): number | null {
  const bonus = quota?.rewarded_bonus;
  return typeof bonus === 'number' && Number.isSafeInteger(bonus) && bonus > 0 ? bonus : null;
}

export function rewardBenefit(quota: AiQuota | null): string {
  const bonus = knownBonus(quota);
  return bonus ? `광고를 끝까지 보면 오늘 ${bonus}번 더` : '광고를 끝까지 보면 보상을 받을 수 있어요';
}
/**
 * 공정사용 계정(평생 광고 제거·추천 7일 패스)이 하루 한도를 채웠을 때의 안내.
 * 서버(`billing.py`)의 429 문구와 같은 말 — 광고를 권하지 않는다(2026-12-24).
 */
export const FAIR_USE_LIMIT_MESSAGE = '오늘은 여기까지! 내일 다시 이용해 주세요.';

/** 광고로 한도를 늘릴 수 없는 공정사용 계정인지. */
export function isFairUseQuota(quota: AiQuota | null): boolean {
  return quota?.fair_use === true;
}

export type WatchAdResult = 'rewarded' | 'dismissed' | 'unavailable' | 'error';

export interface QuotaErrorInfo {
  /** 서버가 오류 본문에 담아 준 한도 상태(없으면 null). */
  quota: AiQuota | null;
  remaining: number;
  resetsAt: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** 오류 객체(API 오류)에서 코드를 읽는다. instanceof에 기대지 않아 테스트가 쉽다. */
export function errorCode(error: unknown): string | null {
  const code = asRecord(error)?.code;
  return typeof code === 'string' ? code : null;
}

/** `429 ai_daily_limit_reached`면 오류 본문의 남은 횟수·리셋 시각을 꺼낸다. */
export function quotaErrorInfo(error: unknown): QuotaErrorInfo | null {
  if (errorCode(error) !== AI_QUOTA_LIMIT_CODE) return null;
  const details = asRecord(asRecord(error)?.details);
  const quota = asRecord(details?.quota) as unknown as AiQuota | null;
  const remaining = typeof details?.remaining === 'number' ? details.remaining : quota?.remaining ?? 0;
  const resetsAt = typeof details?.resets_at === 'string' ? details.resets_at : quota?.resets_at ?? null;
  return { quota: quota ?? null, remaining, resetsAt };
}

export function isAiQuotaError(error: unknown): boolean {
  return quotaErrorInfo(error) !== null;
}

/**
 * 무료 한도 제목 — 12차: 벽처럼 느껴지지 않게 다듬었다("오늘 무료 AI 분석 5회를 다 썼어요" → "오늘은 여기까지!").
 * 숫자는 아래 요약 줄(`quotaSummary`)이 사실대로 알려 준다.
 */
export function quotaLimitTitle(_quota: AiQuota | null): string {
  return '오늘은 여기까지';
}

/** 남은 횟수·보상 가능 횟수 안내(숫자는 여기서만 사실대로 말한다). */
export function quotaSummary(quota: AiQuota | null): string {
  if (!quota) return '오늘의 저장 한도 정보를 확인할 수 없어요.';
  if (quota.unlimited) return '광고 제거를 산 계정이라 AI 분석을 무제한으로 쓸 수 있어요.';
  const limit = quota.limit ?? quota.fair_use_daily_limit ?? quota.daily_free_limit;
  const parts = [`오늘 ${quota.used}/${limit}번 저장`];
  if (quota.fair_use === true) {
    // 공정사용 계정은 광고로 한도를 늘릴 수 없다 — 광고 이야기를 꺼내지 않고 내일 다시 쓰라고만 알린다.
    parts.push('내일 다시 이용해 주세요');
  } else if (quota.rewards_left > 0) {
    const bonus = knownBonus(quota);
    parts.push(bonus ? `광고를 보면 ${bonus}번 더, ${quota.rewards_left}번까지` : '광고 보상을 받을 수 있어요');
  } else {
    parts.push('광고 보상은 오늘 다 받았어요');
  }
  return parts.join(' · ');
}

/** 보상 횟수를 모를 때는 버튼에서 횟수를 생략한다. */
export function rewardButtonLabel(quota: AiQuota | null): string {
  const bonus = knownBonus(quota);
  return bonus ? `광고 보고 ${bonus}번 더 저장하기` : '광고 보고 보상받기';
}

/** `2026-12-07T00:00:00+09:00` → `12월 7일 00:00`. 형식이 다르면 null. */
export function formatResetAt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const month = parsed.getMonth() + 1;
  const day = parsed.getDate();
  const hours = String(parsed.getHours()).padStart(2, '0');
  const minutes = String(parsed.getMinutes()).padStart(2, '0');
  return `${month}월 ${day}일 ${hours}:${minutes}`;
}

export interface RewardOutcome {
  ok: boolean;
  quota: AiQuota | null;
  message: string;
}

/**
 * 보상형 광고를 끝까지 본 경우에만 서버에 보상을 요청한다.
 * 광고를 못 보는 환경(Expo Go·웹·재고 없음)은 안내 문구로 돌려준다.
 */
export async function watchRewardedForQuota(
  api: Pick<ApiClient, 'claimRewardedQuota'>,
  watchAd: () => Promise<WatchAdResult>,
  currentQuota: AiQuota | null = null,
): Promise<RewardOutcome> {
  let result: WatchAdResult;
  try {
    result = await watchAd();
  } catch {
    result = 'error';
  }
  if (result === 'unavailable') {
    return { ok: false, quota: null, message: REWARDED_UNAVAILABLE_MESSAGE };
  }
  if (result !== 'rewarded') {
    const bonus = knownBonus(currentQuota);
    const message = bonus ? `광고를 끝까지 봐야 ${bonus}회가 채워져요. 다시 시도해 주세요.` : REWARDED_NOT_COMPLETED_MESSAGE;
    return { ok: false, quota: null, message };
  }
  try {
    const response = await api.claimRewardedQuota();
    return { ok: true, quota: response.quota, message: response.message };
  } catch (error) {
    return { ok: false, quota: null, message: toUserMessage(error) };
  }
}
