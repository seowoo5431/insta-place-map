/**
 * 프로필 배지(#18) — 저장 수·방문·동네/카테고리 마스터.
 *
 * 화면이 이미 가진 숫자(`/api/records`·`/api/auth/me`의 stats)만으로 계산한다.
 * 서버에 배지 테이블을 두지 않아도 되고, 조건을 바꾸면 앱 업데이트만으로 반영된다.
 * 캐릭터는 스플래시 전용 원칙이라 배지는 이모지·글자로만 표현한다.
 */

export interface BadgeCount {
  name: string;
  count: number;
  visited?: number;
}

export interface BadgeInput {
  saved: number;
  visited: number;
  love: number;
  regions?: BadgeCount[];
  categories?: BadgeCount[];
}

export interface Badge {
  id: string;
  label: string;
  detail: string;
  emoji: string;
  earned: boolean;
  /** 다음 단계까지 진행률(0~1). 이미 받았으면 1. */
  progress: number;
}

const SAVE_STEPS = [10, 30, 50, 100, 200, 500] as const;
const VISIT_STEPS = [1, 10, 30, 100] as const;

function stepProgress(value: number, steps: readonly number[]): { hit: number | null; progress: number; next: number } {
  let hit: number | null = null;
  for (const step of steps) {
    if (value >= step) hit = step;
  }
  const next = steps.find((step) => step > value) ?? steps[steps.length - 1]!;
  const previous = hit ?? 0;
  const span = Math.max(1, next - previous);
  return { hit, progress: Math.min(1, Math.max(0, (value - previous) / span)), next };
}

/** 동네·카테고리 마스터: 3곳 이상 담은 곳이 3개 이상이면 받는다. */
function masterProgress(counts: BadgeCount[] | undefined): { earned: boolean; progress: number; detail: string } {
  const qualified = (counts ?? []).filter((item) => item.count >= 3);
  const top = (counts ?? [])[0];
  return {
    earned: qualified.length >= 3,
    progress: Math.min(1, qualified.length / 3),
    detail: top ? `${top.name} ${top.count}곳` : '아직 없어요',
  };
}

export function badgesFor(input: BadgeInput): Badge[] {
  const saved = Math.max(0, Math.floor(input.saved || 0));
  const visited = Math.max(0, Math.floor(input.visited || 0));
  const save = stepProgress(saved, SAVE_STEPS);
  const visit = stepProgress(visited, VISIT_STEPS);
  const region = masterProgress(input.regions);
  const category = masterProgress(input.categories);
  return [
    {
      id: 'collector',
      label: save.hit ? `수집가 ${save.hit}` : '수집가',
      detail: save.hit ? `${save.hit}곳을 모았어요` : `${save.next}곳까지 ${save.next - saved}곳`,
      emoji: '🥜',
      earned: save.hit !== null,
      progress: save.progress,
    },
    {
      id: 'explorer',
      label: visit.hit ? `발도장 ${visit.hit}` : '발도장',
      detail: visit.hit ? `${visit.hit}곳을 다녀왔어요` : `${visit.next}곳까지 ${visit.next - visited}곳`,
      emoji: '👟',
      earned: visit.hit !== null,
      progress: visit.progress,
    },
    {
      id: 'again',
      label: input.love > 0 ? `또 갈래요 ${input.love}` : '또 갈래요',
      detail: input.love > 0 ? `${input.love}곳에 마음을 남겼어요` : '다녀온 곳에 마음을 남겨 보세요',
      emoji: '❤️',
      earned: input.love > 0,
      progress: input.love > 0 ? 1 : 0,
    },
    {
      id: 'region-master',
      label: '동네 마스터',
      detail: region.detail,
      emoji: '🗺️',
      earned: region.earned,
      progress: region.progress,
    },
    {
      id: 'category-master',
      label: '취향 마스터',
      detail: category.detail,
      emoji: '🎯',
      earned: category.earned,
      progress: category.progress,
    },
  ];
}

/** 대표 배지 한 줄(프로필 요약). 받은 것 중 가장 높은 단계. */
export function topBadge(badges: Badge[]): Badge | null {
  return [...badges].reverse().find((badge) => badge.earned) ?? null;
}
