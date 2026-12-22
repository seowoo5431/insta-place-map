/**
 * 담은 곳 목록 행(PlaceCard)의 왼쪽 스와이프 액션 순수 계산 (2026-12-21).
 *
 * 서우 님: 홈 화면 펼친 `담은 곳` 목록에서 행을 왼쪽으로 밀면 오른쪽에 `폴더`·`삭제` 두 버튼이
 * 나타나야 한다. 세로 스크롤(FlatList)과 제스처가 싸우지 않도록 가로 이동이 세로보다 확실히
 * 클 때만 스와이프로 잡고, 열림/닫힘과 위치 계산을 화면 밖 순수 함수로 둔다(테스트 가능).
 */

/**
 * 액션 버튼 하나의 너비(px). 두 개가 합쳐져 행이 왼쪽으로 밀리는 거리다.
 *
 * 2026-12-22 서우 님 "폴더삭제 존나허접"(0.2.0 1621 스크린샷): 버튼이 20px 짜리 세로 막대로
 * 찌그러져 보였다. 한 손가락으로 누르기 넉넉한 76px 로 키우고 두 블록이 152px 를 꽉 채운다.
 */
export const SWIPE_ACTION_WIDTH = 76;

/** 행이 왼쪽으로 드러내는 액션 버튼 수(`폴더`, `삭제`). */
export const SWIPE_ACTION_COUNT = 2;

/** 행이 열렸을 때 왼쪽으로 이동하는 거리(px). */
export const SWIPE_ACTIONS_WIDTH = SWIPE_ACTION_WIDTH * SWIPE_ACTION_COUNT;

/** 스와이프로 인정하는 최소 가로 이동 거리(px). 탭·미세 흔들림은 통과시킨다. */
export const SWIPE_START_THRESHOLD = 8;

/** 가로 이동이 세로 이동보다 이만큼(배) 커야 스와이프로 잡는다(세로 스크롤 우선). */
export const SWIPE_HORIZONTAL_RATIO = 1.2;

/**
 * 이 움직임을 행 스와이프로 잡을지.
 *
 * - 가로 이동이 `SWIPE_START_THRESHOLD` 보다 커야 하고
 * - 가로 이동이 세로 이동의 `SWIPE_HORIZONTAL_RATIO` 배보다 커야 한다(세로 스크롤과 충돌 방지).
 * - 닫힌 행은 왼쪽으로 미는 동작(dx < 0)만 잡는다. 열린 행은 좌우 어느 쪽이든 잡아 닫기·유지를 받는다.
 */
export function swipeRowShouldCapture(dx: number, dy: number, opened: boolean): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  if (Math.abs(dx) <= SWIPE_START_THRESHOLD) return false;
  if (Math.abs(dx) <= Math.abs(dy) * SWIPE_HORIZONTAL_RATIO) return false;
  return opened ? true : dx < 0;
}

/** 드래그 중 행의 가로 위치(px). 열린 상태의 기준 위치에서 dx만큼 움직이고 -WIDTH~0 안에 가둔다. */
export function swipeRowReveal(dx: number, opened: boolean): number {
  const base = opened ? -SWIPE_ACTIONS_WIDTH : 0;
  const delta = Number.isFinite(dx) ? dx : 0;
  return Math.max(-SWIPE_ACTIONS_WIDTH, Math.min(0, base + delta));
}

/**
 * 손을 뗐을 때 행을 열어 둘지(열기 true / 닫기 false).
 * 이동 위치가 절반을 넘었거나, 그 방향으로 빠르게 튕겼으면 그쪽으로 붙는다.
 */
export function swipeRowSettle(dx: number, velocityX: number, opened: boolean): boolean {
  const position = swipeRowReveal(dx, opened);
  const velocity = Number.isFinite(velocityX) ? velocityX : 0;
  if (Math.abs(velocity) > 0.5) {
    if (velocity < 0 && position < -SWIPE_START_THRESHOLD) return true;
    if (velocity > 0 && position > -SWIPE_ACTIONS_WIDTH + SWIPE_START_THRESHOLD) return false;
  }
  return position <= -SWIPE_ACTIONS_WIDTH / 2;
}
