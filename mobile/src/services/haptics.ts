/**
 * 손끝 피드백(햅틱).
 *
 * 2026-12-17 손맛 개편: 폭죽 같은 장식 대신 아이폰 특유의 '톡' 하는 반응을 앱 전체에 같은 결로 깐다.
 *
 * | 종류 | 쓰는 자리 | 아이폰 반응 |
 * |---|---|---|
 * | `tap` | 일반 버튼을 눌렀을 때(PressableScale 기본) | 가벼운 임팩트 |
 * | `soft` | 목록 카드·넓은 면을 눌렀을 때 | 아주 부드러운 임팩트 |
 * | `select` | 필터 칩·별점·탭·시트 단계처럼 '고르는' 동작 | 선택 틱 |
 * | `medium` | 폴더 담기·동선에 넣기처럼 한 단계 굵은 확정 | 중간 임팩트 |
 * | `rigid` | 핀을 지도에 꽂을 때처럼 '딱' 붙는 동작 | 단단한 임팩트 |
 * | `success` | 저장·다녀옴 완료 | 성공 알림 |
 * | `warning` | 되돌릴 수 있는 주의(삭제 확인 열기 등) | 경고 알림 |
 * | `error` | 실패·삭제처럼 되돌리기 어려운 동작 | 오류 알림 |
 *
 * 규칙
 * - 진동은 **장식**이다. 지원하지 않는 기기·웹·Expo Go·예전 바이너리에서는 조용히 아무 것도 하지 않는다.
 *   실패해도 저장·이동 같은 실제 동작은 그대로다.
 * - `expo-haptics` 는 **처음 울릴 때 지연 로드**한다. 네이티브 모듈이 없는 빌드에 이 JS 번들이
 *   얹혀도 import 단계에서 앱이 죽지 않고, 이 함수만 no-op 된다.
 * - 한 번의 손짓에 한 번만 울린다. `PressableScale` 이 누르는 순간 `tap` 을 주고 화면이
 *   `onPress` 에서 `select`·`success` 를 또 주면 두 번 울려 조잡해진다. 그래서 아주 짧은
 *   간격(기본 55ms) 안의 두 번째 요청은 버리고, 같은 종류의 연타도 320ms 안에는 한 번만 낸다.
 * - 모션을 꺼 둔 사용자에게는 울리지 않는다(호출부가 `enabled` 로 정한다 — 진동도 손맛이라 같은 설정).
 */

type HapticsModule = typeof import('expo-haptics');

export type HapticKind = 'tap' | 'soft' | 'select' | 'medium' | 'rigid' | 'success' | 'warning' | 'error';

/** 종류별 실제 호출. 모듈 없이도 검사할 수 있게 순수 값으로 먼저 정한다. */
export type HapticCall =
  | { via: 'selection' }
  | { via: 'impact'; style: 'Light' | 'Soft' | 'Medium' | 'Rigid' }
  | { via: 'notification'; type: 'Success' | 'Warning' | 'Error' };

export const HAPTIC_CALLS: Record<HapticKind, HapticCall> = {
  tap: { via: 'impact', style: 'Light' },
  soft: { via: 'impact', style: 'Soft' },
  select: { via: 'selection' },
  medium: { via: 'impact', style: 'Medium' },
  rigid: { via: 'impact', style: 'Rigid' },
  success: { via: 'notification', type: 'Success' },
  warning: { via: 'notification', type: 'Warning' },
  error: { via: 'notification', type: 'Error' },
};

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
    const call = HAPTIC_CALLS[kind] ?? HAPTIC_CALLS.tap;
    if (call.via === 'selection') {
      await Haptics.selectionAsync();
      return;
    }
    if (call.via === 'notification') {
      const type = {
        Success: Haptics.NotificationFeedbackType.Success,
        Warning: Haptics.NotificationFeedbackType.Warning,
        Error: Haptics.NotificationFeedbackType.Error,
      }[call.type];
      await Haptics.notificationAsync(type);
      return;
    }
    const style = {
      Light: Haptics.ImpactFeedbackStyle.Light,
      Soft: Haptics.ImpactFeedbackStyle.Soft,
      Medium: Haptics.ImpactFeedbackStyle.Medium,
      Rigid: Haptics.ImpactFeedbackStyle.Rigid,
    }[call.style];
    await Haptics.impactAsync(style);
  } catch {
    // 무해한 no-op: 햅틱이 없는 환경에서도 화면은 그대로 동작한다.
  }
}

/** 한 손짓에 한 번. 어떤 종류든 이 간격 안의 두 번째 요청은 버린다. */
const MIN_GAP_MS = 55;
/**
 * 같은 결(임팩트·선택)끼리는 이 간격 안에서 한 번만.
 * 누름 진동(`tap`)과 손을 뗄 때의 선택 진동(`select`)이 한 번의 탭에서 두 번 울리면
 * '딸깍딸깍' 두 번 눌린 것처럼 느껴진다. 한 손짓 = 한 번의 톡.
 */
const SAME_FAMILY_GAP_MS = 250;
/** 같은 종류의 연타(스크롤하며 칩을 훑는 등)는 이 간격 안에서 한 번만. */
const REPEAT_GAP_MS = 320;

/** 알림(성공·경고·오류)은 확실히 한 번 더 울려야 해서 임팩트와 따로 센다. */
export function hapticFamily(kind: HapticKind): 'impact' | 'notification' {
  return HAPTIC_CALLS[kind].via === 'notification' ? 'notification' : 'impact';
}

let lastAt = 0;
let lastKind: HapticKind | null = null;

/** 테스트·화면 재진입에서 시계를 되돌린다(앱 동작에는 영향 없음). */
export function resetHapticThrottle(): void {
  lastAt = 0;
  lastKind = null;
}

/**
 * 이 요청을 울릴지. 순수 함수라 테스트에서 시계를 직접 넣어 확인한다.
 * - 방금(55ms 안) 무엇이든 울렸으면 버린다 → 누름 진동과 onPress 진동이 겹치지 않는다.
 * - 같은 종류는 320ms 안에 한 번만 → 스크롤하며 칩을 훑어도 부들부들하지 않는다.
 */
export function shouldPlayHaptic(
  kind: HapticKind,
  now: number,
  last: { at: number; kind: HapticKind | null },
): boolean {
  const gap = now - last.at;
  if (gap < MIN_GAP_MS) return false;
  if (last.kind && hapticFamily(last.kind) === hapticFamily(kind) && gap < SAME_FAMILY_GAP_MS) return false;
  if (kind === last.kind && gap < REPEAT_GAP_MS) return false;
  return true;
}

/** 눌림·선택처럼 화면에서 자주 부르는 자리용. 중복은 조용히 걸러 낸다. */
export function hapticLight(kind: HapticKind = 'tap', enabled = true): void {
  if (!enabled) return;
  const now = Date.now();
  if (!shouldPlayHaptic(kind, now, { at: lastAt, kind: lastKind })) return;
  lastAt = now;
  lastKind = kind;
  void haptic(kind, enabled);
}

/**
 * 화면이 직접 고른 '완료' 진동처럼 확실히 한 번 울려야 하는 자리.
 * 중복 간격은 그대로 지키되(누름 진동과 겹치지 않게), 같은 종류라도 320ms 만 지나면 다시 울린다.
 */
export function hapticSuccess(enabled = true): void {
  hapticLight('success', enabled);
}
