/**
 * 업데이트 시나리오: 예전 앱(e355d20 이전)에서 근처 감시·스마트 알림을 켜 둔 채로
 * 새 버전으로 올리면, 첫 실행에서 그것만 정리되고 **분석 결과 알림은 그대로** 남는다.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ANALYSIS_CHANNEL_ID,
  LEGACY_CLEANUP_KEY,
  LEGACY_GEOFENCE_TARGETS_KEY,
  LEGACY_GEOFENCE_TASK,
  LEGACY_SMART_CHANNEL_ID,
  cleanupLegacyBackgroundFeatures,
  isAnalysisNotification,
  isLegacySmartNotification,
  type LegacyCleanupAdapter,
  type ScheduledNotificationInfo,
} from './legacyCleanup';

type Device = {
  geofencing: Set<string>;
  locationUpdates: Set<string>;
  storage: Map<string, string>;
  scheduled: ScheduledNotificationInfo[];
  channels: Set<string>;
  cancelled: string[];
  deletedChannels: string[];
  failNotifications: boolean;
};

/** 예전 앱을 쓰던 기기 상태: 지오펜스 + 스마트 알림 + (지금도 쓰는) 분석 결과 알림. */
function legacyDevice(): Device {
  return {
    geofencing: new Set([LEGACY_GEOFENCE_TASK]),
    locationUpdates: new Set<string>(),
    storage: new Map([[LEGACY_GEOFENCE_TARGETS_KEY, JSON.stringify([{ placeId: 'pl_1', lat: 37.5, lng: 127.0, radiusM: 200 }])]]),
    scheduled: [
      { identifier: 'smart:pl_1:visit', kind: 'smart-reminder', url: 'pinmap://place/pl_1' },
      { identifier: 'smart:pl_2:party', kind: 'smart-reminder', url: null },
      { identifier: 'place-analysis-local-9-1', kind: null, url: 'pinmap://analysis/job_9' },
    ],
    channels: new Set([LEGACY_SMART_CHANNEL_ID, ANALYSIS_CHANNEL_ID]),
    cancelled: [],
    deletedChannels: [],
    failNotifications: false,
  };
}

function fakeAdapter(device: Device): LegacyCleanupAdapter {
  return {
    async hasStartedGeofencing(task) { return device.geofencing.has(task); },
    async stopGeofencing(task) { device.geofencing.delete(task); },
    async hasStartedLocationUpdates(task) { return device.locationUpdates.has(task); },
    async stopLocationUpdates(task) { device.locationUpdates.delete(task); },
    async removeStorageKey(key) { device.storage.delete(key); },
    async scheduledNotifications() {
      if (device.failNotifications) throw new Error('notifications unavailable');
      return device.scheduled.map((item) => ({ ...item }));
    },
    async cancelNotification(identifier) {
      device.cancelled.push(identifier);
      device.scheduled = device.scheduled.filter((item) => item.identifier !== identifier);
    },
    async deleteNotificationChannel(channelId) {
      device.deletedChannels.push(channelId);
      device.channels.delete(channelId);
    },
    async readMarker(key) { return device.storage.get(key) ?? null; },
    async writeMarker(key, value) { device.storage.set(key, value); },
  };
}

test('업데이트 첫 실행: 예전 근처 감시·스마트 알림만 정리하고 분석 결과 알림은 남긴다', async () => {
  const device = legacyDevice();
  const result = await cleanupLegacyBackgroundFeatures(fakeAdapter(device));

  assert.equal(result.ran, true);
  assert.equal(result.stoppedGeofencing, true);
  assert.equal(result.removedTargets, true);
  assert.equal(result.cancelledSmart, 2);
  assert.equal(result.keptAnalysis, 1);
  assert.equal(result.deletedChannel, true);

  // 기기 상태
  assert.equal(device.geofencing.size, 0);
  assert.equal(device.storage.has(LEGACY_GEOFENCE_TARGETS_KEY), false);
  assert.deepEqual(device.cancelled.sort(), ['smart:pl_1:visit', 'smart:pl_2:party']);
  // 분석 결과 알림은 취소되지도, 채널이 지워지지도 않았다.
  assert.equal(device.scheduled.length, 1);
  assert.equal(device.scheduled[0]?.identifier, 'place-analysis-local-9-1');
  assert.equal(device.channels.has(ANALYSIS_CHANNEL_ID), true);
  assert.deepEqual(device.deletedChannels, [LEGACY_SMART_CHANNEL_ID]);
  // 한 번만 돌도록 마커를 남긴다.
  assert.ok(device.storage.get(LEGACY_CLEANUP_KEY));
});

