import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildEnvelope,
  buildErrorEvent,
  describeThrown,
  envelopeUrl,
  isErrorMonitoringEnabled,
  parseSentryDsn,
  parseStackFrames,
  reportError,
  resetErrorMonitoringForTest,
  sentryDsn,
} from './errorMonitoring';

/**
 * 오류 감지기(Sentry) — DSN 이 있을 때만 Envelope 한 번, 없으면 no-op.
 * 2026-12-17: 네이티브 SDK 대신 DSN 만 넣으면 켜지는 경량 전송으로 준비했다.
 */

const DSN = 'https://abc123key@o4505.ingest.sentry.io/4505123456';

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

test('DSN 을 주소·키·프로젝트 id 로 나눈다', () => {
  assert.deepEqual(parseSentryDsn(DSN), {
    origin: 'https://o4505.ingest.sentry.io',
    key: 'abc123key',
    projectId: '4505123456',
  });
  // 자체 호스팅 경로 프리픽스도 유지한다.
  assert.deepEqual(parseSentryDsn('https://k@errors.example.com/sentry/42'), {
    origin: 'https://errors.example.com/sentry',
    key: 'k',
    projectId: '42',
  });
  for (const broken of ['', null, undefined, 'not a url', 'ftp://k@host/1', 'https://host/1', 'https://@host/1']) {
    assert.equal(parseSentryDsn(broken), null, String(broken));
  }
});

test('DSN 이 없으면 꺼져 있고 아무 것도 보내지 않는다', () => {
  resetErrorMonitoringForTest();
  const { calls, fetchImpl } = recorder();
  assert.equal(isErrorMonitoringEnabled(null), false);
  assert.equal(reportError(new Error('boom'), { kind: 'global' }, { fetchImpl, dsn: null }), false);
  assert.equal(calls.length, 0);
});

test('Envelope 주소와 본문(머리·항목·이벤트 세 줄)이 맞는다', () => {
  const target = parseSentryDsn(DSN);
  assert.ok(target);
  const event = buildErrorEvent(new Error('Cannot read property length of undefined'), {
    kind: 'render',
    fatal: true,
    appVersion: '0.2.0',
    build: '1217',
    platform: 'ios',
    componentStack: 'at PlaceDetailScreen',
  });
  const envelope = buildEnvelope(target, event);
  const lines = envelope.split('\n');
  assert.equal(lines.length, 3);
  const header = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
  assert.equal(header.event_id, event.event_id);
  assert.ok(header.sent_at);
  assert.equal((JSON.parse(lines[1] ?? '') as Record<string, unknown>).type, 'event');
  const payload = JSON.parse(lines[2] ?? '') as Record<string, unknown>;
  assert.equal(payload.release, 'pinmap@0.2.0+1217');
  assert.deepEqual((payload.tags as Record<string, string>)['crash.kind'], 'render');

  const url = envelopeUrl(target);
  assert.ok(url.startsWith('https://o4505.ingest.sentry.io/api/4505123456/envelope/?'));
  assert.ok(url.includes('sentry_key=abc123key'));
});

test('외부 이벤트에서 오류 원문을 제외한다', () => {
  const event = buildErrorEvent(
    new Error('사진이 안 떠요'),
    { kind: 'global', fatal: true, appVersion: '0.2.0', build: '1217', platform: 'ios' },
    new Date('2026-12-17T12:00:00Z'),
  );
  assert.equal(event.timestamp, '2026-12-17T12:00:00.000Z');
  assert.equal(event.level, 'error');
  const exception = (event.exception as { values: Array<Record<string, unknown>> }).values[0] ?? {};
  assert.equal(exception.value, 'Error');
  assert.ok(!JSON.stringify(event).includes('사진이 안 떠요'));
  // 개인정보로 이어질 수 있는 값은 이벤트에 넣지 않는다.
  const dumped = JSON.stringify(event);
  assert.ok(!dumped.includes('@') || !/@[a-z0-9.-]+\.[a-z]{2,}/i.test(dumped), '이메일 같은 값이 섞이면 안 된다');
  assert.ok(!('user' in event));
});

