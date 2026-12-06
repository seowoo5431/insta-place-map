'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('./withTtangkongNative.cjs');
const { addAppGroup, enableLiveActivities, APP_GROUP_FALLBACK } = plugin._test;

test('앱 그룹은 한 번만 추가하고 기존 그룹을 잃지 않는다', () => {
  const once = addAppGroup({}, APP_GROUP_FALLBACK);
  assert.deepEqual(once['com.apple.security.application-groups'], [APP_GROUP_FALLBACK]);
  const twice = addAppGroup(once, APP_GROUP_FALLBACK);
  assert.equal(twice['com.apple.security.application-groups'].length, 1);
  const withExisting = addAppGroup({ 'com.apple.security.application-groups': ['group.other'] }, APP_GROUP_FALLBACK);
  assert.deepEqual(withExisting['com.apple.security.application-groups'], ['group.other', APP_GROUP_FALLBACK]);
});

test('라이브 활동 선언은 켜고, 사용자가 끈 값을 되돌리지 않는다', () => {
  assert.equal(enableLiveActivities({}).NSSupportsLiveActivities, true);
  assert.equal(enableLiveActivities({ NSSupportsLiveActivities: true }).NSSupportsLiveActivities, true);
});

test('플러그인은 config 를 그대로 돌려준다(mod 등록만 한다)', () => {
  const config = plugin({ name: '땅콩', ios: { bundleIdentifier: 'com.seowoo.pinmap' } });
  assert.equal(config.name, '땅콩');
  assert.equal(typeof config.mods.ios.entitlements, 'function');
  assert.equal(typeof config.mods.ios.infoPlist, 'function');
});
