/**
 * 저장 장소 근처 알림 (issue #12) — 순수 로직.
 *
 * 이 파일은 `expo-location`·`expo-notifications`를 직접 import 하지 않는다.
 * 기기 기능은 `NearbyReminderAdapter`로 주입하고, 단위 테스트에서는 가짜 어댑터를 쓴다.
 * 실제 기기 구현은 `nearbyReminderNative.ts`에 있다.
 *
 * 원칙
 * 1. **위치는 기기에만**: 서버로 좌표를 보내지 않는다. 알림 설정·이력도 기기에만 둔다.
 * 2. 좌표가 없는 장소(`has_coords=false`)와 이미 방문한 곳은 지오펜스에서 뺀다.
 * 3. 같은 장소는 `cooldownHours`(기본 24시간) 안에 다시 울리지 않고, 하루 `maxPerDay`회를 넘지 않는다.
 * 4. 조용한 시간(기본 22:00~09:00)에는 알림을 보내지 않는다.
 */

import type { Place, PlaceStatus } from '../api/types';
import { hasUsableCoordinates } from '../utils/mapAvailability';

export type ReminderRadius = 300 | 500 | 1000;

export const RADIUS_OPTIONS: { value: ReminderRadius; label: string }[] = [
  { value: 300, label: '300m' },
  { value: 500, label: '500m' },
  { value: 1000, label: '1km' },
];

/** iOS 지역 감시는 앱당 20개까지다. 넘으면 가까운 순으로 20개만 등록한다. */
export const IOS_GEOFENCE_LIMIT = 20;
/** Android Geofencing API 한도(참고용). iOS 한도에 맞춰 20개로 운영한다. */
export const ANDROID_GEOFENCE_LIMIT = 100;

export const DEFAULT_MAX_PER_DAY = 3;
export const DEFAULT_COOLDOWN_HOURS = 24;

/**
 * 알림 판정에 필요한 장소의 최소 정보.
 * `Place` 전체를 그대로 넘길 수 있고, 백그라운드 태스크는 기기에 저장해 둔 값으로 만든다.
 */
export interface ReminderPlace {
  id: string;
  name: string;
  region: string | null;
  status: PlaceStatus;
  lat: number | null;
  lng: number | null;
  visited?: boolean | null;
  is_sample?: boolean;
  coord_accuracy?: Place['coord_accuracy'];
}

export interface QuietHours {
  enabled: boolean;
  /** 자정부터의 분(0~1439). 22:00 = 1320. */
  startMinute: number;
  endMinute: number;
}

export interface NearbyReminderSettings {
  enabled: boolean;
  radiusM: ReminderRadius;
  quietHours: QuietHours;
  maxPerDay: number;
  cooldownHours: number;
}

export const DEFAULT_SETTINGS: NearbyReminderSettings = {
  enabled: false,
  radiusM: 300,
  quietHours: { enabled: true, startMinute: 22 * 60, endMinute: 9 * 60 },
  maxPerDay: DEFAULT_MAX_PER_DAY,
  cooldownHours: DEFAULT_COOLDOWN_HOURS,
};

/** 기기에 남는 알림 이력. 서버로 보내지 않는다. */
export interface ReminderHistory {
  /** placeId -> 마지막 알림 시각(ISO). */
  notifiedAt: Record<string, string>;
  /** 마지막으로 센 날짜(로컬 YYYY-MM-DD). */
  dayKey: string;
  countToday: number;
}

export const EMPTY_HISTORY: ReminderHistory = { notifiedAt: {}, dayKey: '', countToday: 0 };

export interface LatLng {
  lat: number;
  lng: number;
}

export interface ReminderNotification {
  title: string;
  body: string;
  /** 누르면 그 장소 상세로 가는 딥링크. */
  url: string;
  placeId: string;
}

export type ReminderDecision =
  | 'ok'
  | 'disabled'
  | 'no_coords'
  | 'visited'
  | 'unknown_place'
  | 'outside_radius'
  | 'quiet_hours'
  | 'daily_limit'
  | 'cooldown';

