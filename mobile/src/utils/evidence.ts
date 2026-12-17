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
  coords: '위치',
};

/**
 * 배지를 띄우지 않는 항목 (6차 A).
 *
 * `menus` 는 서버가 "메뉴를 못 읽었다"고 적어 둔 것뿐이고 저장을 막지도 않는다
 * (5차 측정: 확인 필요 19건 중 16건이 메뉴만). 그런데 화면에는 나머지 3건과 똑같이
 * "확인 필요"로 보여서, 정작 사용자가 확인해야 할 신호를 묻어 버렸다. 그래서 메뉴는
 * **표시에서만** 빼고, 서버가 준 `needs_review` 기록은 그대로 남겨 나중에 채울 수 있게 한다.
 * (데이터가 아니라 배지 정책만 바꾼다 — 서버 응답 스키마는 그대로다.)
 */
export const QUIET_REVIEW_FIELDS = new Set(['menus']);

/** 화면에 "확인 필요"로 보여 줄 항목만 남긴다(순서 유지·중복 제거). */
export function displayReviewFields(needsReview: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const field of needsReview ?? []) {
    if (!field || QUIET_REVIEW_FIELDS.has(field) || seen.has(field)) continue;
    seen.add(field);
    out.push(field);
  }
  return out;
}

/** 화면 배지에 쓸 항목이 하나라도 있는가. */
export function hasDisplayReview(needsReview: string[] | null | undefined): boolean {
  return displayReviewFields(needsReview).length > 0;
}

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
  const labels = displayReviewFields(needsReview).map((field) => REVIEW_FIELD_LABELS[field] ?? field).filter(Boolean);
  if (labels.length === 0) return null;
  return `확인 필요 ${labels.length}곳 · ${labels.join(', ')}`;
}
