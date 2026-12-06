import test from 'node:test';
import assert from 'node:assert/strict';

import { GOOGLE_TEST_IDS, isLiveAdUnit, resolveAdUnitId } from './adUnits';

test('광고 단위 ID가 비어 있으면 Google 공식 테스트 ID로 폴백한다', () => {
  assert.equal(resolveAdUnitId('banner', 'ios'), GOOGLE_TEST_IDS.banner.ios);
  assert.equal(resolveAdUnitId('banner', 'android'), GOOGLE_TEST_IDS.banner.android);
  assert.equal(resolveAdUnitId('rewarded', 'ios'), GOOGLE_TEST_IDS.rewarded.ios);
  assert.equal(resolveAdUnitId('rewarded', 'android', { rewardedAndroid: '   ' }), GOOGLE_TEST_IDS.rewarded.android);
  assert.equal(resolveAdUnitId('banner', 'web'), GOOGLE_TEST_IDS.banner.ios);
});

test('플랫폼별로 넣은 실제 광고 단위 ID를 쓴다', () => {
  assert.equal(
    resolveAdUnitId('rewarded', 'android', { rewardedAndroid: 'ca-app-pub-111/222', rewardedIos: 'ca-app-pub-333/444' }),
    'ca-app-pub-111/222',
  );
  assert.equal(
    resolveAdUnitId('rewarded', 'ios', { rewardedAndroid: 'ca-app-pub-111/222', rewardedIos: 'ca-app-pub-333/444' }),
    'ca-app-pub-333/444',
  );
});

test('테스트 ID와 실제 ID를 구분한다', () => {
  assert.equal(isLiveAdUnit(GOOGLE_TEST_IDS.banner.ios), false);
  assert.equal(isLiveAdUnit(GOOGLE_TEST_IDS.rewarded.android), false);
  assert.equal(isLiveAdUnit('ca-app-pub-1234/5678'), true);
});
