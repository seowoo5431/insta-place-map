import test from 'node:test';
import assert from 'node:assert/strict';

import type { Place } from '../api/types';
import {
  DEFAULT_SETTINGS,
  NearbyReminderService,
  buildReminderNotification,
  dayKey,
  distanceMeters,
  evaluateReminder,
  findNearbyPlaces,
  formatDistance,
  isCoolingDown,
  isQuietHours,
  minutesToLabel,
  normalizeHistory,
  normalizeSettings,
  recordNotification,
  selectGeofenceTargets,
  subjectParticle,
  type GeofenceTarget,
  type NearbyReminderAdapter,
  type PermissionState,
  type ReminderNotification,
  type ReminderPlace,
  type ReminderStore,
} from './nearbyReminder';

const BASE = { lat: 37.5445, lng: 127.0557 };

function place(overrides: Partial<Place> = {}): Place {
  return {
    id: 'pl_1',
    canonical_place_key: null,
    name: '어니언 성수',
    region: '성수동',
    address: null,
    category: '카페',
    menus: [],
    summary: null,
    tags: [],
    note: null,
    rating: 0,
    status: 'before',
    lat: BASE.lat,
    lng: BASE.lng,
    coord_accuracy: 'exact',
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: '2026-11-01T00:00:00+09:00',
    updated_at: '2026-11-01T00:00:00+09:00',
    has_coords: true,
    coord_label: '',
    ...overrides,
  };
}

const at = (iso: string) => new Date(iso);

// --------------------------------------------------------------------------- //
// 거리
// --------------------------------------------------------------------------- //
test('distanceMeters: 같은 점은 0, 위도 1도는 약 111km', () => {
  assert.equal(distanceMeters(BASE, BASE), 0);
  const oneDegree = distanceMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
  assert.ok(Math.abs(oneDegree - 111_195) < 200, String(oneDegree));
});

test('distanceMeters: 서버 geo.distance_meters와 같은 값(북쪽 300m)', () => {
  const north = { lat: BASE.lat + 300 / 111_320, lng: BASE.lng };
  const distance = distanceMeters(BASE, north);
  assert.ok(Math.abs(distance - 300) < 3, String(distance));
});

test('formatDistance: 10m 단위·km 단위로 사람이 읽게', () => {
  assert.equal(formatDistance(0), '10m');
  assert.equal(formatDistance(44), '40m');
  assert.equal(formatDistance(126), '130m');
  assert.equal(formatDistance(999), '1.0km');
  assert.equal(formatDistance(1_240), '1.2km');
  assert.equal(formatDistance(12_400), '12km');
});

// --------------------------------------------------------------------------- //
// 설정·이력 정규화
// --------------------------------------------------------------------------- //
test('normalizeSettings: 깨진 값은 기본값, 반경은 300/500/1000만', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  const normalized = normalizeSettings({
    enabled: 'yes',
    radiusM: 777,
    quietHours: { enabled: false, startMinute: -5, endMinute: 5000 },
    maxPerDay: 99,
    cooldownHours: 0,
  });
  assert.equal(normalized.enabled, false); // 문자열 true는 인정하지 않는다
  assert.equal(normalized.radiusM, 300);
  assert.equal(normalized.quietHours.enabled, false);
  assert.equal(normalized.quietHours.startMinute, 0);
  assert.equal(normalized.quietHours.endMinute, 1439);
  assert.equal(normalized.maxPerDay, 10);
  assert.equal(normalized.cooldownHours, 1);
});

test('normalizeHistory: 잘못된 시각은 버린다', () => {
  const history = normalizeHistory({
    notifiedAt: { a: '2026-11-30T10:00:00.000Z', b: '어제' },
    dayKey: '2026-11-30',
    countToday: 2,
  });
  assert.deepEqual(Object.keys(history.notifiedAt), ['a']);
  assert.equal(history.countToday, 2);
});

