/**
 * `legacyCleanup.ts`의 실제 기기 연결(expo-location · expo-notifications · AsyncStorage).
 *
 * 앱을 켤 때 한 번 조용히 부른다(App.tsx). 실패해도 앱 사용에는 영향이 없다.
 * 지도 화면의 '내 위치'(사용 중 권한)와 분석 결과 알림은 이 파일에서 건드리지 않는다.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import {
  cleanupLegacyBackgroundFeatures,
  type LegacyCleanupAdapter,
  type LegacyCleanupResult,
  type ScheduledNotificationInfo,
} from './legacyCleanup';

const adapter: LegacyCleanupAdapter = {
  async hasStartedGeofencing(task) {
    return Location.hasStartedGeofencingAsync(task);
  },
  async stopGeofencing(task) {
    await Location.stopGeofencingAsync(task);
  },
  async hasStartedLocationUpdates(task) {
    // 예전 앱은 지오펜스만 썼지만, 같은 이름으로 백그라운드 위치 갱신이 남아 있으면 함께 멈춘다.
    return Location.hasStartedLocationUpdatesAsync(task);
  },
  async stopLocationUpdates(task) {
    await Location.stopLocationUpdatesAsync(task);
  },
  async removeStorageKey(key) {
    await AsyncStorage.removeItem(key);
  },
  async scheduledNotifications(): Promise<ScheduledNotificationInfo[]> {
    const items = await Notifications.getAllScheduledNotificationsAsync();
    return items.map((item) => {
      const data = (item.content?.data ?? {}) as { kind?: unknown; url?: unknown };
      return {
        identifier: item.identifier,
        kind: typeof data.kind === 'string' ? data.kind : null,
        url: typeof data.url === 'string' ? data.url : null,
      };
    });
  },
  async cancelNotification(identifier) {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  },
  async deleteNotificationChannel(channelId) {
    // 채널은 안드로이드에만 있다. iOS에서는 아무 일도 일어나지 않는다.
    if (Platform.OS !== 'android') return;
    await Notifications.deleteNotificationChannelAsync(channelId);
  },
  async readMarker(key) {
    return AsyncStorage.getItem(key);
  },
  async writeMarker(key, value) {
    await AsyncStorage.setItem(key, value);
  },
};

let pending: Promise<LegacyCleanupResult | null> | null = null;

/**
 * 업데이트 후 첫 실행에서 예전 근처 감시·스마트 알림을 정리한다(한 번만).
 * 여러 번 불려도 실제 작업은 한 번이다.
 */
export function runLegacyCleanupOnce(options: { force?: boolean } = {}): Promise<LegacyCleanupResult | null> {
  if (!pending) {
    pending = cleanupLegacyBackgroundFeatures(adapter, options).catch(() => null);
  }
  return pending;
}
