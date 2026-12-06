/**
 * 전체화면 사진 보기 계산(#42). 화면 코드와 분리해 숫자·문구를 테스트로 고정한다.
 *
 * - 더블 탭은 1배 → 2.5배 → 1배로 오간다. 확대 상한은 3배.
 * - 두 손가락 확대는 시작 거리 대비 비율로 배율을 정하고 1~3배로 자른다.
 * - 확대하지 않은 상태에서 아래로 110px 넘게 끌면 닫는다(다른 앱의 사진 보기와 같은 손맛).
 * - 캡션·날짜는 사진 종류(장소/방문)에 맞춰 한 줄로 만든다.
 */

export const VIEWER_MIN_ZOOM = 1;
export const VIEWER_MAX_ZOOM = 3;
export const VIEWER_DOUBLE_TAP_ZOOM = 2.5;
/** 이만큼(px) 아래로 끌면 닫는다. */
export const VIEWER_CLOSE_DRAG = 110;

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return VIEWER_MIN_ZOOM;
  return Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, value));
}

/** 더블 탭: 1배면 2.5배로, 확대 중이면 1배로. */
export function nextDoubleTapZoom(current: number): number {
  return current > VIEWER_MIN_ZOOM + 0.01 ? VIEWER_MIN_ZOOM : VIEWER_DOUBLE_TAP_ZOOM;
}

/** 두 손가락 거리 비율로 배율. 시작 거리가 0이면 시작 배율 그대로. */
export function pinchZoom(startZoom: number, startDistance: number, currentDistance: number): number {
  if (!(startDistance > 0) || !Number.isFinite(currentDistance)) return clampZoom(startZoom);
  return clampZoom(startZoom * (currentDistance / startDistance));
}

/** 확대 상태에서 아래로 끌면 닫지 않는다(사진을 내려 보는 동작). */
export function shouldCloseOnDrag(dy: number, zoom: number): boolean {
  if (!Number.isFinite(dy)) return false;
  return zoom <= VIEWER_MIN_ZOOM + 0.01 && dy >= VIEWER_CLOSE_DRAG;
}

/** `2 / 5`. 1장뿐이면 빈 문자열(숫자를 보여 줄 필요 없음). */
export function viewerCounter(index: number, total: number): string {
  if (!(total > 1)) return '';
  const safeIndex = Math.min(Math.max(0, Math.round(index)), total - 1);
  return `${safeIndex + 1} / ${total}`;
}

/** 사진 날짜(YYYY.MM.DD). 없거나 잘못된 값이면 null. */
export function photoViewerDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  return `${match[1]}.${match[2]}.${match[3]}`;
}

export interface ViewerPhotoMeta {
  caption?: string | null;
  kind?: 'place' | 'visit' | null;
  created_at?: string | null;
  dateLabel?: string | null;
}

/** 사진 아래 한 줄: 캡션과 날짜(방문 사진은 '방문 사진' 표시). 2줄까지. */
export function photoViewerCaption(meta: ViewerPhotoMeta): string {
  const parts: string[] = [];
  if (meta.kind === 'visit') parts.push('방문 사진');
  if (meta.caption?.trim()) parts.push(meta.caption.trim());
  const date = meta.dateLabel ?? photoViewerDate(meta.created_at);
  if (date) parts.push(date);
  return parts.join(' · ');
}