// --------------------------------------------------------------------------- //
// 조용한 시간·쿨다운·하루 한도
// --------------------------------------------------------------------------- //
test('isQuietHours: 22:00~09:00은 자정을 넘어도 억제한다', () => {
  const settings = normalizeSettings(DEFAULT_SETTINGS);
  const quiet = (iso: string) => isQuietHours(settings, at(iso));
  assert.equal(quiet('2026-12-01T22:00:00'), true);
  assert.equal(quiet('2026-12-01T23:30:00'), true);
  assert.equal(quiet('2026-12-02T03:00:00'), true);
  assert.equal(quiet('2026-12-02T08:59:00'), true);
  assert.equal(quiet('2026-12-02T09:00:00'), false);
  assert.equal(quiet('2026-12-01T21:59:00'), false);
  assert.equal(quiet('2026-12-01T12:00:00'), false);
});

test('isQuietHours: 같은 구간(09:00~09:00)·끄기는 억제하지 않는다', () => {
  const same = normalizeSettings({ ...DEFAULT_SETTINGS, quietHours: { enabled: true, startMinute: 540, endMinute: 540 } });
  assert.equal(isQuietHours(same, at('2026-12-01T09:00:00')), false);
  const off = normalizeSettings({ ...DEFAULT_SETTINGS, quietHours: { enabled: false, startMinute: 0, endMinute: 1439 } });
  assert.equal(isQuietHours(off, at('2026-12-01T03:00:00')), false);
});

test('minutesToLabel', () => {
  assert.equal(minutesToLabel(0), '00:00');
  assert.equal(minutesToLabel(22 * 60), '22:00');
  assert.equal(minutesToLabel(9 * 60 + 5), '09:05');
});

test('recordNotification: 하루가 바뀌면 카운터를 새로 시작하고 장소별 시각을 남긴다', () => {
  let history = recordNotification({ notifiedAt: {}, dayKey: '', countToday: 0 }, 'pl_1', at('2026-12-01T10:00:00'));
  assert.equal(history.countToday, 1);
  assert.equal(history.dayKey, dayKey(at('2026-12-01T10:00:00')));
  history = recordNotification(history, 'pl_2', at('2026-12-01T11:00:00'));
  assert.equal(history.countToday, 2);
  history = recordNotification(history, 'pl_1', at('2026-12-02T10:00:00'));
  assert.equal(history.countToday, 1);
  assert.equal(history.notifiedAt.pl_1, at('2026-12-02T10:00:00').toISOString());
});

test('isCoolingDown: 같은 장소는 24시간 안에 다시 울리지 않는다', () => {
  const history = recordNotification({ notifiedAt: {}, dayKey: '', countToday: 0 }, 'pl_1', at('2026-12-01T10:00:00'));
  assert.equal(isCoolingDown(history, 'pl_1', at('2026-12-01T23:59:00'), 24), true);
  assert.equal(isCoolingDown(history, 'pl_1', at('2026-12-02T10:00:00'), 24), false);
  assert.equal(isCoolingDown(history, 'pl_2', at('2026-12-01T10:30:00'), 24), false);
});

// --------------------------------------------------------------------------- //
// 판정
// --------------------------------------------------------------------------- //
function judge(overrides: Partial<Parameters<typeof evaluateReminder>[0]> = {}) {
  return evaluateReminder({
    settings: normalizeSettings({ ...DEFAULT_SETTINGS, enabled: true }),
    place: place(),
    history: { notifiedAt: {}, dayKey: dayKey(at('2026-12-01T12:00:00')), countToday: 0 },
    now: at('2026-12-01T12:00:00'),
    distanceM: 120,
    ...overrides,
  });
}

test('evaluateReminder: 반경 안·방문 전이면 알림', () => {
  const result = judge();
  assert.equal(result.notify, true);
  assert.equal(result.reason, 'ok');
});

test('evaluateReminder: 꺼짐·좌표 없음·방문 완료·반경 밖은 보내지 않는다', () => {
  assert.equal(judge({ settings: normalizeSettings({ ...DEFAULT_SETTINGS, enabled: false }) }).reason, 'disabled');
  assert.equal(judge({ place: place({ lat: null, lng: null }) }).reason, 'no_coords');
  assert.equal(judge({ place: place({ status: 'visited' }) }).reason, 'visited');
  assert.equal(judge({ distanceM: 301 }).reason, 'outside_radius');
  assert.equal(judge({ distanceM: null }).reason, 'outside_radius');
  assert.equal(judge({ place: null }).reason, 'unknown_place');
});