test('던져진 값이 문자열·객체·순환 참조여도 메시지가 된다', () => {
  assert.equal(describeThrown('boom').message, 'boom');
  assert.equal(describeThrown({ message: 'native failure', stack: 'at a' }).message, 'native failure');
  const circular: Record<string, unknown> = { name: 'loop' };
  circular.self = circular;
  assert.equal(describeThrown(circular).message, '[object Object]');
  assert.equal(describeThrown(undefined).message, 'undefined');
});

test('스택은 오래된 호출부터 정리한다(Sentry 순서)', () => {
  const stack = [
    'Error: boom',
    '    at handleSave (App.tsx:120:9)',
    '    at PlaceDetailScreen (src/screens/PlaceDetailScreen.tsx:88:21)',
    '    at anonymous (bundle.js:1:1)',
    '    at not-a-frame',
  ].join('\n');
  const frames = parseStackFrames(stack);
  assert.equal(frames.length, 3);
  // 뒤집혀서: 마지막(가장 오래된) 호출이 첫 프레임이다.
  assert.deepEqual(frames.map((frame) => frame.function), ['anonymous', 'PlaceDetailScreen', 'handleSave']);
  assert.equal(frames[0]?.filename, 'bundle.js');
  assert.equal(frames[2]?.lineno, 120);
  assert.equal(frames[2]?.colno, 9);
  assert.deepEqual(parseStackFrames(null), []);
});

test('DSN 이 있으면 Envelope 을 한 번 POST 한다', () => {
  resetErrorMonitoringForTest();
  const { calls, fetchImpl } = recorder();
  const started = reportError(new Error('boom'), { kind: 'global', fatal: true }, { fetchImpl, dsn: DSN });
  assert.equal(started, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.init.method, 'POST');
  const headers = calls[0]?.init.headers as Record<string, string>;
  assert.equal(headers['Content-Type'], 'application/x-sentry-envelope');
  assert.ok(String(calls[0]?.url).includes('/envelope/'));
});

test('한 실행에서 보내는 오류는 20건까지다(폭주해도 요금·네트워크를 쓰지 않게)', () => {
  resetErrorMonitoringForTest();
  const { calls, fetchImpl } = recorder();
  for (let index = 0; index < 25; index += 1) {
    reportError(new Error(`boom ${index}`), { kind: 'global' }, { fetchImpl, dsn: DSN });
  }
  assert.equal(calls.length, 20);
  resetErrorMonitoringForTest();
});

test('보내기 실패는 조용히 버린다(앱을 막지 않는다)', () => {
  resetErrorMonitoringForTest();
  const failing = () => Promise.reject(new Error('offline'));
  assert.doesNotThrow(() => reportError(new Error('boom'), {}, { fetchImpl: failing, dsn: DSN }));
  const throwing = () => {
    throw new Error('boom');
  };
  assert.equal(reportError(new Error('boom'), {}, { fetchImpl: throwing, dsn: DSN }), false);
  resetErrorMonitoringForTest();
});

test('EXPO_PUBLIC_SENTRY_DSN 이 비어 있으면 켜지지 않는다', () => {
  const previous = process.env.EXPO_PUBLIC_SENTRY_DSN;
  process.env.EXPO_PUBLIC_SENTRY_DSN = '';
  try {
    assert.equal(sentryDsn(), null);
    assert.equal(isErrorMonitoringEnabled(), false);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = previous;
  }
});
test('전송 본문에는 오류 종류와 위치 번호만 남기고 자유 입력은 제외한다', () => {
  const err = new TypeError('SYN_MESSAGE');
  err.stack = 'TypeError: SYN_MESSAGE\n    at SYN_FN (https://example.invalid/SYN_PATH:34:9)';
  const target = parseSentryDsn(DSN);
  assert.ok(target);
  const custom = new Error('SYN_BODY');
  custom.name = 'SYN_NAME';
  for (const value of [err, custom, 'SYN_TEXT', { arbitrary: 'SYN_OBJ' }]) {
    const event = buildErrorEvent(value, { componentStack: 'SYN_SCREEN', platform: 'SYN_OS', appVersion: 'SYN_VER' });
    const wire = buildEnvelope(target, event);
    assert.ok(!wire.includes('SYN_'));
    if (value === err) {
      assert.match(wire, /TypeError/);
      assert.match(wire, /"lineno":34,"colno":9/);
    }
  }
});
