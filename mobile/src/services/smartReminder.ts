/**
 * 스마트 리마인더(#51) — 순수 로직.
 *
 * 근처 지오펜스 알림과 달리 **시간**이 기준이다. 셋만 만든다.
 * 1. 2주 전에 담았는데 아직 안 가 본 곳 → "이번 주말에 어때요?" (토요일 11시)
 * 2. 금요일 저녁 → "이번 주말 갈 곳" (안 간 곳이 있을 때만)
 * 3. 파티 만나는 날 하루 전 → "내일 모임, 후보 N곳"
 *
 * - 알림은 기기 로컬 알림이다(서버·푸시 없음). 좌표·장소 이름은 기기를 떠나지 않는다.
 * - 같은 내용을 매번 다시 예약하지 않도록 `key`에 날짜를 넣는다.
 * - 조용한 시간(22:00~09:00)에 걸리는 알림은 그날 09:00으로 미룬다.
 * - 한 번에 최대 3개만 예약한다(알림이 쌓여 피곤해지지 않게).
 */

import type { Place } from '../api/types';

export type SmartReminderKind = 'unvisited' | 'weekend' | 'party';

export interface SmartReminderParty {
  code: string;
  title: string | null;
  /** 만나는 날 `YYYY-MM-DD`. 없으면 알림을 만들지 않는다. */
  meet_date: string | null;
}

export interface SmartReminderPlan {
  /** 예약 식별자에 쓰는 키. 같은 키는 다시 예약하지 않는다. */
  key: string;
  kind: SmartReminderKind;
  title: string;
  body: string;
  triggerAt: Date;
  /** 알림을 눌렀을 때 열 화면(앱 딥링크). 열 곳이 없으면 null. */
  url: string | null;
}

export interface SmartReminderSettings {
  enabled: boolean;
  /** 조용한 시간(자정부터의 분). 기본 22:00~09:00. */
  quietStartMinute: number;
  quietEndMinute: number;
}

export const SMART_REMINDER_MAX = 3;
export const UNVISITED_DAYS = 14;
export const SMART_REMINDER_KIND = 'smart-reminder';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SETTINGS: SmartReminderSettings = { enabled: true, quietStartMinute: 22 * 60, quietEndMinute: 9 * 60 };

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function at(date: Date, hour: number, minute = 0): Date {
  const copy = new Date(date);
  copy.setHours(hour, minute, 0, 0);
  return copy;
}

function ymd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** 조용한 시간이면 그날(또는 다음 날) 09:00으로 미룬다. */
export function avoidQuietHours(date: Date, settings: SmartReminderSettings): Date {
  const minute = date.getHours() * 60 + date.getMinutes();
  const { quietStartMinute: start, quietEndMinute: end } = settings;
  const quiet = start > end ? minute >= start || minute < end : minute >= start && minute < end;
  if (!quiet) return date;
  const next = new Date(date);
  if (minute >= start) next.setDate(next.getDate() + 1);
  next.setHours(Math.floor(end / 60), end % 60, 0, 0);
  return next;
}

function daysSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const started = Date.parse(iso);
  if (!Number.isFinite(started)) return null;
  return Math.floor((now.getTime() - started) / DAY_MS);
}

/** 아직 안 가 본, 2주 넘은 내 장소(오래된 순). 시드·좌표 없는 곳은 뺀다. */
export function staleUnvisitedPlaces(places: Place[], now: Date = new Date()): Place[] {
  return places
    .filter((place) => {
      if (place.is_sample) return false;
      if (place.visited || place.status === 'visited') return false;
      if (!place.has_coords) return false;
      const age = daysSince(place.created_at, now);
      return age !== null && age >= UNVISITED_DAYS;
    })
    .sort((left, right) => (Date.parse(left.created_at) || 0) - (Date.parse(right.created_at) || 0));
}

/** 이번 주 토요일 11시(오늘이 토요일이고 11시 전이면 오늘). */
export function nextSaturdayEleven(now: Date): Date {
  const today = startOfDay(now);
  const day = now.getDay(); // 0=일 … 6=토
  const offset = (6 - day + 7) % 7;
  let target = new Date(today.getTime() + offset * DAY_MS);
  if (offset === 0 && now.getHours() >= 11) target = new Date(target.getTime() + 7 * DAY_MS);
  return at(target, 11);
}

