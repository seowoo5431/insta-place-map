/**
 * 가벼운 햅틱 피드백.
 *
 * - 필터 칩·핀·코스 카드를 누를 때 손끝에 아주 짧은 반응만 준다(진동이 아님).
 * - 기기 설정(동작 줄이기)과 무관한 촉각 피드백이라 `enabled`는 호출부가 정한다.
 * - 햅틱을 지원하지 않는 기기·웹·Expo Go 제한에서는 조용히 아무 것도 하지 않는다.
 *   실패해도 저장·이동 같은 실제 동작은 그대로다(장식일 뿐).
 *
 * `expo-haptics` 는 **처음 울릴 때 지연 로드**한다. 예전 바이너리(네이티브 모듈이 없는
 * TestFlight 빌드)에 이 JS 번들이 얹혀도 import 단계에서 앱이 죽지 않고, 이 함수만 no-op 된다.
 */

type HapticsModule = typeof import('expo-haptics');

export type HapticKind = 'tap' | 'select' | 'success' | 'warning';

let cached: HapticsModule | null | undefined;

function loadHaptics(): HapticsModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-haptics') as HapticsModule;
  } catch {
    cached = null;
  }
  return cached;
}

export async function haptic(kind: HapticKind = 'tap', enabled = true): Promise<void> {
  if (!enabled) return;
  try {
    const Haptics = loadHaptics();
    if (!Haptics) return;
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
