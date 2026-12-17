/**
 * 9차 D — 위도·경도는 **한 쌍**으로 읽히는 칸이다.
 *
 * 구름이 9차 캡처 검토: 위도 칸에는 `확인됨`·`확인 필요` 배지가 붙는데 경도 칸에는 붙지 않았고
 * (캡처 06·09), `확인 필요`일 때 위도에만 물음표 아이콘이 있었다. 두 칸은 같은 장소의 한 점을
 * 이루므로 상태가 다를 수 없는데 화면이 서로 다른 상태를 말한 셈이다.
 *
 * 규칙(테스트로 고정):
 * - 둘 다 값이 있고 범위 안이면, 서버가 위치를 확인하지 못했을 때만 둘 다 `확인 필요`,
 *   아니면 둘 다 `확인됨`.
 * - 아직 아무것도 안 넣었으면 둘 다 `입력 없음`.
 * - 한쪽만 넣었거나 범위를 벗어났으면 둘 다 `확인 필요`(이유는 입력칸 아래 한 줄이 말한다).
 *   한쪽만 `확인됨`으로 두면 "이미 맞는 값"처럼 보여 사용자가 반대쪽을 비워 둔 채 저장을 누른다.
 *
 * 접힘(위치 직접 입력)도 같은 판단을 쓴다 — 위치 확인이 필요한 상태에서만 자동으로 펼친다.
 */
import { readCoordinate } from './saveFlow';
import type { EvidenceState } from './evidence';

export interface CoordinateBadgePair {
  lat: EvidenceState;
  lng: EvidenceState;
  /** 두 칸이 같은 배지를 쓰는지(항상 true — 한 쌍 규칙). */
  paired: boolean;
}

/** 위도·경도 두 칸에 같은 배지를 준다. */
export function coordinateBadgePair(
  latText: string,
  lngText: string,
  needsReview: boolean,
): CoordinateBadgePair {
  const reading = readCoordinate(latText, lngText);
  let state: EvidenceState;
  if (reading.state === 'ok') state = needsReview ? 'review' : 'verified';
  else if (reading.state === 'none') state = 'unknown';
  else state = 'review';
  return { lat: state, lng: state, paired: true };
}

/** 위치를 사람이 확인해야 하는 상태인가(자동 펼침·저장 차단과 같은 기준). */
export function coordinateNeedsAttention(
  latText: string,
  lngText: string,
  needsReview: boolean,
): boolean {
  if (needsReview) return true;
  const reading = readCoordinate(latText, lngText);
  return reading.state === 'invalid' || reading.state === 'partial';
}

/**
 * 세부 정보 안 `위치 직접 입력` 칸을 펼칠지.
 *
 * - 기본은 접힘(기술적인 숫자칸이 늘 펼쳐져 있으면 일반 사용자에게 어렵게 보인다 — 9차 D).
 * - 위치 확인이 필요한 상태(서버 미확인·한쪽만 입력·범위 밖)면 자동으로 펼친다.
 *   접힌 채로 두면 사용자가 무엇을 고쳐야 하는지 볼 수 없어 막다른 길이 된다.
 * - 사용자가 직접 펼치거나 접은 선택은 그 상태가 풀린 뒤에도 유지된다.
 */
export function coordinateEntryOpen(input: {
  needsAttention: boolean;
  userToggled: boolean | null;
}): boolean {
  if (input.userToggled !== null) return input.userToggled;
  return input.needsAttention;
}

/** 접힌 상태에서 보여 줄 한 줄(무엇이 들어 있는지·어떻게 여는지). */
export function coordinateSummary(latText: string, lngText: string, accuracy: string | null): string {
  const reading = readCoordinate(latText, lngText);
  if (reading.state === 'ok') {
    return accuracy === 'manual'
      ? '직접 넣은 위치가 저장돼요.'
      : '찾은 위치가 저장돼요. 숫자로 직접 고칠 수도 있어요.';
  }
  if (reading.state === 'invalid' || reading.state === 'partial') return '위치 숫자를 확인해 주세요.';
  return '위치가 없으면 저장할 수 없어요. 검색하거나 위치를 직접 입력해 주세요.';
}

/** 상세 영역 경고 목록 위 성격 표시(9차 D). */
export const WARNINGS_ORIGIN_NOTE = 'AI가 처음 읽은 내용을 기준으로 남긴 기록이에요. 고친 값은 그대로 저장돼요.';
