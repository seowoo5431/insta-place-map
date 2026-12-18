/**
 * 한 게시물의 여러 장소 후보 정리(12차 D).
 *
 * - 글에 없는 **같은 주소의 다른 가게**는 본 목록과 섞지 않고 따로 묶는다(기본 체크 해제).
 *   예: #14의 후보에 붙은 모녀떡집 — 주소는 같지만 글이 소개한 곳이 아니다.
 * - 사용자가 보는 체크리스트가 서버가 찾은 전체 개수와 맞도록 `total`·`remaining`을 함께 쓴다.
 */

const norm = (value: string | null | undefined): string =>
  (value ?? '').replace(/\s+/g, '').toLowerCase();

export interface MultiCandidateDraftLike {
  name?: string | null;
  address?: string | null;
  region?: string | null;
}

export interface MultiCandidateLike {
  draft: MultiCandidateDraftLike;
}

/** 글(캡션)이 그 이름을 직접 언급했는가 — 띄어쓰기·대소문자를 무시하고 본다. */
export function captionMentions(name: string | null | undefined, caption: string | null | undefined): boolean {
  const target = norm(name);
  if (!target) return false;
  const body = norm(caption);
  if (!body) return false;
  if (body.includes(target)) return true;
  // `모녀떡집`처럼 짧은 이름은 조사·꼬리 없이도 그대로 들어 있으면 언급으로 본다.
  return false;
}

/**
 * 후보를 [본 목록, 같은 주소의 다른 가게]로 나눈다.
 *
 * 같은 주소의 다른 가게 = 주소가 이 글의 대표 주소와 같으면서, 글이 그 이름을 언급하지 않는다.
 * 대표 주소가 없으면 나누지 않는다(근거 없이 후보를 숨기지 않는다).
 */
export function splitSameAddressCandidates<T extends MultiCandidateLike>(
  items: T[],
  mainAddress: string | null | undefined,
  caption: string | null | undefined,
): { main: T[]; sameAddress: T[] } {
  const key = norm(mainAddress);
  if (!key) return { main: [...items], sameAddress: [] };
  const main: T[] = [];
  const sameAddress: T[] = [];
  for (const item of items) {
    const sameAddressKey = norm(item.draft.address) === key;
    const mentioned = captionMentions(item.draft.name, caption);
    if (sameAddressKey && !mentioned) sameAddress.push(item);
    else main.push(item);
  }
  return { main, sameAddress };
}

/** 첫 체크 상태 — 본 목록은 체크, 같은 주소의 다른 가게는 해제. */
export function initialMultiSelection(counts: { main: number; sameAddress: number }): Record<number, boolean> {
  const selected: Record<number, boolean> = {};
  for (let index = 0; index < counts.main; index += 1) selected[index] = true;
  for (let index = counts.main; index < counts.main + counts.sameAddress; index += 1) selected[index] = false;
  return selected;
}

/** 목록 머리 문구: 서버가 찾은 전체 개수와 보여 주는 개수를 함께 알린다. */
export function multiCountLabel(input: {
  total?: number | null;
  shown: number;
  remaining?: number | null;
}): { summary: string; more: string | null } {
  const total = typeof input.total === 'number' && input.total > 0 ? input.total : null;
  const remaining = typeof input.remaining === 'number' && input.remaining > 0 ? input.remaining : 0;
  if (total && total > input.shown) {
    return {
      summary: `${total}곳 중 ${input.shown}곳`,
      more: remaining > 0 ? `아직 ${remaining}곳 더 있어요` : `아직 ${total - input.shown}곳 더 있어요`,
    };
  }
  if (remaining > 0) return { summary: `${input.shown}곳`, more: `아직 ${remaining}곳 더 있어요` };
  return { summary: `${input.shown}곳`, more: null };
}
