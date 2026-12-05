/**
 * 지도 미리보기 카드의 좌우 스와이프(핀터레스트 감성 3번).
 *
 * 지도에 지금 떠 있는 저장 장소 목록(`places`)을 순서대로 넘긴다.
 * 양 끝에서는 넘기지 않는다(순환하지 않는다) — 지도 카메라가 같은 곳을 빙빙 돌지 않게.
 */

export type PreviewDirection = 'next' | 'prev';

export interface PreviewPage {
  /** 0부터 시작하는 위치. */
  index: number;
  total: number;
}

/** 지금 장소의 목록 안 위치. 목록에 없으면 null. */
export function previewPage(ids: string[], currentId: string | null | undefined): PreviewPage | null {
  if (!currentId) return null;
  const index = ids.indexOf(currentId);
  return index < 0 ? null : { index, total: ids.length };
}

/** 스와이프 방향으로 넘길 장소 id. 끝이거나 목록에 없으면 null. */
export function swipePreviewId(
  ids: string[],
  currentId: string | null | undefined,
  direction: PreviewDirection,
): string | null {
  const page = previewPage(ids, currentId);
  if (!page) return null;
  const next = direction === 'next' ? page.index + 1 : page.index - 1;
  return next >= 0 && next < ids.length ? (ids[next] ?? null) : null;
}

/** 화면에 보여 줄 쪽 표시(`3 / 12`). 목록에 없으면 null. */
export function previewPageLabel(page: PreviewPage | null): string | null {
  return page && page.total > 1 ? `${page.index + 1} / ${page.total}` : null;
}
