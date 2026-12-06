import test from 'node:test';
import assert from 'node:assert/strict';

import {
  courseActivityPlan,
  liveActivityAvailability,
  liveActivityMessage,
  liveActivityResultOf,
  partyActivityPlan,
} from './liveActivityPlan';

test('#53 코스 계획은 제목·장소 수·다음 장소·딥링크를 담는다', () => {
  const plan = courseActivityPlan({
    stops: [
      { name: '성수 카페', region: '성수동' },
      { name: '연무장길 산책' },
      { name: '빵집' },
    ],
    shareCode: 'abcd2345',
  });
  assert.ok(plan);
  assert.equal(plan?.kind, 'course');
  assert.equal(plan?.title, '성수 카페부터');
  assert.equal(plan?.subtitle, '3곳 코스');
  assert.equal(plan?.detail, '다음 · 연무장길 산책');
  assert.equal(plan?.deepLink, 'pinmap://m/abcd2345');
  // 한 곳이면 '지금'을 보여 준다.
  const single = courseActivityPlan({ title: '데이트', stops: [{ name: '카페', region: '성수동' }] });
  assert.equal(single?.title, '데이트');
  assert.equal(single?.detail, '지금 · 카페');
  assert.equal(courseActivityPlan({ stops: [] }), null);
});

test('#53 파티 계획은 만나는 날·멤버 수·초대 코드를 담는다', () => {
  const plan = partyActivityPlan({ title: '금요일 모임', meetDate: '2026-12-11', memberCount: 3, inviteCode: 'k7m2q9' });
  assert.equal(plan?.kind, 'party');
  assert.equal(plan?.subtitle, '2026.12.11 약속');
  assert.equal(plan?.detail, '3명이 함께 골라요');
  assert.equal(plan?.deepLink, 'pinmap://party/k7m2q9');
  const undated = partyActivityPlan({ inviteCode: 'k7m2q9' });
  assert.equal(undated?.title, '함께 고르는 중');
  assert.equal(undated?.subtitle, '오늘 함께 고르는 중');
  assert.equal(partyActivityPlan({ inviteCode: '' }), null);
});

test('#53 iOS 네이티브 모듈이 있을 때만 지원하고, 나머지는 안전하게 건너뛴다', () => {
  assert.equal(liveActivityAvailability('ios', true), true);
  assert.equal(liveActivityAvailability('ios', false), false);
  assert.equal(liveActivityAvailability('android', true), false);
  assert.equal(liveActivityAvailability('web', true), false);
  assert.match(liveActivityMessage('unsupported'), /TestFlight/);
  assert.match(liveActivityMessage('started'), /잠금화면/);
  assert.match(liveActivityMessage('failed'), /못했어요/);
});

test('네이티브 결과를 정직하게 옮긴다 — 띄우지 못했으면 띄웠다고 말하지 않는다', () => {
  assert.equal(liveActivityResultOf('started'), 'started');
  assert.equal(liveActivityResultOf('already'), 'already');
  // 위젯 확장이 없는 빌드: 예전에는 started 로 삼켜 "잠금화면에 띄웠어요"를 보여 줬다.
  assert.equal(liveActivityResultOf('unavailable'), 'unavailable');
  assert.equal(liveActivityResultOf('disabled'), 'unavailable');
  assert.equal(liveActivityResultOf('ios_too_old'), 'unavailable');
  assert.equal(liveActivityResultOf(undefined), 'failed');
  assert.equal(liveActivityResultOf('started?'), 'failed');
  assert.match(liveActivityMessage('unavailable'), /쓸 수 없어요/);
  assert.doesNotMatch(liveActivityMessage('unavailable'), /띄웠어요/);
});
