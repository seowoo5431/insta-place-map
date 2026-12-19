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
  // 2026-12-14: 시트 머리말 둘째 줄(부제 + 파티·동선 알약)이 생겨 접힌 시트가 32px 높아졌다.
  return base + 124;
}

/**
 * '이 지역 다시 찾기' 알약이 시트 윗변에서 띄우는 여백(px).
 *
 * 알약은 지도 가로 **정중앙**에 떠 있고, 지도 도구 버튼(내 위치·전체 보기)은 **오른쪽 끝**에
 * 세로로 쌓인다. 둘은 가로로 겹치지 않으므로 알약을 도구 버튼 높이(42px)만큼 더 띄울 이유가 없다
 * (2026-12-15 서우 님: "아니 다시 찾기가 붕 떠 있잖아" — 실기기 `0.2.0 (1218)` 에서 시트 윗변과
 * 알약 아래가 58px 떨어져 있었다: `previewHeight + 8`(도구 여백) `+ 42`(버튼) `+ 8`).
 */
export const AREA_PILL_GAP = 12;

export interface AreaPillInput {
  /** 지금 하단 시트 상태. */
  mode: SheetMode;
  /** 개별 가게 미리보기 카드(작은 카드·이름표 카드)가 떠 있는지. */
  hasPreview: boolean;
  /** 미리보기 카드가 실제로 차지하는 높이(px, `onHeightSettled` 실측). 모르면 0. */
  previewHeight?: number;
  /** 지금 시트가 실제로 차지하는 높이(px, `onLayout` 실측). 모르면 0. */
  sheetHeight?: number;
  /** 펼친(open) 시트 윗변까지의 거리(px, 컨테이너 기준). */
  openSheetTop?: number;
}

/**
 * 지도 도구 버튼(전체 핀 보기·지점 골라 저장·내 위치)을 지도 위에 띄울지 (2026-12-15).
 *
 * **`sheet` 상태만으로 숨기면 안 된다.** 목록 시트(`open`)는 미리보기 카드가 뜨면 아예 그려지지
 * 않으므로(`HomeScreen` 은 `hasPreview ? 카드 : 목록 시트`), 카드가 목록·검색에서 열린 경우
 * `sheet` 는 `open` 인 채로 남는다. 그때까지 `sheet !== 'open'` 으로 숨기던 탓에, 목록에서 가게를
 * 눌러 카드가 뜬 흔한 상태에서 오른쪽 도구 버튼 3개가 **화면에 아예 없었다**
 * (실기기 `0.2.0 (1218)` 스크린숏 — 알약 위치로 보아 카드 높이는 정상, 조건문만 거짓).
 *
 * 그래서 지금 지도를 실제로 덮고 있는 것만 본다:
 * - 카드를 펼쳤으면(expanded) 시트가 화면 대부분을 덮으므로 숨긴다.
 * - 카드가 떠 있으면(작은 카드) 그 위는 지도이므로 보여 준다 — `sheet` 와 무관.
 * - 카드가 없을 때만 목록이 펼쳐진(`open`) 상태를 본다(그때는 목록 시트가 지도를 덮는다).
 */
export function mapControlsVisible({
  hasPreview, previewExpanded, sheet,
}: {
  hasPreview: boolean;
  previewExpanded: boolean;
  sheet: SheetMode;
}): boolean {
  if (previewExpanded) return false;
  if (hasPreview) return true;
  return sheet !== 'open';
}

/**
 * '이 지역 다시 찾기' 알약의 **바닥 여백**(px). 늘 지금 올라와 있는 시트(또는 미리보기 카드)의
 * 윗변에 `AREA_PILL_GAP` 만큼만 띄워 붙인다 — 상태(min·peek·open·미리보기)마다 따로 계산하지 않는다.
 *
 * 실측값이 아직 없거나(0·NaN) 음수여도 `mapControlsBottom`·`openSheetTop` 기준으로 되돌아가
 * 알약이 화면 밖으로 나가거나 시트를 덮지 않는다.
 */
export function areaPillBottom({
  mode, hasPreview, previewHeight, sheetHeight, openSheetTop,
}: AreaPillInput): number {
  const width = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
  const card = width(previewHeight);
  const measured = width(sheetHeight);
  const fallback = mode === 'open' ? width(openSheetTop) : mapControlsBottom(mode, 0);
  const sheetTop = hasPreview ? card : measured > 0 ? measured : fallback;
  return Math.max(0, Math.round(sheetTop)) + AREA_PILL_GAP;
}

