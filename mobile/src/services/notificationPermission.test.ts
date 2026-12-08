import test from 'node:test';
import assert from 'node:assert/strict';
import { reminderPermissionState } from './notificationPermission';
import { NearbyReminderService, selectGeofenceTargets, type NearbyReminderAdapter } from './nearbyReminder';

test('알림 거부와 백그라운드 위치 거부를 구분한다', () => {
  assert.equal(reminderPermissionState(false, true, true), 'denied');
  assert.equal(reminderPermissionState(true, false, true), 'notifications_denied');
  assert.equal(reminderPermissionState(true, true, false), 'foreground_only');
  assert.equal(reminderPermissionState(true, true, true), 'granted');
});

test('권한이 부족하면 알림을 켜지 않고 기존 지오펜스도 중단한다', async () => {
  for (const permission of ['denied', 'notifications_denied', 'foreground_only', 'unavailable'] as const) {
    let stopped = 0;
    let started = 0;
    const adapter: NearbyReminderAdapter = {
      requestPermission: async () => permission,
      getCurrentPosition: async () => null,
      startGeofencing: async () => { started += 1; },
      stopGeofencing: async () => { stopped += 1; },
      showNotification: async () => undefined,
      onNotificationResponse: () => () => undefined,
    };
    const service = new NearbyReminderService(adapter, { read: async () => null, write: async () => undefined });
    await service.init();
    const result = await service.setEnabled(true);
    assert.equal(result.settings.enabled, false, permission);
    assert.equal(started, 0);
    assert.equal(stopped, 1);
  }
});

test('지오펜스 한도 0은 하나도 등록하지 않는다', () => {
  const places = [{ id: 'p1', name: '시험', region: null, status: 'before' as const, lat: 37, lng: 127 }];
  assert.deepEqual(selectGeofenceTargets(places, { radiusM: 300, limit: 0 }), []);
});

test('권한을 기기 설정에서 회수하면 저장된 켜짐 상태도 끈다', async () => {
  let started = 0;
  let stopped = 0;
  const service = new NearbyReminderService({
    requestPermission: async () => 'granted',
    getPermission: async () => 'notifications_denied',
    getCurrentPosition: async () => null,
    startGeofencing: async () => { started += 1; },
    stopGeofencing: async () => { stopped += 1; },
    showNotification: async () => undefined,
    onNotificationResponse: () => () => undefined,
  }, { read: async () => JSON.stringify({ enabled: true }), write: async () => undefined });
  await service.init();
  await service.syncGeofences([]);
  assert.equal(service.getSettings().enabled, false);
  assert.equal(service.getPermission(), 'notifications_denied');
  assert.equal(started, 0);
  assert.equal(stopped, 1);
});

test('NaN·무한대·범위 밖 좌표는 네이티브 지오펜스에 보내지 않는다', () => {
  for (const lat of [NaN, Infinity, 91, -91]) {
    assert.deepEqual(selectGeofenceTargets([{ id: 'p', name: '시험', region: null, status: 'before', lat, lng: 127 }], { radiusM: 300 }), []);
  }
});
