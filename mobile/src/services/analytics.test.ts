import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyticsConfig,
  buildCaptureBody,
  currentDistinctId,
  identify,
  isAnalyticsEnabled,
  resetAnalyticsForTest,
  sanitizeProperties,
  track,
  trackOnce,
  type AnalyticsConfig,
} from './analytics';

/**
 * 유저 행동 분석(PostHog) — 열쇠 없으면 no-op, 열쇠가 있으면 `/capture/` 한 번.
 * 2026-12-17: SDK 대신 경량 fetch 로 준비했다. 실제 PostHog 프로젝트 키는 아직 넣지 않는다.
 */

const ON: AnalyticsConfig = { key: 'phc_test_key', host: 'https://us.i.posthog.com' };
const OFF: AnalyticsConfig = { key: null, host: 'https://us.i.posthog.com' };

interface Call {
  url: string;
  init: Record<string, unknown>;
}

function recorder(): { calls: Call[]; fetchImpl: (url: string, init: Record<string, unknown>) => unknown } {
  const calls: Call[] = [];
  return {
    calls,
    fetchImpl: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve({ ok: true, status: 200 });
    },
  };
}

test('열쇠가 없으면 아무 것도 보내지 않는다(no-op)', () => {
  resetAnalyticsForTest();
  const { calls, fetchImpl } = recorder();
  track('place_saved', { source: 'direct' }, { fetchImpl, config: OFF });
  trackOnce('extract-ok:1', 'extract_succeeded', {}, { fetchImpl, config: OFF });
  assert.equal(isAnalyticsEnabled(OFF), false);
  assert.equal(calls.length, 0);
  assert.equal(buildCaptureBody(OFF, 'place_saved', {}, new Date()), null);
});

test('열쇠가 있으면 PostHog `/capture/` 로 한 번 보낸다', () => {
  resetAnalyticsForTest();
  const { calls, fetchImpl } = recorder();
  identify('us_abc123');
  track('place_saved', { source: 'analysis' }, { fetchImpl, config: ON, at: new Date('2026-12-17T12:00:00Z') });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'https://us.i.posthog.com/capture/');
  assert.equal(calls[0]?.init.method, 'POST');
  const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
  assert.equal(body.api_key, 'phc_test_key');
  assert.equal(body.event, 'place_saved');
  assert.equal(body.timestamp, '2026-12-17T12:00:00.000Z');
  const properties = body.properties as Record<string, unknown>;
  assert.equal(properties.distinct_id, 'us_abc123');
  assert.equal(properties.source, 'analysis');
  assert.equal(properties.$lib, 'pinmap-mobile');
});

test('host 끝의 슬래시를 지우고, 환경변수 설정을 읽는다', () => {
  const previousKey = process.env.EXPO_PUBLIC_POSTHOG_KEY;
  const previousHost = process.env.EXPO_PUBLIC_POSTHOG_HOST;
  process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_env';
  process.env.EXPO_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com/';
  try {
    const config = analyticsConfig();
    assert.equal(config.key, 'phc_env');
    assert.equal(config.host, 'https://eu.i.posthog.com');
    const { calls, fetchImpl } = recorder();
    resetAnalyticsForTest();
    track('route_created', { stops: 3 }, { fetchImpl });
    assert.equal(calls[0]?.url, 'https://eu.i.posthog.com/capture/');
  } finally {
    if (previousKey === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
    else process.env.EXPO_PUBLIC_POSTHOG_KEY = previousKey;
    if (previousHost === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_HOST;
    else process.env.EXPO_PUBLIC_POSTHOG_HOST = previousHost;
  }
});

test('속성은 짧은 값만 남긴다 — 120자가 넘는 글과 객체는 버린다', () => {
  const clean = sanitizeProperties({
    source: 'paste',
    count: 2,
    ok: true,
    long: '가'.repeat(200),
    nothing: null,
    missing: undefined,
    object: { a: 1 } as unknown as string,
    '  spaced  ': 'value',
    nan: Number.NaN,
  });
  // 호출부가 넘긴 짧은 값만 남는다(주소·메모처럼 긴 글은 여기서 걸러진다).
  assert.deepEqual(clean, { source: 'paste', count: 2, ok: true, spaced: 'value' });
});

test('속성은 최대 12개까지만 싣는다', () => {
  const many: Record<string, number> = {};
  for (let index = 0; index < 20; index += 1) many[`k${index}`] = index;
  const clean = sanitizeProperties(many);
  assert.equal(Object.keys(clean).length, 12);
});

test('로그인 전에는 임의의 설치 id, 로그인하면 계정 id 로 바뀐다', () => {
  resetAnalyticsForTest();
  const anonymous = currentDistinctId();
  assert.match(anonymous, /^anon-/);
  identify('us_xyz');
  assert.equal(currentDistinctId(), 'us_xyz');
  identify(null);
  assert.match(currentDistinctId(), /^anon-/);
});

test('trackOnce 는 같은 일을 두 번 세지 않는다(폴링 응답이 여러 번 와도)', () => {
  resetAnalyticsForTest();
  const { calls, fetchImpl } = recorder();
  for (let index = 0; index < 3; index += 1) {
    trackOnce('extract-ok:job1', 'extract_succeeded', { mode: 'analysis' }, { fetchImpl, config: ON });
  }
  trackOnce('extract-failed:job2', 'extract_failed', { mode: 'analysis' }, { fetchImpl, config: ON });
  assert.equal(calls.length, 2);
});

test('보내기가 실패해도 던지지 않는다(분석은 앱을 막지 않는다)', () => {
  resetAnalyticsForTest();
  const failing = () => Promise.reject(new Error('offline'));
  assert.doesNotThrow(() => track('place_saved', {}, { fetchImpl: failing, config: ON }));
  const throwing = () => {
    throw new Error('boom');
  };
  assert.doesNotThrow(() => track('place_saved', {}, { fetchImpl: throwing, config: ON }));
});
