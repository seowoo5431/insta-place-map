/** 1·5·10·20번째 저장에 땅콩이가 건네는 축하(브랜딩). */

export interface SaveMilestone {
  /** 지금 넘어선 누적 저장 개수. */
  count: number;
  /** 땅콩이 옆에 붙는 짧은 배지. */
  badge: string;
  /** 축하 문장. */
  message: string;
}

export const SAVE_MILESTONES = [1, 5, 10, 20] as const;

const MESSAGES: Record<(typeof SAVE_MILESTONES)[number], { badge: string; message: string }> = {
  1: { badge: '첫 땅콩', message: '첫 번째 땅콩을 심었어요! 🥜' },
  5: { badge: '5곳', message: '벌써 5곳! 나만의 지도가 채워지고 있어요' },
  10: { badge: '10곳', message: '10곳 돌파! 이제 진짜 나만의 지도예요' },
  20: { badge: '20곳', message: '20곳! 어디 가도 땅콩 지도가 든든해요' },
};

/**
 * 저장이 끝난 뒤 누적 개수가 마일스톤에 닿았으면 축하 문구를 돌려준다.
 *
 * 캡처로 여러 곳을 한 번에 담아 3 → 6곳이 되어도 5곳 축하를 건너뛰지 않는다
 * (`added` 만큼의 구간 안에서 가장 큰 마일스톤). 해당하지 않으면 `null`.
 */
export function milestoneForSave(totalAfter: number, added = 1): SaveMilestone | null {
  if (!Number.isFinite(totalAfter) || totalAfter <= 0) return null;
  const step = Number.isFinite(added) && added > 0 ? Math.floor(added) : 1;
  const from = Math.max(0, Math.floor(totalAfter) - step);
  const hit = [...SAVE_MILESTONES].reverse().find((value) => value > from && value <= totalAfter);
  if (hit === undefined) return null;
  const text = MESSAGES[hit];
  return { count: hit, badge: text.badge, message: text.message };
}
