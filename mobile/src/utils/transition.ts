/**
 * 화면 전환·가장자리 스와이프의 손맛 값(#37).
 *
 * 화면 코드(Animated)와 분리해 숫자만 테스트한다. 150~250ms 안에서 끝나고, 손가락을 따라
 * 화면이 밀리며, 뒤로 가는 화면은 살짝 떠 보이게(그림자·모서리) 만든다 — iOS 기본 전환과 같은 느낌.
 */

export type ScreenEnterVariant = 'fade' | 'rise' | 'push';

export interface ScreenEnterValues {
  /** 시작 불투명도(1이면 페이드 없음). */
  opacityFrom: number;
  translateXFrom: number;
  translateYFrom: number;
  scaleFrom: number;
}

/** 진입 거리(px). 너무 멀면 느려 보이고, 0이면 방향감이 없다. */
export const SCREEN_ENTER_DISTANCE = { fade: 0, rise: 10, push: 18 } as const;
/** 진입 시간(ms). `motion.transition`(180)과 같은 대역. */
export const SCREEN_ENTER_DURATION = 210;
/** 시작 크기. 1에 가까워야 '줌'이 아니라 '떠오름'으로 보인다. */
export const SCREEN_ENTER_SCALE_FROM = 0.992;

export function screenEnterValues(variant: ScreenEnterVariant): ScreenEnterValues {
  const distance = SCREEN_ENTER_DISTANCE[variant] ?? 0;
  return {
    opacityFrom: variant === 'fade' ? 0 : 1,
    translateXFrom: variant === 'push' ? distance : 0,
    translateYFrom: variant === 'rise' ? distance : 0,
    scaleFrom: variant === 'fade' ? 1 : SCREEN_ENTER_SCALE_FROM,
  };
}

/**
 * 뒤로 밀리는 화면의 왼쪽 그림자 세기(0~0.22). 화면 폭의 10%를 밀면 최대에 가까워진다.
 * (뒤 화면이 어두워지는 대신, 앞 화면이 떠서 뒤로 간다는 신호를 준다.)
 */
export function edgeSwipeShadow(dx: number, width: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(width) || width <= 0 || dx <= 0) return 0;
  return Math.min(0.22, (dx / width) * 2.2);
}

/** 뒤로 밀리는 화면의 모서리(0~14px). 밀수록 둥글어져 카드처럼 뒤로 물러난다. */
export function edgeSwipeCorner(dx: number, width: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(width) || width <= 0 || dx <= 0) return 0;
  return Math.min(14, (dx / width) * 140);
}