/** 다음 금요일 18:30(금요일 18:30이 지났으면 다음 주). */
export function nextFridayEvening(now: Date): Date {
  const today = startOfDay(now);
  const day = now.getDay(); // 5=금
  let offset = (5 - day + 7) % 7;
  if (offset === 0 && now.getHours() * 60 + now.getMinutes() >= 18 * 60 + 30) offset = 7;
  return at(new Date(today.getTime() + offset * DAY_MS), 18, 30);
}

/** 만나는 날 아침 08:30. D-1 알림을 이미 지난 경우(앱을 그날 처음 연 경우)에만 쓴다. */
function partyDayOf(meetDate: string, now: Date): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(meetDate);
  if (!match) return null;
  const meet = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const trigger = at(meet, 8, 30);
  return trigger.getTime() > now.getTime() ? trigger : null;
}

function partyD1(meetDate: string, now: Date): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(meetDate);
  if (!match) return null;
  const meet = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const trigger = at(new Date(meet.getTime() - DAY_MS), 9);
  return trigger.getTime() > now.getTime() ? trigger : null;
}

/**
 * 지금 기준으로 예약할 알림을 만든다. 이미 지난 시각·중복 키는 뺀다.
 * `sentKeys`는 이미 예약·발송한 키(같은 알림을 다시 만들지 않는다).
 */
export function planSmartReminders(input: {
  places: Place[];
  parties?: SmartReminderParty[];
  now?: Date;
  settings?: Partial<SmartReminderSettings>;
  sentKeys?: readonly string[];
}): SmartReminderPlan[] {
  const now = input.now ?? new Date();
  const settings: SmartReminderSettings = { ...DEFAULT_SETTINGS, ...input.settings };
  if (!settings.enabled) return [];
  const sent = new Set(input.sentKeys ?? []);
  const plans: SmartReminderPlan[] = [];

  const stale = staleUnvisitedPlaces(input.places, now);
  if (stale.length > 0) {
    const triggerAt = avoidQuietHours(nextSaturdayEleven(now), settings);
    if (triggerAt.getTime() > now.getTime()) {
      const first = stale[0] as Place;
      plans.push({
        key: `unvisited:${ymd(triggerAt)}:${first.id}`,
        kind: 'unvisited',
        title: stale.length === 1 ? '담아 둔 곳, 가 보셨어요?' : `담아 둔 ${stale.length}곳이 기다려요`,
        body: stale.length === 1
          ? `‘${first.name}’을 담은 지 2주가 넘었어요. 이번 주말 어때요?`
          : `‘${first.name}’ 등 ${stale.length}곳을 아직 안 가 봤어요. 이번 주말 어때요?`,
        triggerAt,
        url: `pinmap://p/${first.id}`,
      });
    }
  }

  const weekend = avoidQuietHours(nextFridayEvening(now), settings);
  const unvisited = input.places.filter((place) => !place.is_sample && !place.visited && place.status !== 'visited');
  const firstPinned = unvisited.find((place) => place.has_coords);
  if (unvisited.length > 0 && weekend.getTime() > now.getTime()) {
    plans.push({
      key: `weekend:${ymd(weekend)}`,
      kind: 'weekend',
      title: '이번 주말 갈 곳, 골라 두세요',
      body: `안 가 본 ${unvisited.length}곳이 지도에 있어요. ${(unvisited[0] as Place).name}부터 가 볼까요?`,
      triggerAt: weekend,
      url: firstPinned ? `pinmap://p/${firstPinned.id}` : null,
    });
  }

  for (const party of input.parties ?? []) {
    if (!party.meet_date) continue;
    const d1 = partyD1(party.meet_date, now);
    const triggerAt = d1 ?? partyDayOf(party.meet_date, now);
    if (!triggerAt) continue;
    plans.push({
      key: `party:${party.code}:${ymd(triggerAt)}`,
      kind: 'party',
      title: d1 ? '내일 모임이에요' : '오늘 모임이에요',
      body: d1
        ? `‘${party.title ?? '함께 고르기'}’ 후보를 아직 고르는 중이에요. 마지막으로 확인해 볼까요?`
        : `‘${party.title ?? '함께 고르기'}’ 약속이 오늘 있어요. 캘린더와 동선을 확인해 보세요.`,
      triggerAt: avoidQuietHours(triggerAt, settings),
      url: `pinmap://party/${party.code}`,
    });
  }

  return plans
    .filter((plan) => !sent.has(plan.key))
    .sort((left, right) => left.triggerAt.getTime() - right.triggerAt.getTime())
    .slice(0, SMART_REMINDER_MAX);
}
