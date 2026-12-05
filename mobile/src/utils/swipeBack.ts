/**
 * iOS 가장자리 스와이프 뒤로가기 판정.
 *
 * 화면 코드와 분리해 두어 숫자(가장자리 폭·완료 비율)를 테스트로 고정한다.
 * - 손가락이 화면 왼쪽 가장자리(기본 22px)에서 시작해야 한다. 목록을 옆으로 넘기는
 *   동작과 겹치지 않게 하려는 것이다.
 * - 가로로 10px 이상 움직였고, 세로보다 가로가 우세할 때만 화면 끌기를 시작한다.
 * - 놓는 순간 폭의 30%를 넘겼거나 오른쪽으로 빠르게(0.45px/ms) 튕기면 뒤로 간다.
 */
export const EDGE_SWIPE_WIDTH = 22;
export const EDGE_SWIPE_MIN_DISTANCE = 10;
export const EDGE_SWIPE_COMPLETE_RATIO = 0.3;
export const EDGE_SWIPE_COMPLETE_VELOCITY = 0.45;
/** 뒤로 가며 화면이 밀려나는 시간(ms). */
export const EDGE_SWIPE_EXIT_DURATION = 200;

export interface GestureFrame {
  /** 손가락이 처음 닿은 x(화면 왼쪽 기준). */
  x0: number;
  dx: number;
  dy: number;
  /** 놓는 순간의 가로 속도(px/ms). */
  vx?: number;
  /** 화면 폭. */
  width: number;
}

/** 가장자리에서 시작했는가. */
export function isEdgeStart(x0: number, edge: number = EDGE_SWIPE_WIDTH): boolean {
  const value = Number(x0);
  if (!Number.isFinite(value)) return false;
  return value >= 0 && value <= edge;
}

/** 이 움직임을 화면 끌기로 받아들일지. */
export function shouldStartSwipe(frame: Pick<GestureFrame, 'x0' | 'dx' | 'dy'>): boolean {
  const { x0, dx, dy } = frame;
  if (![x0, dx, dy].every((value) => Number.isFinite(value))) return false;
  if (!isEdgeStart(x0)) return false;
  if (dx < EDGE_SWIPE_MIN_DISTANCE) return false;
  // 세로 스크롤이 더 크면 목록 스크롤에 양보한다.
  return dx > Math.abs(dy) * 1.2;
}

/** 손을 뗄 때 뒤로 갈지(아니면 제자리로). */
export function shouldCompleteSwipe(frame: Pick<GestureFrame, 'dx' | 'vx' | 'width'>): boolean {
  const { dx, vx = 0, width } = frame;
  if (![dx, vx, width].every((value) => Number.isFinite(value))) return false;
  if (width <= 0) return false;
  if (dx <= 0) return false;
  if (dx >= width * EDGE_SWIPE_COMPLETE_RATIO) return true;
  return vx >= EDGE_SWIPE_COMPLETE_VELOCITY && dx >= EDGE_SWIPE_MIN_DISTANCE;
}

/** 화면이 밀려난 거리(0~폭). 왼쪽으로 끌면 0으로 붙잡는다. */
export function swipeTranslate(dx: number, width: number): number {
  const value = Number.isFinite(dx) ? dx : 0;
  const limit = Number.isFinite(width) && width > 0 ? width : 0;
  return Math.min(Math.max(0, value), limit);
}
