'use strict';
/**
 * 안드로이드 `<queries>` 플러그인 검사.
 *
 * Android 11+ 에서 `Linking.canOpenURL('kakaomap://…')` 이 동작하려면 매니페스트에
 * 그 스킴이 선언돼 있어야 한다. 빠지면 길찾기·스토리 공유가 조용히 웹으로 폴백한다
 * (4차 점검 #4).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { addQueries, SCHEMES, PACKAGES } = require('./withAndroidQueries.cjs')._test;

const MOBILE = join(__dirname, '..', '..');

function manifest() {
  return { queries: [{ intent: [{ action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }], data: [{ $: { 'android:scheme': 'https' } }] }] }] };
}

test('카카오맵·네이버지도·티맵·인스타 스킴을 queries 에 넣는다', () => {
  const result = addQueries(manifest());
  const schemes = result.queries[0].intent.flatMap((intent) => (intent.data || []).map((data) => data.$['android:scheme']));
  for (const scheme of ['kakaomap', 'nmap', 'tmap', 'instagram', 'instagram-stories']) {
    assert.ok(schemes.includes(scheme), `${scheme} 스킴이 없다`);
  }
  // 원래 있던 https 는 그대로 둔다.
  assert.ok(schemes.includes('https'));
  const packages = result.queries[0].package.map((entry) => entry.$['android:name']);
  for (const name of PACKAGES) assert.ok(packages.includes(name), `${name} 패키지가 없다`);
});

test('두 번 적용해도 중복되지 않는다', () => {
  const once = addQueries(manifest());
  const twice = addQueries(once);
  const schemes = twice.queries[0].intent.flatMap((intent) => (intent.data || []).map((data) => data.$['android:scheme']));
  assert.equal(schemes.filter((value) => value === 'kakaomap').length, 1);
  assert.equal(twice.queries[0].package.length, PACKAGES.length);
  assert.equal(SCHEMES.length, 5);
});

test('queries 가 아예 없어도 만든다', () => {
  const result = addQueries({});
  assert.ok(Array.isArray(result.queries));
  assert.ok(result.queries[0].intent.length >= SCHEMES.length);
});

test('app.config.ts 가 이 플러그인을 등록한다', () => {
  const config = readFileSync(join(MOBILE, 'app.config.ts'), 'utf8');
  assert.match(config, /plugins\/android-queries\/withAndroidQueries\.cjs/);
});
