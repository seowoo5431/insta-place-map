import test from 'node:test';
import assert from 'node:assert/strict';

import type { AiQuota } from '../api/types';
import {
  errorCode,
  formatResetAt,
  quotaErrorInfo,
  quotaLimitTitle,
  quotaSummary,
  rewardButtonLabel,
  watchRewardedForQuota,
  REWARDED_NOT_COMPLETED_MESSAGE,
  REWARDED_UNAVAILABLE_MESSAGE,
} from './aiQuota';

function quota(overrides: Partial<AiQuota> = {}): AiQuota {
  return {
    authenticated: true,
    ad_free: false,
    unlimited: false,
    day: '2026-12-06',
    used: 5,
    limit: 5,
    remaining: 0,
    daily_free_limit: 5,
    rewarded_bonus: 5,
    rewarded_today: 0,
    rewards_left: 3,
    reward_max_per_day: 3,
    reward_cooldown_seconds: 45,
    resets_at: '2026-12-07T00:00:00+09:00',
    resets_in_seconds: 3600,
    ...overrides,
  };
}

test('quotaErrorInfo: ai_daily_limit_reached의 남은 횟수·리셋 시각·quota를 읽는다', () => {
  const error = {
    status: 429,
    code: 'ai_daily_limit_reached',
    details: { code: 'ai_daily_limit_reached', remaining: 0, resets_at: '2026-12-07T00:00:00+09:00', quota: quota() },
  };
  const info = quotaErrorInfo(error);
  assert.ok(info);
  assert.equal(info.remaining, 0);
  assert.equal(info.resetsAt, '2026-12-07T00:00:00+09:00');
  assert.equal(info.quota?.daily_free_limit, 5);
});

test('quotaErrorInfo: 다른 오류에는 반응하지 않는다', () => {
  assert.equal(quotaErrorInfo({ code: 'rate_limited' }), null);
  assert.equal(quotaErrorInfo(null), null);
  assert.equal(errorCode({ code: 'ai_daily_limit_reached' }), 'ai_daily_limit_reached');
});

test('quotaLimitTitle: 벽처럼 느껴지지 않는 문장을 쓴다(12차)', () => {
  assert.equal(quotaLimitTitle(quota()), '오늘은 여기까지!');
  assert.equal(quotaLimitTitle(null), '오늘은 여기까지!');
});

test('quotaSummary: 사용량·보상 가능 횟수를 사실대로 보여 준다(12차 문장)', () => {
  assert.ok(quotaSummary(quota()).includes('5/5번 저장'));
  assert.ok(quotaSummary(quota()).includes('3번까지'));
  assert.ok(quotaSummary(quota({ rewards_left: 0 })).includes('오늘 다 받았어요'));
  assert.ok(quotaSummary(quota({ unlimited: true, ad_free: true })).includes('무제한'));
  // 한도 숫자는 서버 값(15)을 그대로 쓴다.
  assert.ok(quotaSummary(quota({ daily_free_limit: 15, limit: 15 })).includes('/15번 저장'));
});

test('rewardButtonLabel: 광고 보상 횟수를 붙인다(12차 문장)', () => {
  assert.equal(rewardButtonLabel(quota()), '광고 보고 5번 더 저장하기');
  assert.equal(rewardButtonLabel(quota({ rewarded_bonus: 3 })), '광고 보고 3번 더 저장하기');
});

test('formatResetAt: 서버 ISO 시각을 화면 문구로 바꾼다', () => {
  const label = formatResetAt('2026-12-07T00:00:00+09:00');
  assert.ok(label && /12월 7일/.test(label));
  assert.equal(formatResetAt('not-a-date'), null);
  assert.equal(formatResetAt(null), null);
});

test('watchRewardedForQuota: 광고를 못 보면 서버를 부르지 않고 안내한다', async () => {
  let called = 0;
  const api = { claimRewardedQuota: async () => { called += 1; return { granted: true, quota: quota({ limit: 10, remaining: 5 }), message: '' }; } };
  const outcome = await watchRewardedForQuota(api, async () => 'unavailable');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.message, REWARDED_UNAVAILABLE_MESSAGE);
  assert.equal(called, 0);
});

test('watchRewardedForQuota: 중간에 닫으면 보상을 받지 않는다', async () => {
  let called = 0;
  const api = { claimRewardedQuota: async () => { called += 1; return { granted: true, quota: quota(), message: '' }; } };
  const outcome = await watchRewardedForQuota(api, async () => 'dismissed');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.message, REWARDED_NOT_COMPLETED_MESSAGE);
  assert.equal(called, 0);
});

test('watchRewardedForQuota: 끝까지 보면 서버에서 +5회를 받는다', async () => {
  const api = {
    claimRewardedQuota: async () => ({
      granted: true,
      quota: quota({ rewarded_today: 1, limit: 10, remaining: 5 }),
      message: '광고 보상으로 오늘 AI 분석 5회를 더 쓸 수 있어요.',
    }),
  };
  const outcome = await watchRewardedForQuota(api, async () => 'rewarded');
  assert.equal(outcome.ok, true);
  assert.equal(outcome.quota?.remaining, 5);
  assert.ok(outcome.message.includes('5회'));
});

test('watchRewardedForQuota: 서버가 쿨다운으로 거절하면 그 문구를 보여 준다', async () => {
  const api = {
    claimRewardedQuota: async () => {
      throw Object.assign(new Error('광고 보상은 조금 뒤에 다시 받을 수 있어요.'), { code: 'rewarded_quota_cooldown' });
    },
  };
  const outcome = await watchRewardedForQuota(api, async () => 'rewarded');
  assert.equal(outcome.ok, false);
  assert.ok(outcome.message.includes('조금 뒤'));
});
