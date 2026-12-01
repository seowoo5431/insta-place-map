import { motion } from '../theme/tokens';
import { resolveDecorativeMotion } from '../services/motionPreference';

/**
 * 마이크로 인터랙션 계획.
 *
 * "행동에 대한 반응"만 만든다. 상시 루프는 없다.
 * - 사용자가 누르면: `tap` 길이의 눌림 반응(PressableScale)
 * - 저장이 끝나면: 폭죽 1회 + 저장 완료 카드(캐릭터 planting)
 * - 추출 시작/완료/실패, 후보 선택, 되돌리기: 짧은 페이드·슬라이드·체크 팝
 *
 * 중요한 규칙: 모션은 장식이라서, 꺼져 있어도 저장·되돌리기·후보 선택은 **그대로** 실행된다.
 * 이 파일은 react-native 를 import 하지 않는다(테스트에서 그대로 검사한다).
 */

export type FeedbackEvent =
  | 'press'
  | 'save'
  | 'undo'
  | 'candidate'
  | 'extract-start'
  | 'extract-done'
  | 'extract-error'
  | 'tab'
  | 'sheet';

export interface MotionStateInput {
  /** 사용자 토글(앱 설정) */
  userEnabled: boolean;
  /** 기기 '동작 줄이기' */
  systemReduceMotion: boolean;
}

export interface ConfettiPlan {
  /** 장식 모션이 켜져 있을 때만 true. */
  enabled: boolean;
  particles: number;
  duration: number;
  /** 폭죽은 화면 맨 위에 겹쳐 그리되 입력을 절대 가로채지 않는다. */
  pointerEvents: 'none';
}

export interface FeedbackPlan {
  event: FeedbackEvent;
  /** 눌림·전환·체크 팝 같은 장식 모션을 그릴지. */
  animated: boolean;
  /** 이 반응의 길이(ms). */
  duration: number;
  confetti: ConfettiPlan;
  /** 캐릭터를 움직일지(정지 상태에서도 그림은 그대로 보인다). */
  characterAnimated: boolean;
  /** 이벤트가 부르는 실제 동작(저장·되돌리기·선택)은 모션과 무관하게 항상 실행된다. */
  actionRuns: true;
}

const EVENT_DURATION: Record<FeedbackEvent, number> = {
  press: motion.tap,
  save: motion.success,
  undo: motion.success,
  candidate: motion.fade,
  'extract-start': motion.transition,
  'extract-done': motion.transition,
  'extract-error': motion.transition,
  tab: motion.transition,
  sheet: motion.sheet,
};

/** 폭죽 파티클 수 상한(성능). 화면에서 넘겨도 여기서 잘린다. */
export function clampParticleCount(count: number = motion.confettiParticles): number {
  if (!Number.isFinite(count)) return motion.confettiParticles;
  const rounded = Math.round(count);
  if (rounded < 0) return 0;
  return Math.min(rounded, motion.confettiMaxParticles);
}

export function planFeedback(event: FeedbackEvent, state: MotionStateInput): FeedbackPlan {
  const animated = resolveDecorativeMotion(state);
  const celebrate = event === 'save' && animated;
  return {
    event,
    animated,
    duration: EVENT_DURATION[event],
    confetti: {
      enabled: celebrate,
      particles: celebrate ? clampParticleCount() : 0,
      duration: Math.min(motion.confettiDuration, 1500),
      pointerEvents: 'none',
    },
    characterAnimated: animated,
    actionRuns: true,
  };
}

/** 폭죽 한 알. 위치·회전은 미리 정해 두어 매번 같은 모양으로 터진다. */
export interface ConfettiParticle {
  /** 가로 위치(0~1). 화면 폭에 곱해 쓴다. */
  x: number;
  /** 위로 솟는 높이(px). */
  rise: number;
  /** 떨어지며 흘러가는 양(px). */
  drift: number;
  /** 마지막 각도(deg). */
  spin: number;
  /** 시작 지연(ms). 한 번에 다 터지지 않게 조금씩 어긋나게 둔다. */
  delay: number;
  /** 색 인덱스(0~2). 컴포넌트가 팔레트 색으로 바꾼다. */
  color: 0 | 1 | 2;
  scale: number;
}

/**
 * 폭죽 배치. 시드 기반이라 같은 입력이면 같은 모양이 나온다(테스트 가능).
 * 모든 값은 화면을 벗어나지 않도록 범위를 고정한다.
 */
export function confettiParticles(
  count: number = motion.confettiParticles,
  seed: number = 7,
): ConfettiParticle[] {
  const total = clampParticleCount(count);
  let state = (seed * 9301 + 49297) % 233280;
  const next = () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
  const particles: ConfettiParticle[] = [];
  for (let index = 0; index < total; index += 1) {
    const unit = total === 1 ? 0.5 : index / (total - 1);
    particles.push({
      // 고르게 퍼뜨리되 조금씩 흔들어 자연스럽게.
      x: Math.min(0.94, Math.max(0.06, unit * 0.88 + 0.06 + (next() - 0.5) * 0.06)),
      rise: 46 + Math.round(next() * 44), // 46~90px
      drift: Math.round((next() - 0.5) * 52), // -26~26px
      spin: Math.round(120 + next() * 200) * (next() > 0.5 ? 1 : -1),
      delay: Math.round(index * (motion.stagger / 2)),
      color: (index % 3) as 0 | 1 | 2,
      scale: 0.75 + next() * 0.5,
    });
  }
  return particles;
}

/** 폭죽 한 번의 전체 길이(가장 늦게 뜬 알까지). 1.5초를 넘지 않는다. */
export function confettiTotalDuration(particles: ConfettiParticle[] = confettiParticles()): number {
  const lastDelay = particles.reduce((max, particle) => Math.max(max, particle.delay), 0);
  return Math.min(1500, motion.confettiDuration + lastDelay);
}
