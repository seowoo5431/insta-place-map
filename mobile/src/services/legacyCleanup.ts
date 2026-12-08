/**
 * 업데이트 사용자 정리 — 2026-12-07 쏙핀식 단순화 **이전** 버전에서 켜 두었던
 * 근처 감시(지오펜스·백그라운드 위치)와 스마트 알림 예약만 조용히 해제한다.
 *
 * 왜 필요한가
 * - 예전 앱은 저장 장소 근처에 도착하면 알리는 `pinmap-nearby-geofence` 지오펜스 태스크와
 *   `smart:*` 로컬 알림을 등록했다. 앱을 지우지 않고 업데이트하면 그 등록이 기기에 그대로
 *   남아, 새 버전에는 없는 코드가 계속 위치를 받고 알림을 띄울 수 있다.
 * - 반대로 **릴스/링크 분석 완료 알림**(`place-analysis-*`, `place-analysis-results` 채널)은
 *   지금도 쓰는 기능이라 절대 건드리지 않는다.
 *
 * 이 파일은 기기 API를 직접 부르지 않고 어댑터만 쓴다(단위 테스트가 node에서 바로 돌게).
 * 실제 연결은 `legacyCleanupNative.ts`에 있다.
 */

/** 예전 앱이 등록한 지오펜스 태스크 이름(2026-12-07 이전 `nearbyReminderNative.ts`). */
export const LEGACY_GEOFENCE_TASK = 'pinmap-nearby-geofence';
/** 예전 앱이 지오펜스 대상(장소 좌표)을 저장하던 키. */
export const LEGACY_GEOFENCE_TARGETS_KEY = 'pinmap.nearbyReminder.geofences.v1';
/** 예전 스마트 알림의 `content.data.kind` 값. */
export const LEGACY_SMART_REMINDER_KIND = 'smart-reminder';
/** 예전 스마트 알림 예약 식별자 접두사. */
export const LEGACY_SMART_PREFIX = 'smart:';
/** 예전 스마트 알림이 쓰던 안드로이드 채널. */
export const LEGACY_SMART_CHANNEL_ID = 'smart-reminders';
/** 정리를 마쳤음을 남기는 키(한 번만 돌린다). */
export const LEGACY_CLEANUP_KEY = 'pinmap.legacyCleanup.v1';
/** 지금도 쓰는 분석 결과 알림 — 이 접두사·채널은 지우지 않는다. */
export const ANALYSIS_NOTIFICATION_PREFIX = 'place-analysis-';
export const ANALYSIS_CHANNEL_ID = 'place-analysis-results';
export const ANALYSIS_DEEP_LINK_PREFIX = 'pinmap://analysis/';

export interface ScheduledNotificationInfo {
  identifier: string;
  /** `content.data.kind`(없으면 null). */
  kind: string | null;
  /** `content.data.url`(분석 결과 딥링크 판별용, 없으면 null). */
  url: string | null;
}

export interface LegacyCleanupAdapter {
  hasStartedGeofencing(task: string): Promise<boolean>;
  stopGeofencing(task: string): Promise<void>;
  hasStartedLocationUpdates(task: string): Promise<boolean>;
  stopLocationUpdates(task: string): Promise<void>;
  removeStorageKey(key: string): Promise<void>;
  scheduledNotifications(): Promise<ScheduledNotificationInfo[]>;
  cancelNotification(identifier: string): Promise<void>;
  deleteNotificationChannel(channelId: string): Promise<void>;
  readMarker(key: string): Promise<string | null>;
  writeMarker(key: string, value: string): Promise<void>;
}

export interface LegacyCleanupResult {
  /** 이번에 실제로 정리했는지(이미 정리했으면 false). */
  ran: boolean;
  /** 예전 지오펜스·백그라운드 위치 태스크를 멈췄는지. */
  stoppedGeofencing: boolean;
  /** 저장돼 있던 지오펜스 대상 목록을 지웠는지. */
  removedTargets: boolean;
  /** 취소한 예전 스마트 알림 수. */
  cancelledSmart: number;
  /** 남겨 둔 분석 결과 알림 수(참고용 — 지우지 않는다). */
  keptAnalysis: number;
  /** 예전 스마트 알림 채널을 지웠는지. */
  deletedChannel: boolean;
}

/** 지금도 쓰는 분석 결과 알림인지. */
export function isAnalysisNotification(item: ScheduledNotificationInfo): boolean {
  if (item.identifier.startsWith(ANALYSIS_NOTIFICATION_PREFIX)) return true;
  if ((item.url ?? '').startsWith(ANALYSIS_DEEP_LINK_PREFIX)) return true;
  return false;
}

