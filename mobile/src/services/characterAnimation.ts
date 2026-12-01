/**
 * 비트(Beet) 캐릭터의 눈 깜빡임·스프링 모션 값.
 *
 * 여기에는 React Native 를 import 하지 않는다. 숫자와 순수 함수만 두어야
 * node 테스트(tsx --test)에서 그대로 검사할 수 있다.
 *
 * - 깜빡임은 `idle` 에서만, 2.5~3.5초 사이 무작위 간격으로 한 번(총 140ms).
 * - 감는 시간·뜨는 시간을 나눠야 "깜빡" 이 아니라 "감았다 뜬다"로 보인다.
 * - 기기 '동작 줄이기'나 앱 토글이 꺼져 있으면 `shouldBlink` 가 false 라 아예 예약하지 않는다.
 */

/** 깜빡임 전체 길이(ms). 감기+머무름+뜨기 합과 같다. */
export const BLINK_DURATION = 140;
/** 눈을 감는 시간(ms). */
export const BLINK_CLOSE = 45;
/** 감은 채 머무는 시간(ms). */
export const BLINK_HOLD = 50;
/** 눈을 뜨는 시간(ms). */
export const BLINK_OPEN = 45;
/** 다음 깜빡임까지의 최소·최대 간격(ms). */
export const BLINK_MIN_INTERVAL = 2500;
export const BLINK_MAX_INTERVAL = 3500;
/** 난수를 읽지 못했을 때 쓰는 간격(ms). 가장 보수적으로 가장 늦게 깜빡인다. */
export const NEXT_BLINK_FALLBACK = BLINK_MIN_INTERVAL;

/** 깜빡임 이미지를 보여 줄 상태(가만히 서 있는 idle 한정). */
export function shouldBlink(state: string, animated: boolean): boolean {
  return animated && state === 'idle';
}

/**
 * 다음 깜빡임까지 기다릴 시간(ms).
 * `random` 은 0 이상 1 미만을 돌려주는 함수(테스트에서 고정값을 넣는다).
 * 범위를 벗어난 값이 들어와도 항상 [BLINK_MIN_INTERVAL, BLINK_MAX_INTERVAL] 안으로 자른다.
 */
export function nextBlinkDelay(random: () => number = Math.random): number {
  const raw = Number(random());
  if (!Number.isFinite(raw)) return NEXT_BLINK_FALLBACK;
  const unit = Math.min(Math.max(raw, 0), 1);
  return Math.round(BLINK_MIN_INTERVAL + unit * (BLINK_MAX_INTERVAL - BLINK_MIN_INTERVAL));
}

export type BlinkStep = { kind: 'opacity'; toValue: 1 | 0; duration: number } | { kind: 'hold'; duration: number };

/** 깜빡임 한 번의 애니메이션 순서. 길이 합이 BLINK_DURATION 과 같아야 한다. */
export function blinkTimeline(): BlinkStep[] {
  return [
    { kind: 'opacity', toValue: 1, duration: BLINK_CLOSE },
    { kind: 'hold', duration: BLINK_HOLD },
    { kind: 'opacity', toValue: 0, duration: BLINK_OPEN },
  ];
}

/** 깜빡임 애니메이션 총 길이(ms). 타임라인에서 계산해 상수와 어긋나면 테스트가 잡는다. */
export function blinkTimelineDuration(): number {
  return blinkTimeline().reduce((sum, step) => sum + step.duration, 0);
}

/** 상태가 바뀔 때: 살짝 작게 시작해 스프링으로 제자리에 튀어 오른다. */
export const ENTER_SPRING = { friction: 5.5, tension: 110 } as const;
/** 시작 크기(1 = 원래 크기). */
export const ENTER_FROM_SCALE = 0.86;
/** 손가락으로 눌렀을 때 줄어드는 비율. */
export const PRESS_SCALE = 0.06;
/** 누르는 순간의 스프링(빠르게 반응). */
export const PRESS_SPRING = { friction: 4.5, tension: 220 } as const;
/** 손을 뗄 때의 스프링(살짝 넘쳤다 돌아오는 '쫀득함'). */
export const RELEASE_SPRING = { friction: 3.2, tension: 150 } as const;
/** idle 숨쉬기 한 주기(ms). 상시 흔들림은 이 정도로만 둔다. */
export const BREATHE_DURATION = 2600;
/** 숨쉬기 최대 확대(1 = 없음). */
export const BREATHE_SCALE = 1.045;
/** 숨쉬기 최대 상승(px). */
export const BREATHE_RISE = 4;
