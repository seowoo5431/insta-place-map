import * as Notifications from 'expo-notifications';

const KIND = 'place-visit-reminder';

/** 기능 종료 전에 예약했던 방문 알림만 취소한다. 주변·공유 결과 알림에는 손대지 않는다. */
export async function clearRetiredVisitReminders(): Promise<void> {
  const items = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(items
    .filter((item) => item.content.data?.kind === KIND)
    .map((item) => Notifications.cancelScheduledNotificationAsync(item.identifier)));
}