test('두 번째 실행은 아무것도 건드리지 않는다(마커)', async () => {
  const device = legacyDevice();
  const adapter = fakeAdapter(device);
  await cleanupLegacyBackgroundFeatures(adapter);
  const again = await cleanupLegacyBackgroundFeatures(adapter);

  assert.equal(again.ran, false);
  assert.equal(again.cancelledSmart, 0);
  assert.equal(device.cancelled.length, 2);
});

test('force 로 다시 돌려도 지울 것이 없으면 분석 알림만 남는다', async () => {
  const device = legacyDevice();
  const adapter = fakeAdapter(device);
  await cleanupLegacyBackgroundFeatures(adapter);
  const forced = await cleanupLegacyBackgroundFeatures(adapter, { force: true });

  assert.equal(forced.ran, true);
  assert.equal(forced.cancelledSmart, 0);
  assert.equal(forced.keptAnalysis, 1);
  assert.equal(device.scheduled.length, 1);
});

test('분석 결과 알림은 data.kind 가 예전 값과 겹쳐도 지우지 않는다', async () => {
  const device = legacyDevice();
  device.scheduled = [
    { identifier: 'place-analysis-remote-1-2', kind: 'smart-reminder', url: 'pinmap://analysis/job_1' },
    { identifier: 'custom-1', kind: null, url: 'pinmap://analysis/job_2' },
    { identifier: 'smart:pl_3:visit', kind: null, url: null },
    { identifier: 'party:pl_4', kind: 'party', url: 'pinmap://party/abc' },
  ];
  const result = await cleanupLegacyBackgroundFeatures(fakeAdapter(device));

  assert.equal(result.cancelledSmart, 1);
  assert.deepEqual(device.cancelled, ['smart:pl_3:visit']);
  assert.deepEqual(device.scheduled.map((item) => item.identifier), ['place-analysis-remote-1-2', 'custom-1', 'party:pl_4']);
  assert.equal(isAnalysisNotification({ identifier: 'custom-1', kind: null, url: 'pinmap://analysis/job_2' }), true);
});

test('알림 API 가 막혀도 근처 감시는 해제하고, 마커는 남기지 않아 다음 실행에서 다시 시도한다', async () => {
  const device = legacyDevice();
  device.failNotifications = true;
  const adapter = fakeAdapter(device);

  const first = await cleanupLegacyBackgroundFeatures(adapter);
  assert.equal(first.stoppedGeofencing, true);
  assert.equal(device.geofencing.size, 0);
  assert.equal(device.storage.get(LEGACY_CLEANUP_KEY), undefined);
  // 예전 스마트 알림은 그대로지만 분석 알림도 그대로다(지우지 않았다).
  assert.equal(device.scheduled.length, 3);

  device.failNotifications = false;
  const second = await cleanupLegacyBackgroundFeatures(adapter);
  assert.equal(second.ran, true);
  assert.equal(second.cancelledSmart, 2);
  assert.ok(device.storage.get(LEGACY_CLEANUP_KEY));
});

test('새로 설치한 기기(정리할 것 없음)도 분석 알림·채널을 그대로 둔다', async () => {
  const device: Device = {
    geofencing: new Set(),
    locationUpdates: new Set(),
    storage: new Map(),
    scheduled: [{ identifier: 'place-analysis-local-1-1', kind: null, url: 'pinmap://analysis/job_1' }],
    channels: new Set([ANALYSIS_CHANNEL_ID]),
    cancelled: [],
    deletedChannels: [],
    failNotifications: false,
  };
  const result = await cleanupLegacyBackgroundFeatures(fakeAdapter(device));

  assert.equal(result.ran, true);
  assert.equal(result.stoppedGeofencing, false);
  assert.equal(result.cancelledSmart, 0);
  assert.equal(result.keptAnalysis, 1);
  assert.equal(device.scheduled.length, 1);
  assert.deepEqual(device.cancelled, []);
});

test('같은 이름으로 남은 백그라운드 위치 갱신도 함께 멈춘다', async () => {
  const device = legacyDevice();
  device.geofencing.clear();
  device.locationUpdates.add(LEGACY_GEOFENCE_TASK);
  const result = await cleanupLegacyBackgroundFeatures(fakeAdapter(device));

  assert.equal(result.stoppedGeofencing, true);
  assert.equal(device.locationUpdates.has(LEGACY_GEOFENCE_TASK), false);
});

test('스마트 알림 판별은 분석 알림·다른 알림을 스마트로 보지 않는다', () => {
  assert.equal(isLegacySmartNotification({ identifier: 'smart:x', kind: null, url: null }), true);
  assert.equal(isLegacySmartNotification({ identifier: 'x', kind: 'smart-reminder', url: null }), true);
  assert.equal(isLegacySmartNotification({ identifier: 'place-analysis-x', kind: 'smart-reminder', url: null }), false);
  assert.equal(isLegacySmartNotification({ identifier: 'party:x', kind: 'party', url: null }), false);
});
