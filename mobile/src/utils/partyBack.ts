/**
 * 파티 화면의 안드로이드 뒤로가기 우선순위.
 *
 * 화면 안에서 열린 것(사진 뷰어 → 달력 → 새 파티 시트 → 코드 입력 시트 → 이름 편집 →
 * 후보 패널 → 동선 카드 → 다른 탭)을 먼저 닫고, 상세에서는 목록으로, 목록에서만 파티 화면을 닫는다.
 * 예전엔 상세에서도 파티 화면을 통째로 닫아 한 단계를 건너뛰었다.
 */
export type PartyBackTarget =
  | 'photo'
  | 'calendar'
  | 'create'
  | 'code'
  | 'name'
  | 'picker'
  | 'plan'
  | 'tab'
  | 'list'
  | 'close';

export interface PartyBackState {
  calendarOpen: boolean;
  /** 사진 크게 보기 오버레이가 열려 있는지. */
  photoViewerOpen?: boolean;
  nameEditing: boolean;
  pickerOpen: boolean;
  hasPlan: boolean;
  detail: boolean;
  /** `+ 새 파티` 바텀 시트가 올라와 있는지(2×3 테마 카드). */
  createOpen?: boolean;
  /** `코드 입력` 시트가 올라와 있는지. */
  codeOpen?: boolean;
  /** 상세 화면의 지금 탭. 'candidates' 가 아니면 뒤로가기는 먼저 후보 탭으로 돌린다. */
  tab?: 'candidates' | 'memories' | 'route';
}

export function partyBackTarget(state: PartyBackState): PartyBackTarget {
  if (state.photoViewerOpen) return 'photo';
  if (state.calendarOpen) return 'calendar';
  if (state.createOpen) return 'create';
  if (state.codeOpen) return 'code';
  if (state.nameEditing) return 'name';
  if (state.pickerOpen) return 'picker';
  if (state.hasPlan) return 'plan';
  if (state.tab && state.tab !== 'candidates') return 'tab';
  if (state.detail) return 'list';
  return 'close';
}
