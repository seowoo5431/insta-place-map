/**
 * 가벼운 햅틱 피드백.
 *
 * - 필터 칩·핀·코스 카드를 누를 때 손끝에 아주 짧은 반응만 준다(진동이 아님).
 * - 기기 설정(동작 줄이기)과 무관한 촉각 피드백이라 `enabled`는 호출부가 정한다.
 * - 햅틱을 지원하지 않는 기기·웹·Expo Go 제한에서는 조용히 아무 것도 하지 않는다.
 *   실패해도 저장·이동 같은 실제 동작은 그대로다(장식일 뿐).
 */

import * as Haptics from 'expo-haptics';

export type HapticKind = 'tap' | 'select' | 'success' | 'warning';

export async function haptic(kind: HapticKind = 'tap', enabled = true): Promise<void> {
  if (!enabled) return;
  try {
    if (kind === 'select') {
      await Haptics.selectionAsync();
    } else if (kind === 'success') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (kind === 'warning') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } else {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  } catch {
    // 무해한 no-op: 햅틱이 없는 환경에서도 화면은 그대로 동작한다.
  }
}

/** 실수로 연속 호출해도 과하지 않게, 같은 종류는 400ms 안에 한 번만 울린다. */
let lastAt = 0;
let lastKind: HapticKind | null = null;

export function hapticLight(kind: HapticKind = 'tap', enabled = true): void {
  const now = Date.now();
  if (kind === lastKind && now - lastAt < 400) return;
  lastAt = now;
  lastKind = kind;
  void haptic(kind, enabled);
}
