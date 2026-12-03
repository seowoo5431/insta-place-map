/**
 * 땅콩 캐릭터의 눈 깜빡임·스프링·상시 모션 값.
 *
 * 여기에는 React Native 를 import 하지 않는다. 숫자와 순수 함수만 두어야
 * node 테스트(tsx --test)에서 그대로 검사할 수 있다.
 *
 * 땅콩이는 이 앱의 첫인상이다. 다만 움직임은 **마이크로 인터랙션**으로 둔다 — 요란하게 흔드는
 * 대신 손끝에 쫀득하게 붙는 탄력과 절제된 리듬으로 "살아 있다"를 보여 준다.
 * 작은 크기(38~40px)에서도 보이도록 숨쉬기는 1.6초·1.07배·5px, 좌우 갸우뚱 ±2.2도.
 * 로그인 화면의 엉덩이춤은 0.5초 뒤 1.6초 동안 추고, 멈춘 뒤 4.5초마다 다시 춘다.
 *
 * - 깜빡임은 `idle` 에서만, 2.5~3.5초 사이 무작위 간격으로 한 번(총 140ms).
 * - 감는 시간·뜨는 시간을 나눠야 "깜빡" 이 아니라 "감았다 뜬다"로 보인다.
 * - 기기 '동작 줄이기'나 앱 토글이 꺼져 있으면 `shouldBlink`·`shouldDance` 가 false 라 아예 예약하지 않는다.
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

// --------------------------------------------------------------------------- //
// 숨쉬기 (idle — 화면 어디서나 늘 도는 기본 모션)
// --------------------------------------------------------------------------- //
/** idle 숨쉬기 한 방향(ms). 0→1→0 이 한 주기(3.2초)다. */
export const BREATHE_DURATION = 1600;
/** 숨쉬기 최대 확대(1 = 없음). 1.07이면 작은 땅콩도 숨쉬는 게 보인다. */
export const BREATHE_SCALE = 1.07;
/** 숨쉬기 최대 상승(px). */
export const BREATHE_RISE = 5;
/** idle 좌우 갸우뚱 최대 각도(deg). 숨쉬기와 같은 박자로 흔들린다. */
export const IDLE_SWAY_DEG = 2.2;

/** 갸우뚱 각도(deg). `progress` 0~1 에서 0 → +최대 → 0 → −최대. */
export function idleSway(progress: number): number {
  const raw = Number(progress);
  const p = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  const value = Math.round(Math.sin(2 * Math.PI * p) * IDLE_SWAY_DEG * 1000) / 1000;
  return value === 0 ? 0 : value;
}

// --------------------------------------------------------------------------- //
// 상태별 모션 (searching·planting)
// --------------------------------------------------------------------------- //
/** 돋보기로 기웃거릴 때 좌우로 움직이는 거리(px). */
export const SEARCH_SHIFT_X = 3;
/** 기웃거릴 때 기우는 각도(deg). */
export const SEARCH_TILT_DEG = 4;
/** 기웃거리며 목을 빼는 높이(px). */
export const SEARCH_PEEK_Y = 4;
/** 환호 점프 높이(px). */
export const PLANT_JUMP_Y = 10;
/** 환호할 때 부풀어 오르는 비율(0.1 = 10%). */
export const PLANT_POP = 0.08;
/** 환호하며 흔드는 각도(deg). */
export const PLANT_TILT_DEG = 3;

export interface MotionFrame {
  x: number;
  rotate: number;
  y: number;
  scale: number;
}

function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/** `searching` 한 박자(0~1): 오른쪽으로 기웃 → 제자리 → 왼쪽으로 기웃. */
export function searchFrame(progress: number): MotionFrame {
  const raw = Number(progress);
  const p = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  const sway = Math.sin(2 * Math.PI * p);
  return {
    x: round3(sway * SEARCH_SHIFT_X),
    rotate: round3(sway * SEARCH_TILT_DEG),
    y: round3(-Math.abs(sway) * SEARCH_PEEK_Y),
    scale: 1,
  };
}

/** `planting` 한 번의 환호(0~1): 크게 떠올랐다 내려오며 부푼다. */
export function plantFrame(progress: number): MotionFrame {
  const raw = Number(progress);
  const p = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  const lift = Math.sin(Math.PI * p);
  return {
    x: 0,
    rotate: round3(Math.sin(2 * Math.PI * p) * PLANT_TILT_DEG),
    y: round3(-lift * PLANT_JUMP_Y),
    scale: round3(1 + lift * PLANT_POP),
  };
}

// --------------------------------------------------------------------------- //
// 엉덩이춤 (로그인·회원가입 첫 화면에서 반복)
// --------------------------------------------------------------------------- //
/**
 * 로그인 화면의 땅콩이가 **서 있다가(0.5초) 엉덩이춤**을 춘다.
 *
 * - 한 박자(0.4초)마다 좌우로 살랑: `translateX` + `rotate` 스웨이.
 * - 박자마다 살짝 뜨며 바운스(`translateY`), 그때 몸이 가로로 퍼지고 세로로 늘어난다
 *   (`scaleX`↓·`scaleY`↑ = 스트레치). 내려올 때는 반대로 살짝 눌린다(스쿼시).
 * - 두 번 왕복(1.6초)하고 숨쉬기로 돌아간다. 멈춘 뒤 4.5초마다 다시 춘다.
 * - 기기 '동작 줄이기'면 아예 시작하지 않는다.
 */
