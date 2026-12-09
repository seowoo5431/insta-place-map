import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearLatestCrash,
  createCrashReport,
  describeThrown,
  formatCrashReport,
  isLeftoverFromCurrentBuild,
  latestCrash,
  parseCrashReport,
  publishCrash,
  subscribeCrash,
} from './crashReport';

/**
 * 진단 기록 — 2026-12-08 TestFlight 1200 이 시작 1.3초 만에 SIGABRT 로 죽었는데
 * 애플 로그에 예외 메시지가 남지 않아 원인을 볼 수 없었다. 그 자리를 메우는 기록이
 * 메시지·스택을 잃지 않고, 깨진 저장본에도 앱이 막히지 않는지 확인한다.
 */

test('던져진 Error 에서 메시지와 스택을 잃지 않는다', () => {
  const error = new Error('Cannot read property length of undefined');
  const described = describeThrown(error);
  assert.equal(described.message, 'Cannot read property length of undefined');
  assert.ok(described.stack && described.stack.includes('Error'));
});

test('문자열·객체·순환 참조·undefined 도 메시지가 된다', () => {
  assert.equal(describeThrown('boom').message, 'boom');
  assert.equal(describeThrown({ message: 'native failure', stack: 'at a' }).message, 'native failure');
  assert.equal(describeThrown({ message: 'native failure', stack: 'at a' }).stack, 'at a');
  const circular: Record<string, unknown> = { name: 'loop' };
  circular.self = circular;
  assert.equal(describeThrown(circular).message, '[object Object]');
  assert.equal(describeThrown(undefined).message, 'undefined');
  assert.equal(describeThrown('').message, '알 수 없는 오류');
});

test('기록에는 실행 정보·종류·치명 여부가 함께 남는다', () => {
  const now = new Date('2026-12-09T00:12:34.000Z');
  const report = createCrashReport({
    kind: 'render', fatal: true, error: new Error('render failed'),
    componentStack: '\n  in Root\n  in App', appVersion: '0.2.0', build: '1201', platform: 'ios',
    now, id: 'fixed',
  });
  assert.equal(report.id, 'fixed');
  assert.equal(report.at, '2026-12-09T00:12:34.000Z');
  assert.equal(report.kind, 'render');
  assert.equal(report.fatal, true);
  assert.equal(report.message, 'render failed');
  assert.equal(report.appVersion, '0.2.0');
  assert.equal(report.build, '1201');
  assert.equal(report.platform, 'ios');
  assert.match(report.componentStack ?? '', /in Root/);
});

test('화면에 보여 줄 전문에는 오류·스택·컴포넌트 스택이 모두 들어간다', () => {
  const report = createCrashReport({
    kind: 'global', fatal: true, error: new Error('global boom'),
    componentStack: 'in Map', appVersion: '0.2.0', build: '1201', platform: 'ios',
    now: new Date('2026-12-09T00:12:34.000Z'), id: 'abc',
  });
  const text = formatCrashReport(report);
  assert.match(text, /\[땅콩 진단\] 전역 오류 \(치명\)/);
  assert.match(text, /앱: 0\.2\.0 \(1201\) · ios · id abc/);
  assert.match(text, /오류: global boom/);
  assert.match(text, /--- JS 스택 ---/);
  assert.match(text, /--- 컴포넌트 스택 ---/);
  assert.match(text, /in Map/);
});

test('저장본을 되살릴 수 있고, 깨진 값은 조용히 버린다', () => {
  const report = createCrashReport({
    kind: 'global', fatal: false, error: new Error('kept'), appVersion: '0.2.0', build: '1201', platform: 'ios',
    now: new Date('2026-12-09T00:12:34.000Z'), id: 'keep',
  });
  const restored = parseCrashReport(JSON.stringify(report));
  assert.deepEqual(restored, report);
  assert.equal(parseCrashReport(null), null);
  assert.equal(parseCrashReport(''), null);
  assert.equal(parseCrashReport('not json'), null);
  assert.equal(parseCrashReport('{"at":"2026-12-09T00:12:34.000Z"}'), null);
  // 알 수 없는 kind 는 전역으로, 빠진 필드는 null 로 채운다(앱을 막지 않는다).
  const loose = parseCrashReport('{"at":"2026-12-09T00:12:34.000Z","message":"m"}');
  assert.equal(loose?.kind, 'global');
  assert.equal(loose?.stack, null);
  assert.equal(loose?.build, null);
});

test('구독한 화면이 새 기록을 받는다(구독 해제 뒤에는 받지 않는다)', () => {
  clearLatestCrash();
  let calls = 0;
  const off = subscribeCrash(() => { calls += 1; });
  const report = createCrashReport({ kind: 'global', fatal: true, error: new Error('live'), now: new Date('2026-12-09T00:12:34.000Z') });
  publishCrash(report);
  assert.equal(calls, 1);
  assert.equal(latestCrash()?.message, 'live');
  off();
  publishCrash(report);
  assert.equal(calls, 1);
  clearLatestCrash();
  assert.equal(latestCrash(), null);
});

/**
 * 1201 진단 빌드가 남긴 기록(훅 개수 오류)을 고친 1202 에서 다시 띄우면
 * "또 죽었다"로 오해한다. 지금 설치된 빌드에서 난 기록만 띄운다.
 */
test('지난 실행 기록은 지금 빌드에서 난 것일 때 보여 준다', () => {
  assert.equal(isLeftoverFromCurrentBuild({ build: '1201' }, '1202'), false);
  assert.equal(isLeftoverFromCurrentBuild({ build: '1202' }, '1202'), true);
  // 지금 빌드를 알 수 없으면(값이 '?') 잃지 않고 보여 준다.
  assert.equal(isLeftoverFromCurrentBuild({ build: '1201' }, null), true);
  assert.equal(isLeftoverFromCurrentBuild({ build: null }, '1202'), false);
});
