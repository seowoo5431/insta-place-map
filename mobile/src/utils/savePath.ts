/**
 * 사용자가 후보를 확인해야 할 때의 저장 경로를 한 곳에서 정한다.
 *
 * 홈에서 3탭, 공유 시트에서 넘어오면 1탭. 화면 문구도 여기 라벨을 그대로 쓴다
 * (문구가 바뀌면 테스트도 같이 깨져서, 경로가 조용히 늘어나는 것을 막는다).
 */
export type SaveEntry = 'share-intent' | 'home-paste';

export type SaveStepId = 'open-paste' | 'paste-and-draft' | 'draft' | 'save';

export interface SaveStep {
  id: SaveStepId;
  label: string;
}

export const SAVE_LABELS = {
  /** 홈 하단의 주 행동 버튼 */
  openPaste: '담기',
  /** 링크가 비어 있을 때: 붙여넣고 바로 분석을 시작한다. */
  pasteAndDraft: '붙여넣고 장소 찾기',
  /** 이미 링크가 있을 때 */
  draft: '장소 찾기',
  save: '내 지도에 저장',
} as const;

/** 홈에서 후보를 검토하는 경로: 담기 → 붙여넣고 장소 찾기 → 내 지도에 저장 */
export const HOME_PASTE_STEPS: SaveStep[] = [
  { id: 'open-paste', label: SAVE_LABELS.openPaste },
  { id: 'paste-and-draft', label: SAVE_LABELS.pasteAndDraft },
  { id: 'save', label: SAVE_LABELS.save },
];

/** 다른 앱에서 공유로 넘어온 경로: 확인 화면에서 저장 한 번. */
export const SHARE_INTENT_STEPS: SaveStep[] = [{ id: 'save', label: SAVE_LABELS.save }];

/** 이보다 많은 탭이 필요하면 흐름이 무거워진 것으로 본다. */
export const TAP_BUDGET = 3;

export function saveSteps(entry: SaveEntry): SaveStep[] {
  return entry === 'share-intent' ? SHARE_INTENT_STEPS : HOME_PASTE_STEPS;
}

export function tapsToSave(entry: SaveEntry): number {
  return saveSteps(entry).length;
}

export function isWithinTapBudget(entry: SaveEntry, budget: number = TAP_BUDGET): boolean {
  return tapsToSave(entry) <= budget;
}