/**
 * 검색 중 시트 높이(px). 키보드가 결과를 가리지 않게 시트를 키보드만큼 올린다(#4).
 *
 * - 높이 기준은 **화면(screenHeight)이 아니라 시트가 실제로 들어가는 컨테이너(containerHeight)** 다.
 *   시트는 화면 끝이 아니라 탭바·광고배너 위에 붙으므로, 화면 기준으로 재면 시트가 제자리보다
 *   커져 검색창·필터 칩을 덮는다(2026-12-09 A-1).
 * - 키보드는 시트 컨테이너 **아래**를 먼저 덮는다(탭바·배너 높이만큼). 시트가 실제로 잃는 부분은
 *   `keyboardHeight - (screenHeight - containerHeight)` (overlap) 뿐이므로 그만큼만 키운다.
 * - 시트 윗변은 검색바·필터 칩(`topBarHeight`) 아래에서 멈춘다. 넘으면 윗변이 잘리거나 검색창을 덮는다.
 * - 키보드가 없으면 검색 시 기본 높이(짧은 화면 65% / 보통 74%)를 쓴다.
 */
export function searchSheetHeight({
  screenHeight,
  containerHeight,
  topBarHeight = 0,
  topInset = 0,
  keyboardHeight = 0,
  short = false,
}: {
  screenHeight: number;
  /** 시트가 들어가는 컨테이너 높이(지도 화면 실측). 없으면 화면 높이로 본 옛 계산. */
  containerHeight?: number;
  /** 검색바·필터 칩이 차지하는 위쪽 높이(실측). 0이면 topInset 기준 옛 계산. */
  topBarHeight?: number;
  topInset?: number;
  keyboardHeight?: number;
  short?: boolean;
}): number {
  const screen = Number.isFinite(screenHeight) ? Math.max(0, screenHeight) : 0;
  const container = Number.isFinite(containerHeight) ? Math.max(0, containerHeight as number) : screen;
  const bars = Number.isFinite(topBarHeight) ? Math.max(0, topBarHeight) : 0;
  const top = Number.isFinite(topInset) ? Math.max(0, topInset) : 0;
  const keyboard = Number.isFinite(keyboardHeight) ? Math.max(0, keyboardHeight) : 0;
  const base = Math.round(container * (short ? 0.65 : 0.74));
  const overlap = Math.max(0, keyboard - Math.max(0, screen - container));
  // 검색바·필터 칩 아래에서 시작하고, 아래로 8px은 띄운다.
  const ceiling = Math.max(0, container - (bars > 0 ? bars + 8 : top + 12));
  return Math.min(ceiling, base + overlap);
}

/**
 * 키보드에 실제로 가려지는 시트 높이(px). 시트 아래 `paddingBottom` 으로 쓴다.
 *
 * 시트는 화면 아래에 붙지 않고 탭바·광고배너 위에 붙으므로, 키보드가 덮는 만큼을 전부 비우면
 * 그 사이(탭바·배너 높이)만큼 내용이 이중으로 비어 버린다.
 */
export function searchSheetKeyboardOverlap({
  screenHeight,
  containerHeight,
  keyboardHeight = 0,
}: {
  screenHeight: number;
  containerHeight: number;
  keyboardHeight?: number;
}): number {
  const screen = Number.isFinite(screenHeight) ? Math.max(0, screenHeight) : 0;
  const container = Number.isFinite(containerHeight) ? Math.max(0, containerHeight) : screen;
  const keyboard = Number.isFinite(keyboardHeight) ? Math.max(0, keyboardHeight) : 0;
  return Math.max(0, keyboard - Math.max(0, screen - container));
}


/** 장소 카드나 검색창이 열린 동안에는 지도 영역 선택 버튼을 가린다. */
export function showAreaSearchPill({
  hasPreview, showMapSearch, active, folderId, bboxFilter, count,
}: {
  hasPreview: boolean; showMapSearch: boolean; active: boolean;
  folderId?: string | null; bboxFilter?: string | null; count?: number;
}): boolean {
  return active && !hasPreview && !showMapSearch && !folderId && (Boolean(bboxFilter) || (count ?? 0) > 0);
}