export interface ReminderEvaluation {
  notify: boolean;
  reason: ReminderDecision;
  distanceM: number | null;
}

export interface NearbyCandidate {
  place: ReminderPlace;
  distanceM: number;
  evaluation: ReminderEvaluation;
}

// --------------------------------------------------------------------------- //
// 거리
// --------------------------------------------------------------------------- //
const EARTH_RADIUS_M = 6_371_000;

/** Haversine 대권 거리(미터). 서버 `app/services/geo.py`와 같은 식. */
export function distanceMeters(from: LatLng, to: LatLng): number {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const phi1 = toRad(from.lat);
  const phi2 = toRad(to.lat);
  const dPhi = phi2 - phi1;
  const dLambda = toRad(to.lng - from.lng);
  const a = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** 알림 문구·목록에 쓰는 거리: 1km 미만은 10m 단위, 그 이상은 소수 한 자리 km. */
export function formatDistance(meters: number): string {
  const value = Math.max(0, meters);
  if (value < 1_000) {
    const rounded = Math.max(10, Math.round(value / 10) * 10);
    return rounded < 1_000 ? `${rounded}m` : `${(rounded / 1_000).toFixed(1)}km`;
  }
  const km = value / 1_000;
  return km >= 10 ? `${Math.round(km)}km` : `${km.toFixed(1)}km`;
}

export function hasCoords(place: ReminderPlace): place is ReminderPlace & { lat: number; lng: number } {
  return hasUsableCoordinates(place);
}

export function placeDistance(from: LatLng, place: ReminderPlace): number | null {
  if (!hasCoords(place)) return null;
  return distanceMeters(from, { lat: place.lat, lng: place.lng });
}

export function toReminderPlace(place: Place): ReminderPlace {
  return {
    id: place.id,
    name: place.name,
    region: place.region,
    status: place.status,
    lat: place.lat,
    lng: place.lng,
    visited: place.visited,
    is_sample: place.is_sample,
    coord_accuracy: place.coord_accuracy,
  };
}

function isUnvisited(place: ReminderPlace): boolean {
  return !place.visited && place.status !== 'visited' && !place.is_sample;
}

// --------------------------------------------------------------------------- //
// 설정 정규화
// --------------------------------------------------------------------------- //
function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function normalizeMinute(value: unknown, fallback: number): number {
  return clampInt(value, 0, 24 * 60 - 1, fallback);
}

function isRadius(value: unknown): value is ReminderRadius {
  return value === 300 || value === 500 || value === 1000;
}

/** 저장된 값·화면에서 온 값을 안전한 설정으로 바꾼다(깨진 값은 기본값). */
export function normalizeSettings(raw: unknown): NearbyReminderSettings {
  const source = (raw ?? {}) as Partial<NearbyReminderSettings> & { quietHours?: Partial<QuietHours> };
  const quiet = (source.quietHours ?? {}) as Partial<QuietHours>;
  return {
    enabled: source.enabled === true,
    radiusM: isRadius(source.radiusM) ? source.radiusM : DEFAULT_SETTINGS.radiusM,
    quietHours: {
      enabled: quiet.enabled !== false,
      startMinute: normalizeMinute(quiet.startMinute, DEFAULT_SETTINGS.quietHours.startMinute),
      endMinute: normalizeMinute(quiet.endMinute, DEFAULT_SETTINGS.quietHours.endMinute),
    },
    maxPerDay: clampInt(source.maxPerDay, 1, 10, DEFAULT_SETTINGS.maxPerDay),
    cooldownHours: clampInt(source.cooldownHours, 1, 168, DEFAULT_SETTINGS.cooldownHours),
  };
}

export function normalizeHistory(raw: unknown): ReminderHistory {
  const source = (raw ?? {}) as Partial<ReminderHistory>;
  const notifiedAt: Record<string, string> = {};
  for (const [key, value] of Object.entries(source.notifiedAt ?? {})) {
    if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) notifiedAt[key] = value;
  }
  return {
    notifiedAt,
    dayKey: typeof source.dayKey === 'string' ? source.dayKey : '',
    countToday: clampInt(source.countToday, 0, 1000, 0),
  };
}

