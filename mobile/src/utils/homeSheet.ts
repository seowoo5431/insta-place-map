/**
 * 홈 지도 하단 시트의 3단계 상태 전이 (순수 함수).
 *
 * - `min`: 기본 화면. 저장 개수와 지도 도구만 남긴다.
 * - `peek`: 요약 두 곳 미리보기.
 * - `open`: 62% 펼친 목록.
 *
 * 손가락 드래그는 아래로 `open → peek → min`, 위로 `min → peek → open` 한 단계씩.
 * 손잡이를 탭하면 `open → peek → min → peek …` 로 접고 펴기를 반복한다.
 * 지도 빈 곳을 탭하면 `min`(지도만 크게).
 */

export type SheetMode = 'min' | 'peek' | 'open';

/** 스와이프로 인정하는 최소 이동 거리(px). 28px보다 작은 흔들림은 탭으로 본다. */
export const SHEET_SWIPE_THRESHOLD = 28;

/** `open` 시트가 차지하는 화면 비율(%). 나머지는 지도가 보인다. */
export const SHEET_OPEN_PERCENT = 62;

export type SwipeIntent = 'down' | 'up' | 'none';

export function placeSheetSwipe(expanded: boolean, dy: number, velocity: number): 'expand' | 'collapse' | 'dismiss' | 'settle' {
  const threshold = Math.abs(dy) >= 12 && Math.abs(velocity) >= 0.65 && Math.sign(velocity) === Math.sign(dy)
    ? 11 : SHEET_SWIPE_THRESHOLD;
  const direction = swipeIntent(dy, threshold);
  if (direction === 'down') return expanded ? 'collapse' : 'dismiss';
  if (direction === 'up' && !expanded) return 'expand';
  return 'settle';
}

/** 세로 이동량으로 스와이프 방향을 정한다. 문턱값 이하는 `none`. */
export function swipeIntent(dy: number, threshold: number = SHEET_SWIPE_THRESHOLD): SwipeIntent {
  const value = Number(dy);
  if (!Number.isFinite(value)) return 'none';
  const limit = Number.isFinite(threshold) ? Math.max(0, threshold) : SHEET_SWIPE_THRESHOLD;
  if (value > limit) return 'down';
  if (value < -limit) return 'up';
  return 'none';
}

/** 아래로 밀면 한 단계 접는다(open → peek → min). min에서는 그대로. */
export function collapseSheet(mode: SheetMode): SheetMode {
  if (mode === 'open') return 'peek';
  if (mode === 'peek') return 'min';
  return 'min';
}

/** 위로 밀면 한 단계 편다(min → peek → open). open에서는 그대로. */
export function expandSheet(mode: SheetMode): SheetMode {
  if (mode === 'min') return 'peek';
  if (mode === 'peek') return 'open';
  return 'open';
}

/** 스와이프 한 번의 결과. 문턱값을 못 넘으면 지금 상태 그대로. */
export function nextSheetForSwipe(
  mode: SheetMode,
  dy: number,
  threshold: number = SHEET_SWIPE_THRESHOLD,
): SheetMode {
  const intent = swipeIntent(dy, threshold);
  if (intent === 'down') return collapseSheet(mode);
  if (intent === 'up') return expandSheet(mode);
  return mode;
}

/** 손잡이 탭: open → peek → min → peek → min … (지도만 보기와 미리보기를 오간다). */
export function nextSheetForTap(mode: SheetMode): SheetMode {
  if (mode === 'open') return 'peek';
  if (mode === 'peek') return 'min';
  return 'peek';
}

/** 목록을 펼친 상태인지(PlaceCard 목록 렌더). */
export function sheetShowsList(mode: SheetMode): boolean {
  return mode === 'open';
}

/** 요약 두 곳을 보여 주는 상태인지. */
export function sheetShowsPreview(mode: SheetMode): boolean {
  return mode === 'peek';
}

/** 지도만 크게 보는 상태인지. */
export function sheetIsMinimal(mode: SheetMode): boolean {
  return mode === 'min';
}

/** 접근성 라벨에 쓰는 다음 동작 설명. */
export function sheetToggleLabel(mode: SheetMode): string {
  if (mode === 'open') return '저장한 곳 목록 접기';
  if (mode === 'peek') return '지도만 크게 보기';
  return '저장한 곳 미리보기 펼치기';
}

/** 지도 컨트롤(내 위치·전체 보기)을 띄울 하단 여백(px). 시트가 낮을수록 지도를 더 쓴다. */
export function mapControlsBottom(mode: SheetMode, safeBottom: number): number {
  const base = Number.isFinite(safeBottom) ? Math.max(0, safeBottom) : 0;
  if (mode === 'open') return base + 260;
  if (mode === 'peek') return base + 190;
  return base + 92;
}
