/**
 * 시트를 아래로 끌어 닫는 판정.
 *
 * 컴포넌트 밖에 두어 숫자를 테스트로 고정한다(손맛은 임계값이 전부다).
 * - 92px 넘게 내리면 닫는다.
 * - 짧게 내려도 빠르게(0.8px/ms) 튕기면 닫는다(엄지 한 번 튕기는 동작).
 * - 위로 올리거나 제자리면 닫지 않는다.
 */
export const SHEET_DISMISS_DISTANCE = 92;
export const SHEET_DISMISS_VELOCITY = 0.8;
/** 스와이프를 시작했다고 볼 최소 아래 방향 이동(px). */
export const SHEET_DRAG_START = 6;

export interface SheetDragFrame {
  dy: number;
  dx: number;
}

/** 이 움직임을 시트 끌기로 받아들일지(세로 우세만). */
export function shouldStartSheetDrag(frame: SheetDragFrame): boolean {
  const { dy, dx } = frame;
  if (![dy, dx].every((value) => Number.isFinite(value))) return false;
  return dy > SHEET_DRAG_START && Math.abs(dy) > Math.abs(dx) * 1.2;
}

/** 손을 뗄 때 닫을지. */
export function shouldDismissSheet(frame: { dy: number; vy: number }): boolean {
  const { dy, vy } = frame;
  if (![dy, vy].every((value) => Number.isFinite(value))) return false;
  if (dy <= 0) return false;
  if (dy > SHEET_DISMISS_DISTANCE) return true;
  return vy > SHEET_DISMISS_VELOCITY && dy > 24;
}
