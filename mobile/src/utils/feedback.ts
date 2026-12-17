import { motion } from '../theme/tokens';
import { resolveDecorativeMotion } from '../services/motionPreference';

/**
 * 마이크로 인터랙션 계획.
 *
 * "행동에 대한 반응"만 만든다. 상시 루프는 없다.
 * - 사용자가 누르면: `press` 길이의 눌림 반응(PressableScale) + 가벼운 진동
 * - 저장이 끝나면: 체크 표시 팝(작게 튀었다 앉음) + 성공 진동
 * - 추출 시작/완료/실패, 후보 선택, 되돌리기: 짧은 페이드·슬라이드·체크 팝
 *
 * 2026-12-17 서우 님 요청: "조잡한 작은 폭죽 효과는 필요 없고, 손끝에 착 감기는 조작감".
 * 저장 성공의 폭죽(파티클)은 없앴다. 남은 것은 **체크 표시가 스프링으로 작게 튀는 것**과
 * 손끝 진동뿐이고, 그래서 화면에 떠다니는 장식이 하나도 없다.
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

export interface FeedbackPlan {
  event: FeedbackEvent;
  /** 눌림·전환·체크 팝 같은 장식 모션을 그릴지. */
  animated: boolean;
  /** 이 반응의 길이(ms). */
  duration: number;
  /** 완료 순간에 작은 체크 표시를 튀게 그릴지(폭죽 아님). */
  celebrate: boolean;
  /** 캐릭터를 움직일지(정지 상태에서도 그림은 그대로 보인다). */
  characterAnimated: boolean;
  /** 이벤트가 부르는 실제 동작(저장·되돌리기·선택)은 모션과 무관하게 항상 실행된다. */
  actionRuns: true;
}

const EVENT_DURATION: Record<FeedbackEvent, number> = {
  press: motion.press,
  save: motion.success,
  undo: motion.success,
  candidate: motion.fade,
  'extract-start': motion.transition,
  'extract-done': motion.transition,
  'extract-error': motion.transition,
  tab: motion.transition,
  sheet: motion.sheet,
};

export function planFeedback(event: FeedbackEvent, state: MotionStateInput): FeedbackPlan {
  const animated = resolveDecorativeMotion(state);
  return {
    event,
    animated,
    duration: EVENT_DURATION[event],
    // 저장·되돌리기는 완료 순간 체크가 톡 튄다. 모션을 꺼 두면 그리지 않는다.
    celebrate: (event === 'save' || event === 'undo') && animated,
    characterAnimated: animated,
    actionRuns: true,
  };
}
