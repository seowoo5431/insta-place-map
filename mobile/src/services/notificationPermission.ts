import type { PermissionState } from './nearbyReminder';

/** 위치와 알림 권한을 섞지 않는다. 알림 거부를 foreground_only로 보아 켜지 않게 한다. */
export function reminderPermissionState(
  foregroundGranted: boolean,
  notificationsGranted: boolean,
  backgroundGranted: boolean,
): PermissionState {
  if (!foregroundGranted) return 'denied';
  if (!notificationsGranted) return 'notifications_denied';
  return backgroundGranted ? 'granted' : 'foreground_only';
}
