/**
 * 스마트 리마인더 — 실제 기기 예약(expo-notifications 로컬 알림, #51).
 *
 * 판정·문구는 `smartReminder.ts`(순수 로직)에 있고, 이 파일은 예약·취소만 한다.
 * - 알림 권한이 이미 허용된 경우에만 예약한다(설정 화면에서 켠 사람만 받는다).
 * - 예약 식별자는 `smart:<key>`이고, 다시 계산할 때 지난 스마트 알림은 모두 취소한다.
 * - 예약한 키는 기기에 남겨 같은 알림을 매번 다시 예약하지 않는다(최근 30일만 보관).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { Place } from '../api/types';
import { planSmartReminders, SMART_REMINDER_KIND, type SmartReminderParty, type SmartReminderPlan } from './smartReminder';

const SENT_KEY = 'pinmap.smartReminder.sent.v1';
const SENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

async function readSentKeys(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(SENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter((item): item is { key: string; at: number } =>
        Boolean(item && typeof item === 'object'
          && typeof (item as { key?: unknown }).key === 'string'
          && typeof (item as { at?: unknown }).at === 'number'))
      .filter((item) => now - item.at < SENT_TTL_MS)
      .map((item) => item.key);
  } catch {
    return [];
  }
}

async function rememberSent(plans: SmartReminderPlan[]): Promise<void> {
  if (!plans.length) return;
  try {
    const raw = await AsyncStorage.getItem(SENT_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    const kept = Array.isArray(parsed)
      ? parsed.filter((item): item is { key: string; at: number } =>
        Boolean(item && typeof item === 'object' && typeof (item as { key?: unknown }).key === 'string'))
      : [];
    const now = Date.now();
    const next = [...plans.map((plan) => ({ key: plan.key, at: now })), ...kept]
      .filter((item, index, all) => all.findIndex((other) => other.key === item.key) === index)
      .filter((item) => now - item.at < SENT_TTL_MS)
      .slice(0, 40);
    await AsyncStorage.setItem(SENT_KEY, JSON.stringify(next));
  } catch {
    // 저장 실패는 알림을 막지 않는다.
  }
}

async function cancelSmartReminders(): Promise<void> {
  const items = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(items
    .filter((item) => item.content.data?.kind === SMART_REMINDER_KIND)
    .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)));
}

/**
 * 앱이 켜질 때(또는 저장이 바뀔 때) 한 번 부른다. 권한이 없으면 조용히 아무것도 하지 않는다.
 * 서버 호출·위치 조회는 없다.
 */
export async function refreshSmartReminders(input: {
  places: Place[];
  parties?: SmartReminderParty[];
  enabled?: boolean;
}): Promise<number> {
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return 0;
    const sent = await readSentKeys();
    const plans = planSmartReminders({
      places: input.places,
      parties: input.parties,
      sentKeys: sent,
      settings: { enabled: input.enabled ?? true },
    });
    await cancelSmartReminders();
    for (const plan of plans) {
      await Notifications.scheduleNotificationAsync({
        identifier: `smart:${plan.key}`,
        content: {
          title: plan.title,
          body: plan.body,
          sound: true,
          data: { kind: SMART_REMINDER_KIND, key: plan.key, ...(plan.url ? { url: plan.url } : {}) },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: plan.triggerAt,
          ...(Platform.OS === 'android' ? { channelId: 'smart-reminders' } : {}),
        },
      });
    }
    await rememberSent(plans);
    return plans.length;
  } catch {
    // 알림을 못 걸어도 앱은 그대로 쓴다.
    return 0;
  }
}

/** 테스트·설정 초기화용: 예약한 스마트 알림과 기록을 모두 지운다. */
export async function clearSmartReminders(): Promise<void> {
  try {
    await cancelSmartReminders();
    await AsyncStorage.removeItem(SENT_KEY);
  } catch {
    // 무시.
  }
}
