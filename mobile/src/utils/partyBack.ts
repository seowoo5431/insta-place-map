/**
 * 파티 화면의 안드로이드 뒤로가기 우선순위.
 *
 * 화면 안에서 열린 것(달력 → 이름 편집 → 후보 패널 → 동선 카드)을 먼저 닫고,
 * 상세에서는 목록으로, 목록에서만 파티 화면을 닫는다. 예전엔 상세에서도
 * 파티 화면을 통째로 닫아 한 단계를 건너뛰었다.
 */
export type PartyBackTarget = 'calendar' | 'name' | 'picker' | 'plan' | 'list' | 'close';

export interface PartyBackState {
  calendarOpen: boolean;
  nameEditing: boolean;
  pickerOpen: boolean;
  hasPlan: boolean;
  detail: boolean;
}

export function partyBackTarget(state: PartyBackState): PartyBackTarget {
  if (state.calendarOpen) return 'calendar';
  if (state.nameEditing) return 'name';
  if (state.pickerOpen) return 'picker';
  if (state.hasPlan) return 'plan';
  if (state.detail) return 'list';
  return 'close';
}