test('evaluateReminder: 조용한 시간에는 억제하고, 테스트 알림은 무시', () => {
  const quiet = judge({ now: at('2026-12-01T23:10:00') });
  assert.equal(quiet.notify, false);
  assert.equal(quiet.reason, 'quiet_hours');

  const forced = judge({ now: at('2026-12-01T23:10:00'), force: true });
  assert.equal(forced.notify, true);
});

test('evaluateReminder: 하루 3회를 넘기면 쉬고, 쿨다운 중인 장소는 건너뛴다', () => {
  const history = {
    notifiedAt: { pl_1: at('2026-12-01T09:00:00').toISOString() },
    dayKey: dayKey(at('2026-12-01T12:00:00')),
    countToday: 3,
  };
  assert.equal(judge({ history }).reason, 'daily_limit');

  const cooled = judge({
    history: { notifiedAt: { pl_1: at('2026-12-01T11:00:00').toISOString() }, dayKey: dayKey(at('2026-12-01T12:00:00')), countToday: 1 },
  });
  assert.equal(cooled.reason, 'cooldown');

  // 다른 장소는 쿨다운과 무관하게 울린다.
  const other = judge({
    place: place({ id: 'pl_2', name: '다른 집' }),
    history: { notifiedAt: { pl_1: at('2026-12-01T11:00:00').toISOString() }, dayKey: dayKey(at('2026-12-01T12:00:00')), countToday: 1 },
  });
  assert.equal(other.reason, 'ok');
});

// --------------------------------------------------------------------------- //
// 알림 문구
// --------------------------------------------------------------------------- //
test('buildReminderNotification: 장소명·거리·동네·딥링크', () => {
  const notification = buildReminderNotification(place(), 280);
  assert.equal(notification.title, '지금 성수동이에요');
  assert.equal(notification.body, "저장한 '어니언 성수'가 280m 안에 있어요");
  assert.equal(notification.url, 'pinmap://p/pl_1');
  assert.equal(notification.placeId, 'pl_1');

  const noRegion = buildReminderNotification(place({ region: null, name: '동네 없는 집' }), 1_200);
  assert.equal(noRegion.title, '지금 근처예요');
  assert.equal(noRegion.body, "저장한 '동네 없는 집'이 1.2km 안에 있어요");
  assert.equal(subjectParticle('집'), '이');
  assert.equal(subjectParticle('카페'), '가');
});

// --------------------------------------------------------------------------- //
// 지오펜스 대상
// --------------------------------------------------------------------------- //
test('selectGeofenceTargets: 좌표 없는 곳·방문 완료는 빼고 가까운 순 20개까지', () => {
  const places: ReminderPlace[] = [];
  for (let index = 0; index < 30; index += 1) {
    places.push(place({ id: `pl_${index}`, name: `곳 ${index}`, lat: BASE.lat + (index + 1) * 0.001, lng: BASE.lng }));
  }
  places.push(place({ id: 'pl_none', lat: null, lng: null }));
  places.push(place({ id: 'pl_done', lat: BASE.lat, lng: BASE.lng, status: 'visited' }));
  places.push(place({ id: 'pl_done_new', lat: BASE.lat, lng: BASE.lng, visited: true }));
  places.push(place({ id: 'pl_approx', lat: BASE.lat, lng: BASE.lng, coord_accuracy: 'approx' }));
  places.push(place({ id: 'pl_sample', lat: BASE.lat, lng: BASE.lng, is_sample: true }));

  const targets = selectGeofenceTargets(places, { radiusM: 500, origin: BASE });
  assert.equal(targets.length, 20);
  assert.equal(targets[0]?.placeId, 'pl_0');
  assert.equal(targets[19]?.placeId, 'pl_19');
  assert.ok(targets.every((target) => target.radiusM === 500));
  assert.ok(!targets.some((target) => target.placeId === 'pl_done' || target.placeId === 'pl_none'));
});

test('selectGeofenceTargets: 위치를 모르면 최근 저장한 곳부터', () => {
  const places = [
    place({ id: 'pl_old', created_at: '2026-01-01T00:00:00+09:00' }),
    place({ id: 'pl_new', created_at: '2026-11-01T00:00:00+09:00' }),
  ];
  const targets = selectGeofenceTargets(places, {
    radiusM: 300,
    limit: 1,
    createdAt: { pl_old: '2026-01-01T00:00:00+09:00', pl_new: '2026-11-01T00:00:00+09:00' },
  });
  assert.deepEqual(targets.map((target) => target.placeId), ['pl_new']);
});