// --------------------------------------------------------------------------- //
// 조용한 시간·하루 한도·쿨다운
// --------------------------------------------------------------------------- //
export function minutesToLabel(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${String(hour).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** 22:00~09:00처럼 자정을 넘는 구간도 처리한다. 시작=끝이면 조용한 시간이 아니다. */
export function isQuietHours(settings: NearbyReminderSettings, now: Date): boolean {
  const quiet = settings.quietHours;
  if (!quiet.enabled || quiet.startMinute === quiet.endMinute) return false;
  const minute = now.getHours() * 60 + now.getMinutes();
  if (quiet.startMinute < quiet.endMinute) return minute >= quiet.startMinute && minute < quiet.endMinute;
  return minute >= quiet.startMinute || minute < quiet.endMinute;
}

/** 기기 로컬 날짜 키(하루 한도는 사용자가 사는 시간대 기준). */
export function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function countToday(history: ReminderHistory, now: Date): number {
  return history.dayKey === dayKey(now) ? history.countToday : 0;
}

export function lastNotifiedAt(history: ReminderHistory, placeId: string): Date | null {
  const raw = history.notifiedAt[placeId];
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function isCoolingDown(
  history: ReminderHistory,
  placeId: string,
  now: Date,
  cooldownHours: number,
): boolean {
  const last = lastNotifiedAt(history, placeId);
  if (!last) return false;
  return now.getTime() - last.getTime() < cooldownHours * 3_600_000;
}

/** 알림을 보내도 되는지 한 곳에서 판정한다(테스트로 고정). */
export function evaluateReminder(input: {
  settings: NearbyReminderSettings;
  place: ReminderPlace | null;
  history: ReminderHistory;
  now: Date;
  distanceM: number | null;
  /** 조용한 시간·하루 한도를 무시하는 명시적 테스트 알림. */
  force?: boolean;
}): ReminderEvaluation {
  const { settings, place, history, now, distanceM, force = false } = input;
  if (!settings.enabled && !force) return { notify: false, reason: 'disabled', distanceM };
  if (!place) return { notify: false, reason: 'unknown_place', distanceM };
  if (!isUnvisited(place)) return { notify: false, reason: 'visited', distanceM };
  if (!hasCoords(place) || place.coord_accuracy === 'approx') return { notify: false, reason: 'no_coords', distanceM };
  if (distanceM === null || distanceM > settings.radiusM) {
    return { notify: false, reason: 'outside_radius', distanceM };
  }
  if (!force && isQuietHours(settings, now)) return { notify: false, reason: 'quiet_hours', distanceM };
  if (!force && countToday(history, now) >= settings.maxPerDay) {
    return { notify: false, reason: 'daily_limit', distanceM };
  }
  if (!force && isCoolingDown(history, place.id, now, settings.cooldownHours)) {
    return { notify: false, reason: 'cooldown', distanceM };
  }
  return { notify: true, reason: 'ok', distanceM };
}

/** 알림을 보낸 뒤의 이력. 하루가 바뀌면 카운터를 새로 시작한다. */
export function recordNotification(history: ReminderHistory, placeId: string, now: Date): ReminderHistory {
  const key = dayKey(now);
  const base = history.dayKey === key ? history.countToday : 0;
  return {
    notifiedAt: { ...history.notifiedAt, [placeId]: now.toISOString() },
    dayKey: key,
    countToday: base + 1,
  };
}

// --------------------------------------------------------------------------- //
// 알림 문구
// --------------------------------------------------------------------------- //
/** 마지막 글자의 받침 유무로 주격 조사를 고른다(성수 → 가, 집 → 이). */
export function subjectParticle(name: string): '이' | '가' {
  const trimmed = name.trim();
  const last = trimmed.codePointAt(trimmed.length - 1);
  if (last === undefined) return '가';
  // 한글 음절(0xAC00~0xD7A3)만 받침을 계산할 수 있다. 숫자·영문은 발음 기준이 모호해 '가'로 둔다.
  if (last < 0xac00 || last > 0xd7a3) return '가';
  return (last - 0xac00) % 28 === 0 ? '가' : '이';
}

export function buildReminderNotification(place: ReminderPlace, distanceM: number): ReminderNotification {
  const where = place.region ? `지금 ${place.region}이에요` : '지금 근처예요';
  const particle = subjectParticle(place.name);
  return {
    title: where,
    body: `저장한 '${place.name}'${particle} ${formatDistance(distanceM)} 안에 있어요`,
    url: `pinmap://p/${place.id}`,
    placeId: place.id,
  };
}

// --------------------------------------------------------------------------- //
// 지오펜스 등록·확인
// --------------------------------------------------------------------------- //
export interface GeofenceTarget {
  placeId: string;
  name: string;
  region: string | null;
  lat: number;
  lng: number;
  radiusM: number;
}

/**
 * 지오펜스에 등록할 장소를 고른다.
 * 좌표 없는 곳·방문 완료는 빼고, 현재 위치를 알면 가까운 순으로 iOS 한도(20개)까지.
 */
export function selectGeofenceTargets(
  places: ReminderPlace[],
  options: { radiusM: ReminderRadius; origin?: LatLng | null; limit?: number; createdAt?: Record<string, string> },
): GeofenceTarget[] {
  const limit = Math.max(0, Math.floor(options.limit ?? IOS_GEOFENCE_LIMIT));
  if (!Number.isFinite(limit) || limit === 0) return [];
  const createdAt = options.createdAt ?? {};
  const candidates = places
    .filter(hasCoords)
    .filter((place) => isUnvisited(place) && place.coord_accuracy !== 'approx')
    .map((place) => ({
      place,
      distance: options.origin ? distanceMeters(options.origin, { lat: place.lat, lng: place.lng }) : null,
    }));

  candidates.sort((left, right) => {
    if (left.distance !== null && right.distance !== null) return left.distance - right.distance;
    // 위치를 모르면 최근 저장한 곳부터(앱을 열 때 현재 위치로 다시 정렬된다).
    if (!hasCoords(left.place) || !hasCoords(right.place)) return 0;
    return String(createdAt[right.place.id] ?? '').localeCompare(String(createdAt[left.place.id] ?? ''));
  });

  // 같은 장소가 두 번 저장돼 있어도 지오펜스는 하나만 만든다.
  const seen = new Set<string>();
  const targets: GeofenceTarget[] = [];
  for (const { place } of candidates) {
    if (!hasCoords(place) || seen.has(place.id)) continue;
    seen.add(place.id);
    targets.push({
      placeId: place.id,
      name: place.name,
      region: place.region,
      lat: place.lat,
      lng: place.lng,
      radiusM: options.radiusM,
    });
    if (targets.length >= limit) break;
  }
  return targets;
}

/** 현재 위치 기준으로 반경 안의 장소를 가까운 순으로 돌려준다(‘지금 내 주변 확인’). */
export function findNearbyPlaces(
  places: ReminderPlace[],
  location: LatLng,
  radiusM: number,
): { place: ReminderPlace; distanceM: number }[] {
  const found: { place: ReminderPlace; distanceM: number }[] = [];
  for (const place of places) {
    if (!isUnvisited(place) || place.coord_accuracy === 'approx') continue;
    const distance = placeDistance(location, place);
    if (distance === null || distance > radiusM) continue;
    found.push({ place, distanceM: distance });
  }
  found.sort((left, right) => left.distanceM - right.distanceM);
  return found;
}

// --------------------------------------------------------------------------- //
// 서비스 (어댑터·저장소 주입)
// --------------------------------------------------------------------------- //
export type PermissionState = 'granted' | 'foreground_only' | 'notifications_denied' | 'denied' | 'unavailable';

export interface NearbyReminderAdapter {
  getRecentPosition?(): Promise<LatLng | null>;
  /** 위치 권한 요청. 거부해도 앱의 나머지 기능은 그대로 동작한다. */
  requestPermission(): Promise<PermissionState>;
  /** OS 권한 창을 띄우지 않고 현재 허용 상태만 확인한다. */
  getPermission?(): Promise<PermissionState>;
  /** 앱이 켜져 있을 때의 현재 위치(‘지금 내 주변 확인’). */
  getCurrentPosition(): Promise<LatLng | null>;
  /** 백그라운드 지오펜스 등록(권한이 없으면 어댑터가 조용히 아무 것도 하지 않는다). */
  startGeofencing(targets: GeofenceTarget[]): Promise<void>;
  stopGeofencing(): Promise<void>;
  /** 로컬 알림 표시. */
  showNotification(notification: ReminderNotification): Promise<void>;
  /** 알림을 눌렀을 때의 응답(딥링크)을 구독한다. 해제 함수를 돌려준다. */
  onNotificationResponse(handler: (url: string) => void): () => void;
}

export interface ReminderStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export const SETTINGS_KEY = 'pinmap.nearbyReminder.settings.v1';
export const HISTORY_KEY = 'pinmap.nearbyReminder.history.v1';

export class NearbyReminderService {
  private settings: NearbyReminderSettings = { ...DEFAULT_SETTINGS };
  private history: ReminderHistory = { ...EMPTY_HISTORY };
  private loaded = false;
  private initializing: Promise<void> | null = null;
  private deliveries: Promise<unknown> = Promise.resolve();
  private permission: PermissionState = 'unavailable';

  constructor(
    private readonly adapter: NearbyReminderAdapter,
    private readonly store: ReminderStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async init(): Promise<void> {
    if (this.loaded) return;
    this.initializing ??= Promise.all([this.readJson(SETTINGS_KEY), this.readJson(HISTORY_KEY)]).then(([settings, history]) => {
      this.settings = normalizeSettings(settings);
      this.history = normalizeHistory(history);
      this.loaded = true;
    });
    await this.initializing;
  }

  getSettings(): NearbyReminderSettings {
    return this.settings;
  }

  getHistory(): ReminderHistory {
    return this.history;
  }

  getPermission(): PermissionState {
    return this.permission;
  }

  private async readJson(key: string): Promise<unknown> {
    try {
      const raw = await this.store.read(key);
      return raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
      return null;
    }
  }

  private async writeJson(key: string, value: unknown): Promise<void> {
    try {
      await this.store.write(key, JSON.stringify(value));
    } catch {
      // 저장 실패(용량·권한)는 알림 기능만 잃고 앱은 계속 동작한다.
    }
  }

  async updateSettings(patch: Partial<NearbyReminderSettings>): Promise<NearbyReminderSettings> {
    const merged = { ...this.settings, ...patch };
    if (patch.quietHours) merged.quietHours = { ...this.settings.quietHours, ...patch.quietHours };
    this.settings = normalizeSettings(merged);
    await this.writeJson(SETTINGS_KEY, this.settings);
    return this.settings;
  }

  /** 근처 알림을 켜고 끌 때. 켜면 권한을 요청한다(거부되면 켜지지 않는다). */
  async setEnabled(
    enabled: boolean,
    places: ReminderPlace[] = [],
  ): Promise<{ settings: NearbyReminderSettings; permission: PermissionState }> {
    await this.init();
    if (enabled) {
      const permission = await this.requestPermission();
      if (permission !== 'granted') {
        this.settings = await this.updateSettings({ enabled: false });
        await this.adapter.stopGeofencing();
        return { settings: this.settings, permission };
      }
      this.settings = await this.updateSettings({ enabled: true });
      await this.syncGeofences(places);
      return { settings: this.settings, permission };
    }
    this.settings = await this.updateSettings({ enabled: false });
    await this.adapter.stopGeofencing();
    return { settings: this.settings, permission: this.permission };
  }

  async requestPermission(): Promise<PermissionState> {
    this.permission = await this.adapter.requestPermission();
    return this.permission;
  }

  /** 로그아웃·계정 삭제 때 기기의 지오펜스와 등록 목록을 모두 지운다(2차 점검 F7). */
  async stopGeofencing(): Promise<void> {
    this.settings = { ...this.settings, enabled: false };
    await this.writeJson(SETTINGS_KEY, this.settings);
    await this.adapter.stopGeofencing();
  }

  /** 저장 장소 목록·설정이 바뀌면 지오펜스를 다시 등록한다(꺼져 있으면 해제). */
  async syncGeofences(places: ReminderPlace[], origin?: LatLng | null): Promise<GeofenceTarget[]> {
    if (!this.settings.enabled) {
      await this.adapter.stopGeofencing();
      return [];
    }
    if (this.adapter.getPermission) {
      this.permission = await this.adapter.getPermission();
      if (this.permission !== 'granted') {
        await this.updateSettings({ enabled: false });
        await this.adapter.stopGeofencing();
        return [];
      }
    }
    const recent = origin === undefined ? await this.adapter.getRecentPosition?.().catch(() => null) : origin;
    if (!this.settings.enabled) return [];
    const targets = selectGeofenceTargets(places, { radiusM: this.settings.radiusM, origin: recent ?? null });
    if (!targets.length) {
      await this.adapter.stopGeofencing();
      return [];
    }
    await this.adapter.startGeofencing(targets);
    return targets;
  }

  /** ‘지금 내 주변 확인’: 현재 위치 반경 안의 저장 장소. 위치는 서버로 보내지 않는다. */
  async checkNow(places: ReminderPlace[]): Promise<{ location: LatLng | null; nearby: NearbyCandidate[] }> {
    const location = await this.adapter.getCurrentPosition();
    if (!location) return { location: null, nearby: [] };
    const nearby = findNearbyPlaces(places, location, this.settings.radiusM).map(({ place, distanceM }) => ({
      place,
      distanceM,
      evaluation: evaluateReminder({
        settings: this.settings,
        place,
        history: this.history,
        now: this.now(),
        distanceM,
      }),
    }));
    return { location, nearby };
  }

  /**
   * 지오펜스 진입 이벤트(백그라운드 태스크에서 호출).
   * 중복(24시간 쿨다운)·하루 한도·조용한 시간은 여기서 거른다.
   */
  handleGeofenceEnter(target: GeofenceTarget): Promise<{ notified: boolean; reason: ReminderDecision }> {
    const delivery = this.deliveries.then(() => this.deliverGeofence(target));
    this.deliveries = delivery.catch(() => undefined);
    return delivery;
  }

  private async deliverGeofence(target: GeofenceTarget): Promise<{ notified: boolean; reason: ReminderDecision }> {
    await this.init();
    const place: ReminderPlace = {
      id: target.placeId,
      name: target.name,
      region: target.region,
      status: 'before',
      lat: target.lat,
      lng: target.lng,
    };
    const evaluation = evaluateReminder({
      settings: this.settings,
      place,
      history: this.history,
      now: this.now(),
      // 진입 이벤트에는 정확한 거리가 없으므로 등록한 반경을 거리로 쓴다(문구: "300m 안에").
      distanceM: target.radiusM,
    });
    if (!evaluation.notify) return { notified: false, reason: evaluation.reason };
    await this.adapter.showNotification(buildReminderNotification(place, target.radiusM));
    this.history = recordNotification(this.history, place.id, this.now());
    await this.writeJson(HISTORY_KEY, this.history);
    return { notified: true, reason: 'ok' };
  }

  /** 사용자가 직접 누른 ‘테스트 알림’. 설정과 무관하게 한 번 보낸다(이력에 남기지 않는다). */
  async sendTestNotification(place: ReminderPlace, distanceM = 0): Promise<void> {
    await this.adapter.showNotification(buildReminderNotification(place, distanceM));
  }

  /** 알림 탭 → 장소 상세 딥링크. 해제 함수를 돌려준다. */
  onNotificationResponse(handler: (url: string) => void): () => void {
    return this.adapter.onNotificationResponse(handler);
  }
}