export const DANCE_START_DELAY = 500;
/** 한 박자(0 → 1) 길이(ms). 왕복은 두 박자다. */
export const DANCE_BEAT = 400;
/** 좌우 왕복 횟수. */
export const DANCE_CYCLES = 2;
/** 춤 전체 길이(ms). 타임라인에서 계산해 상수와 어긋나면 테스트가 잡는다. */
export const DANCE_DURATION = DANCE_BEAT * 2 * DANCE_CYCLES;
/** 춤이 끝난 뒤 다음 춤까지 쉬는 시간(ms). */
export const DANCE_REPEAT_INTERVAL = 4500;
/** 좌우로 흔드는 최대 거리(px). 작은 크기에서도 보이되 과하지 않게 8px. */
export const DANCE_SHIFT_X = 8;
/** 몸을 기울이는 최대 각도(deg). */
export const DANCE_SWAY_DEG = 9;
/** 박자마다 뜨는 최대 높이(px). */
export const DANCE_BOUNCE_Y = 5;
/** 뜰 때 가로로 줄어드는 비율(0.06 = 6% 좁아짐 → 스트레치). */
export const DANCE_SQUASH_X = 0.05;
/** 뜰 때 세로로 늘어나는 비율(0.08 = 8% 길어짐). */
export const DANCE_STRETCH_Y = 0.07;

export type DanceStep = { toValue: 0 | 1; duration: number };

/** 춤 한 번의 애니메이션 순서(0→1, 1→0 을 왕복 횟수만큼). */
export function danceTimeline(): DanceStep[] {
  const steps: DanceStep[] = [];
  for (let cycle = 0; cycle < DANCE_CYCLES; cycle += 1) {
    steps.push({ toValue: 1, duration: DANCE_BEAT });
    steps.push({ toValue: 0, duration: DANCE_BEAT });
  }
  return steps;
}

/** 춤 애니메이션 총 길이(ms). */
export function danceTimelineDuration(): number {
  return danceTimeline().reduce((sum, step) => sum + step.duration, 0);
}

export interface DanceFrame {
  /** 좌우 위치(px, +면 오른쪽). */
  x: number;
  /** 기울기(deg). */
  rotate: number;
  /** 위로 뜬 높이(px, 음수). */
  y: number;
  scaleX: number;
  scaleY: number;
}

/**
 * 한 박자 안의 자세(`progress` 0~1). 0.25에서 오른쪽 끝, 0.75에서 왼쪽 끝이다.
 * 컴포넌트의 보간 키프레임과 같은 숫자를 쓰도록 상수에서 계산한다.
 */
export function danceFrame(progress: number): DanceFrame {
  const raw = Number(progress);
  const p = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  const sway = Math.sin(2 * Math.PI * p);
  // 박자(오른쪽·왼쪽 끝)에서 가장 높이 뜨고, 가운데를 지날 때는 발이 땅에 닿는다.
  const lift = Math.abs(sway);
  return {
    x: round3(sway * DANCE_SHIFT_X),
    rotate: round3(sway * DANCE_SWAY_DEG),
    y: round3(-lift * DANCE_BOUNCE_Y),
    scaleX: round3(1 - lift * DANCE_SQUASH_X),
    scaleY: round3(1 + lift * DANCE_STRETCH_Y),
  };
}

/** 춤 출 자격: 애니메이션이 켜져 있고, 상태가 idle(가만히 서 있는 그림)일 때. */
export function shouldDance(dance: boolean, state: string, animated: boolean): boolean {
  return dance && animated && state === 'idle';
}

// --------------------------------------------------------------------------- //
// 탭 반응 (손가락으로 콕 — 즉시 한 번 톡)
// --------------------------------------------------------------------------- //
/** 탭 반응 전체 길이(ms). */
export const TAP_DURATION = 520;
/** 탭할 때 부풀어 오르는 비율(0.12 = 12% 커졌다 돌아온다). */
export const TAP_POP_SCALE = 0.08;
/** 탭할 때 흔드는 각도(deg). */
export const TAP_WIGGLE_DEG = 6;

export type TapStep = { toValue: 0 | 1; duration: number };

/** 탭 반응 순서: 0→1(빠르게 튀어 오름) → 1→0(스프링처럼 내려앉음). */
export function tapTimeline(): TapStep[] {
  return [
    { toValue: 1, duration: 160 },
    { toValue: 0, duration: TAP_DURATION - 160 },
  ];
}

/** 탭 반응 애니메이션 총 길이(ms). */
export function tapTimelineDuration(): number {
  return tapTimeline().reduce((sum, step) => sum + step.duration, 0);
}

/** 탭 반응 자세(0~1): 부풀고 좌우로 한 번 흔든 뒤 제자리. */
export function tapFrame(progress: number): { scale: number; rotate: number } {
  const raw = Number(progress);
  const p = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  return {
    scale: round3(1 + Math.sin(Math.PI * p) * TAP_POP_SCALE),
    rotate: round3(Math.sin(2 * Math.PI * p) * TAP_WIGGLE_DEG),
  };
}

/** 탭 반응을 할 수 있는지(동작 줄이기면 조용히 넘어간다). */
export function shouldReactToTap(animated: boolean): boolean {
  return animated;
}

/** 작은 표식은 정적으로, 움직임은 큰 히어로와 상태 안내에만 쓴다. */
export function shouldAnimateCharacter(state: string, size: number, animated: boolean, reducedMotion: boolean): boolean {
 if (!animated || reducedMotion || !Number.isFinite(size)) return false;
 if (state === "idle") return size >= 72;
 return (state === "searching" || state === "planting") && size >= 48;
}