/** 예전 스마트 알림인지(분석 결과 알림은 절대 포함되지 않는다). */
export function isLegacySmartNotification(item: ScheduledNotificationInfo): boolean {
  if (isAnalysisNotification(item)) return false;
  if (item.kind === LEGACY_SMART_REMINDER_KIND) return true;
  return item.identifier.startsWith(LEGACY_SMART_PREFIX);
}

async function attempt<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    // 모듈이 없는 환경(구형 개발 클라이언트·iOS 전용 API·권한 거부)은 조용히 건너뛴다.
    return null;
  }
}

/**
 * 한 번만 실행되는 정리 작업. `force`가 아니면 마커가 있을 때 아무것도 하지 않는다.
 *
 * 어떤 단계가 실패해도 나머지 단계는 계속한다(예: 위치 모듈이 없어도 알림 정리는 진행).
 * 모든 단계가 성공했을 때만 마커를 남기므로, 실패한 정리는 다음 실행에서 다시 시도된다.
 */
export async function cleanupLegacyBackgroundFeatures(
  adapter: LegacyCleanupAdapter,
  options: { force?: boolean } = {},
): Promise<LegacyCleanupResult> {
  const empty: LegacyCleanupResult = {
    ran: false, stoppedGeofencing: false, removedTargets: false,
    cancelledSmart: 0, keptAnalysis: 0, deletedChannel: false,
  };
  if (!options.force) {
    const marker = await attempt(() => adapter.readMarker(LEGACY_CLEANUP_KEY));
    if (marker) return empty;
  }

  let ok = true;

  // 1) 근처 감시(지오펜스)와 백그라운드 위치 태스크 해제 + 대상 목록 삭제
  const geofencing = await attempt(async () => {
    const started = await adapter.hasStartedGeofencing(LEGACY_GEOFENCE_TASK);
    if (started) await adapter.stopGeofencing(LEGACY_GEOFENCE_TASK);
    return started;
  });
  if (geofencing === null) ok = false;
  const updates = await attempt(async () => {
    const started = await adapter.hasStartedLocationUpdates(LEGACY_GEOFENCE_TASK);
    if (started) await adapter.stopLocationUpdates(LEGACY_GEOFENCE_TASK);
    return started;
  });
  if (updates === null) ok = false;
  const removedTargets = await attempt(async () => {
    await adapter.removeStorageKey(LEGACY_GEOFENCE_TARGETS_KEY);
    return true;
  });
  if (removedTargets === null) ok = false;

  // 2) 예전 스마트 알림 예약만 취소한다(분석 결과 알림은 그대로).
  let cancelledSmart = 0;
  let keptAnalysis = 0;
  const notifications = await attempt(() => adapter.scheduledNotifications());
  if (notifications === null) {
    ok = false;
  } else {
    for (const item of notifications) {
      if (isAnalysisNotification(item)) {
        keptAnalysis += 1;
        continue;
      }
      if (!isLegacySmartNotification(item)) continue;
      const cancelled = await attempt(async () => {
        await adapter.cancelNotification(item.identifier);
        return true;
      });
      if (cancelled) cancelledSmart += 1;
      else ok = false;
    }
  }

  // 3) 예전 스마트 알림 채널 삭제(안드로이드). 분석 결과 채널은 지우지 않는다.
  let deletedChannel = false;
  const legacyChannel: string = LEGACY_SMART_CHANNEL_ID;
  // 혹시라도 두 채널 이름이 같아지는 변경이 생기면 지금 쓰는 채널을 지우지 않는다.
  if (legacyChannel !== ANALYSIS_CHANNEL_ID) {
    const deleted = await attempt(async () => {
      await adapter.deleteNotificationChannel(legacyChannel);
      return true;
    });
    deletedChannel = deleted === true;
    if (deleted === null) ok = false;
  }

  // 4) 모두 끝났으면 마커를 남겨 다음 실행부터는 건너뛴다.
  if (ok) {
    const stamped = await attempt(async () => {
      await adapter.writeMarker(LEGACY_CLEANUP_KEY, new Date().toISOString());
      return true;
    });
    if (stamped === null) ok = false;
  }

  return {
    ran: true,
    stoppedGeofencing: geofencing === true || updates === true,
    removedTargets: removedTargets === true,
    cancelledSmart,
    keptAnalysis,
    deletedChannel,
  };
}