test('findNearbyPlaces: 반경 안을 거리순으로', () => {
  const places = [
    place({ id: 'pl_far', lat: BASE.lat + 0.004, lng: BASE.lng }), // 약 445m
    place({ id: 'pl_near', lat: BASE.lat + 0.001, lng: BASE.lng }), // 약 111m
    place({ id: 'pl_out', lat: BASE.lat + 0.01, lng: BASE.lng }), // 약 1.1km
  ];
  const nearby = findNearbyPlaces(places, BASE, 500);
  assert.deepEqual(nearby.map((item) => item.place.id), ['pl_near', 'pl_far']);
  assert.ok(nearby[0]!.distanceM < nearby[1]!.distanceM);
});

// --------------------------------------------------------------------------- //
// 서비스 (가짜 어댑터·저장소)
// --------------------------------------------------------------------------- //
class MemoryStore implements ReminderStore {
  readonly data = new Map<string, string>();
  async read(key: string) {
    return this.data.get(key) ?? null;
  }
  async write(key: string, value: string) {
    this.data.set(key, value);
  }
}

class FakeAdapter implements NearbyReminderAdapter {
  permission: PermissionState = 'granted';
  position: { lat: number; lng: number } | null = BASE;
  started: GeofenceTarget[][] = [];
  stopped = 0;
  notifications: ReminderNotification[] = [];
  private responseHandler: ((url: string) => void) | null = null;

  async requestPermission() {
    return this.permission;
  }
  async getCurrentPosition() {
    return this.position;
  }
  async startGeofencing(targets: GeofenceTarget[]) {
    this.started.push(targets);
  }
  async stopGeofencing() {
    this.stopped += 1;
  }
  async showNotification(notification: ReminderNotification) {
    this.notifications.push(notification);
  }
  onNotificationResponse(handler: (url: string) => void) {
    this.responseHandler = handler;
    return () => {
      this.responseHandler = null;
    };
  }
  tap(url: string) {
    this.responseHandler?.(url);
  }
}

function makeService(options: { now?: Date; permission?: PermissionState } = {}) {
  const adapter = new FakeAdapter();
  const store = new MemoryStore();
  const now = options.now ?? at('2026-12-01T12:00:00');
  if (options.permission) adapter.permission = options.permission;
  const service = new NearbyReminderService(adapter, store, () => now);
  return { adapter, store, service };
}

test('service: 설정이 기기에 저장되고 다시 읽힌다', async () => {
  const { store, service } = makeService();
  await service.init();
  assert.equal(service.getSettings().enabled, false);
  await service.updateSettings({ radiusM: 1000, quietHours: { enabled: true, startMinute: 23 * 60, endMinute: 7 * 60 } });

  const restored = new NearbyReminderService(new FakeAdapter(), store);
  await restored.init();
  assert.equal(restored.getSettings().radiusM, 1000);
  assert.equal(restored.getSettings().quietHours.startMinute, 23 * 60);
});

test('service: 켜면 권한을 요청하고 지오펜스를 등록, 끄면 해제한다', async () => {
  const { adapter, service } = makeService();
  await service.init();
  const places = [place(), place({ id: 'pl_2', name: '두 번째', lat: BASE.lat + 0.001 })];

  const turnedOn = await service.setEnabled(true, places);
  assert.equal(turnedOn.permission, 'granted');
  assert.equal(service.getSettings().enabled, true);
  assert.equal(adapter.started.length, 1);
  assert.equal(adapter.started[0]?.length, 2);
  assert.equal(adapter.started[0]?.[0]?.radiusM, 300);

  const beforeStop = adapter.stopped;
  await service.setEnabled(false, places);
  assert.equal(service.getSettings().enabled, false);
  assert.equal(adapter.stopped, beforeStop + 1);
});

test('service: 위치 권한을 거부하면 켜지지 않고 앱은 그대로', async () => {
  const { adapter, service } = makeService({ permission: 'denied' });
  await service.init();
  const result = await service.setEnabled(true, [place()]);
  assert.equal(result.permission, 'denied');
  assert.equal(service.getSettings().enabled, false);
  assert.equal(adapter.started.length, 0);
});

