/**
 * 저장 장소 근처 알림 — 실제 기기 구현 (expo-location · expo-notifications · expo-task-manager).
 *
 * 단위 테스트가 닿지 않는 부분만 여기에 둔다. 판정·문구·중복 방지는 `nearbyReminder.ts`(순수 로직)에 있다.
 *
 * - 지오펜스 장소는 iOS 지역 감시 한도(20개)에 맞춰 가까운 순으로 등록하고,
 *   등록 목록을 기기에 저장해 두어 백그라운드 태스크가 장소 이름·동네를 찾을 수 있게 한다.
 * - 위치 좌표는 서버로 보내지 않는다. API 호출은 ‘지금 내 주변 확인’의 저장 장소 조회뿐이다.
 * - 위치 권한을 거부해도 지도·리스트·저장은 그대로 동작한다(이 모듈은 조용히 비활성).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { parsePlaceDeepLink } from '../utils/deepLink';
import { reminderPermissionState } from './notificationPermission';

import {
  NearbyReminderService,
  type GeofenceTarget,
  type LatLng,
  type NearbyReminderAdapter,
  type PermissionState,
  type ReminderNotification,
  type ReminderStore,
} from './nearbyReminder';

export const GEOFENCE_TASK = 'pinmap-nearby-geofence';
export const GEOFENCE_TARGETS_KEY = 'pinmap.nearbyReminder.geofences.v1';

/** 앱이 켜져 있을 때도 알림 배너를 보여 준다(포그라운드 수신). */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const store: ReminderStore = {
  read: (key) => AsyncStorage.getItem(key),
  write: (key, value) => AsyncStorage.setItem(key, value),
};

async function readTargets(): Promise<GeofenceTarget[]> {
  try {
    const raw = await AsyncStorage.getItem(GEOFENCE_TARGETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is GeofenceTarget => {
      const target = item as Partial<GeofenceTarget> | null;
      return Boolean(
        target &&
          typeof target.placeId === 'string' &&
          typeof target.lat === 'number' &&
          typeof target.lng === 'number' &&
          typeof target.radiusM === 'number',
      );
    });
  } catch {
    return [];
  }
}

const adapter: NearbyReminderAdapter = {
  async getPermission() {
    try {
      const [foreground, notifications, background] = await Promise.all([
        Location.getForegroundPermissionsAsync(),
        Notifications.getPermissionsAsync(),
        Location.getBackgroundPermissionsAsync(),
      ]);
      return reminderPermissionState(foreground.granted, notifications.granted, background.granted);
    } catch {
      return 'unavailable';
    }
  },
  async requestPermission() {
    try {
      const foreground = await Location.requestForegroundPermissionsAsync();
      if (foreground.status !== 'granted') return 'denied';
      // 알림 권한이 없으면 알림을 띄울 수 없으므로 함께 요청한다.
      const notifications = await Notifications.requestPermissionsAsync();
      if (!notifications.granted) return 'notifications_denied';
      const background = await Location.requestBackgroundPermissionsAsync();
      return reminderPermissionState(foreground.granted, notifications.granted, background.granted);
    } catch {
      // Expo Go·웹처럼 네이티브 모듈이 없는 환경.
      return 'unavailable';
    }
  },

  async getCurrentPosition(): Promise<LatLng | null> {
    try {
      const current = await Location.getForegroundPermissionsAsync();
      const permission =
        current.status === 'granted' ? current : await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') return null;
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      return { lat: position.coords.latitude, lng: position.coords.longitude };
    } catch {
      return null;
    }
  },

  async getRecentPosition(): Promise<LatLng | null> {
    const position = await Location.getLastKnownPositionAsync({ maxAge: 15 * 60 * 1000, requiredAccuracy: 1000 });
    return position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;
  },

  async startGeofencing(targets: GeofenceTarget[]) {
    if (!targets.length) return;
    const text = JSON.stringify(targets);
    const current = await AsyncStorage.getItem(GEOFENCE_TARGETS_KEY);
    if (current === text && await Location.hasStartedGeofencingAsync(GEOFENCE_TASK)) return;
    await AsyncStorage.setItem(GEOFENCE_TARGETS_KEY, text);
    await Location.startGeofencingAsync(
      GEOFENCE_TASK,
      targets.map((target) => ({
        identifier: target.placeId,
        latitude: target.lat,
        longitude: target.lng,
        radius: target.radiusM,
        notifyOnEnter: true,
        notifyOnExit: false,
      })),
    );
  },

  async stopGeofencing() {
    try {
      const running = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK);
      if (running) await Location.stopGeofencingAsync(GEOFENCE_TASK);
    } catch {
      // 이미 꺼져 있거나 모듈이 없는 환경.
    }
    await AsyncStorage.removeItem(GEOFENCE_TARGETS_KEY);
  },

  async showNotification(notification: ReminderNotification) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: notification.title,
        body: notification.body,
        // 알림을 누르면 App.tsx가 이 딥링크로 장소 상세를 연다.
        data: { url: notification.url, placeId: notification.placeId },
        sound: true,
      },
      trigger: null,
    });
  },

  onNotificationResponse(handler: (url: string) => void) {
    const read = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification.request.content.data as { url?: unknown } | undefined;
      if (!data || typeof data.url !== 'string' || !parsePlaceDeepLink(data.url)) return false;
      handler(data.url);
      return true;
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(read);
    // 앱이 꺼진 상태에서 알림을 눌러 열린 경우(콜드 스타트). 한 번만 처리하도록 비운다.
    void Notifications.getLastNotificationResponseAsync()
      .then(async (response) => {
        if (!read(response)) return;
        await Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => undefined);
    return () => subscription.remove();
  },
};

let service: NearbyReminderService | null = null;

/** 앱 전체가 공유하는 근처 알림 서비스. 백그라운드 태스크도 이 인스턴스를 쓴다. */
export function getNearbyReminderService(): NearbyReminderService {
  if (!service) service = new NearbyReminderService(adapter, store);
  return service;
}

// 지오펜스 진입 → 알림. TaskManager.defineTask는 앱 시작 시(모듈 로드 시) 한 번만 등록한다.
if (!TaskManager.isTaskDefined(GEOFENCE_TASK)) {
  TaskManager.defineTask<{ eventType: number; region: Location.LocationRegion }>(GEOFENCE_TASK, async ({ data, error }) => {
    if (error || !data) return;
    if (data.eventType !== Location.GeofencingEventType.Enter) return;
    const placeId = data.region?.identifier;
    if (!placeId) return;
    const targets = await readTargets();
    const target = targets.find((item) => item.placeId === placeId);
    if (!target) return;
    await getNearbyReminderService().handleGeofenceEnter(target);
  });
}
