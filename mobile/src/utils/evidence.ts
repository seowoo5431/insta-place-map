/**
 * "확인됨 / 확인 필요" 표시 규칙.
 *
 * 서버(`needs_review`)가 확신하지 못한 항목만 `확인 필요`로 표시하고, 값이 있는 나머지는
 * `확인됨`으로 둔다. 값이 아예 없으면 `입력 없음`이라 근거를 지어내지 않았다는 걸 보여 준다.
 * 화면은 색과 함께 이 글자를 항상 붙인다(색만으로 구분하지 않는다).
 */
export type EvidenceState = 'verified' | 'review' | 'unknown';

export const REVIEW_FIELD_LABELS: Record<string, string> = {
  name: '상호명',
  region: '동네',
  address: '주소',
  menus: '대표 메뉴',
  coords: '좌표',
};

export function fieldEvidence(hasValue: boolean, needsReview: boolean): EvidenceState {
  if (!hasValue) return 'unknown';
  return needsReview ? 'review' : 'verified';
}

export function evidenceLabel(state: EvidenceState): string {
  switch (state) {
    case 'verified':
      return '확인됨';
    case 'review':
      return '확인 필요';
    case 'unknown':
      return '입력 없음';
  }
}

/** 상단 요약: "확인 필요 2곳 · 주소, 좌표". 없으면 null. */
export function reviewSummary(needsReview: string[] | null | undefined): string | null {
  const labels = (needsReview ?? []).map((field) => REVIEW_FIELD_LABELS[field] ?? field).filter(Boolean);
  if (labels.length === 0) return null;
  return `확인 필요 ${labels.length}곳 · ${labels.join(', ')}`;
}