test('service: 지오펜스 진입 → 한 번 알리고 같은 장소는 24시간 동안 다시 울리지 않는다', async () => {
  const { adapter, service } = makeService();
  await service.init();
  await service.updateSettings({ enabled: true });

  const target: GeofenceTarget = { placeId: 'pl_1', name: '어니언 성수', region: '성수동', lat: BASE.lat, lng: BASE.lng, radiusM: 300 };
  const [first, second] = await Promise.all([service.handleGeofenceEnter(target), service.handleGeofenceEnter(target)]);
  assert.equal(first.notified, true);
  assert.equal(adapter.notifications.length, 1);
  assert.equal(adapter.notifications[0]?.body, "저장한 '어니언 성수'가 300m 안에 있어요");

  assert.equal(second.notified, false);
  assert.equal(second.reason, 'cooldown');
  assert.equal(adapter.notifications.length, 1);
  // 이력은 기기에 남는다.
  assert.ok(service.getHistory().notifiedAt.pl_1);
});

test('service: 조용한 시간·하루 한도는 백그라운드 알림에도 적용된다', async () => {
  const quiet = makeService({ now: at('2026-12-01T23:30:00') });
  await quiet.service.init();
  await quiet.service.updateSettings({ enabled: true });
  const target: GeofenceTarget = { placeId: 'pl_1', name: '어니언', region: '성수동', lat: BASE.lat, lng: BASE.lng, radiusM: 300 };
  assert.equal((await quiet.service.handleGeofenceEnter(target)).reason, 'quiet_hours');
  assert.equal(quiet.adapter.notifications.length, 0);

  const busy = makeService();
  await busy.service.init();
  await busy.service.updateSettings({ enabled: true });
  for (const id of ['pl_a', 'pl_b', 'pl_c']) {
    await busy.service.handleGeofenceEnter({ ...target, placeId: id, name: id });
  }
  const fourth = await busy.service.handleGeofenceEnter({ ...target, placeId: 'pl_d', name: 'pl_d' });
  assert.equal(fourth.reason, 'daily_limit');
  assert.equal(busy.adapter.notifications.length, 3);
});

test('service.checkNow: 현재 위치 반경 안의 장소를 거리와 함께, 알림 판정도 붙여 준다', async () => {
  const { service } = makeService();
  await service.init();
  await service.updateSettings({ enabled: true });
  const places = [
    place({ id: 'pl_near', lat: BASE.lat + 0.001 }),
    place({ id: 'pl_far', lat: BASE.lat + 0.02 }),
    place({ id: 'pl_done', status: 'visited' }),
    place({ id: 'pl_approx', coord_accuracy: 'approx' }),
  ];

  const { location, nearby } = await service.checkNow(places);
  assert.deepEqual(location, BASE);
  assert.deepEqual(nearby.map((item) => item.place.id), ['pl_near']);
  const near = nearby.find((item) => item.place.id === 'pl_near');
  assert.ok(near && near.distanceM < 200);
  assert.equal(near?.evaluation.notify, true);
});

test('service.checkNow: 위치를 못 얻으면 빈 목록(권한 거부해도 앱은 동작)', async () => {
  const { adapter, service } = makeService();
  await service.init();
  adapter.position = null;
  const result = await service.checkNow([place()]);
  assert.equal(result.location, null);
  assert.deepEqual(result.nearby, []);
});

test('service: 알림 탭 응답은 딥링크로 전달되고 해제된다', async () => {
  const { adapter, service } = makeService();
  const urls: string[] = [];
  const unsubscribe = service.onNotificationResponse((url) => urls.push(url));
  adapter.tap('pinmap://p/pl_1');
  assert.deepEqual(urls, ['pinmap://p/pl_1']);
  unsubscribe();
  adapter.tap('pinmap://p/pl_2');
  assert.deepEqual(urls, ['pinmap://p/pl_1']);
});

test('service: 테스트 알림은 설정과 무관하게 보내고 이력에 남기지 않는다', async () => {
  const { adapter, service } = makeService();
  await service.init();
  await service.sendTestNotification(place(), 120);
  assert.equal(adapter.notifications.length, 1);
  assert.equal(service.getHistory().countToday, 0);
});
