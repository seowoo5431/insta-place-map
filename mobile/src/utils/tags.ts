/**
 * 자유 태그 입력 도우미(Central Save).
 *
 * 서버(`app/services/tags.py`)와 같은 규칙을 앱에서도 지킨다:
 * 태그당 1~12자, 장소당 최대 8개, 앞의 `#`은 지운다. 사전에 없는 말도 그대로 쓴다.
 */

import { MAX_TAG_LENGTH, MAX_TAGS } from './shareInput';

export { MAX_TAG_LENGTH, MAX_TAGS };

/** 태그 하나를 다듬는다. 쓸 수 없으면 null. */
export function normalizeTag(value: string | null | undefined): string | null {
  const tag = String(value ?? '')
    .replace(/^[#＃\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!tag || tag.length > MAX_TAG_LENGTH) return null;
  return tag;
}

/** 여러 태그를 중복 없이 최대 8개로. */
export function normalizeTags(values: (string | null | undefined)[] | null | undefined): string[] {
  const kept: string[] = [];
  for (const value of values ?? []) {
    const tag = normalizeTag(value);
    if (!tag || kept.includes(tag)) continue;
    kept.push(tag);
    if (kept.length >= MAX_TAGS) break;
  }
  return kept;
}

/** 입력창 한 줄을 태그 여러 개로 나눈다(쉼표·#). `웨이팅주의, 브런치 #데이트` → 3개.
 *
 * 띄어쓰기는 태그 안에 둘 수 있다("웨이팅 주의"는 한 태그). 두 개로 넣으려면 쉼표로 나눈다.
 */
export function splitTagInput(value: string | null | undefined): string[] {
  return normalizeTags(
    String(value ?? '')
      .split(/[,，\n]+/)
      .flatMap((part) => part.split(/#|＃/))
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** 태그를 추가한 새 목록. 이미 있으면 그대로, 꽉 찼으면 그대로(호출부가 알린다). */
export function addTags(current: string[], raw: string): string[] {
  const merged = normalizeTags([...(current ?? []), ...splitTagInput(raw)]);
  return merged;
}

/** 태그 하나를 뺀 새 목록. */
export function removeTag(current: string[], tag: string): string[] {
  return (current ?? []).filter((item) => item !== tag);
}

/** 원탭 추천 태그: 사전에서 이미 고른 것을 뺀 나머지. */
export function suggestTags(vocabulary: string[], selected: string[], limit = 10): string[] {
  const chosen = new Set(normalizeTags(selected));
  const out: string[] = [];
  for (const value of vocabulary) {
    const tag = normalizeTag(value);
    if (!tag || chosen.has(tag) || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= limit) break;
  }
  return out;
}

/** 화면에 보여 줄 태그 입력 안내 문구(남은 칸 수). */
export function tagHint(selected: string[]): string {
  const left = Math.max(0, MAX_TAGS - (selected ?? []).length);
  return left === 0 ? `태그는 ${MAX_TAGS}개까지예요` : `${left}개 더 넣을 수 있어요`;
}

/** 저장 직후 한 번에 누르는 추천 태그(#28). 왜 저장했는지가 남아 검색·추천 품질이 올라간다. */
export const QUICK_TAGS = ['데이트', '혼밥', '사진맛집', '분위기', '가성비', '조용한'] as const;

/** 원탭 태그 토글: 이미 있으면 빼고, 없으면 더한다(최대 개수 유지). */
export function toggleQuickTag(current: string[], tag: string): { tags: string[]; added: boolean; full: boolean } {
  const normalized = normalizeTag(tag);
  if (!normalized) return { tags: current ?? [], added: false, full: false };
  if ((current ?? []).includes(normalized)) {
    return { tags: (current ?? []).filter((item) => item !== normalized), added: false, full: false };
  }
  if ((current ?? []).length >= MAX_TAGS) return { tags: current ?? [], added: false, full: true };
  return { tags: normalizeTags([...(current ?? []), normalized]), added: true, full: false };
}
