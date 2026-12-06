import type { PlacePatch } from '../api/types';
import type { DuplicateMatch } from './duplicatePlace';
import { hasPatchContent } from './duplicatePlace';

/**
 * 저장 버튼을 눌렀을 때의 판단.
 *
 * 화면은 이 결과대로만 움직인다 — 근거가 없는 좌표로 저장하지 않고(위치 미확인 차단),
 * 이미 저장한 장소면 새로 쌓지 않고 기존 기록 카드를 먼저 보여 준다.
 * 판단 자체는 네트워크 없이 돌 수 있게 순수 함수로 둔다.
 */

export type SaveBlocker = 'name' | 'location';

export interface CoordinateReading {
  lat: number | null;
  lng: number | null;
  state: 'ok' | 'none' | 'partial' | 'invalid';
  message: string | null;
}

function parseOne(raw: string, min: number, max: number): number | null | 'invalid' {
  const value = raw.trim();
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return 'invalid';
  return parsed;
}

/** 위도·경도 입력값을 읽는다. 화면 안내와 저장 판단이 같은 함수를 쓴다. */
export function readCoordinate(latText: string, lngText: string): CoordinateReading {
  const lat = parseOne(latText, -90, 90);
  const lng = parseOne(lngText, -180, 180);
  if (lat === 'invalid' || lng === 'invalid') {
    return { lat: null, lng: null, state: 'invalid', message: '위도(-90~90)와 경도(-180~180)를 확인해 주세요.' };
  }
  if (lat === null && lng === null) {
    return { lat: null, lng: null, state: 'none', message: null };
  }
  if (lat === null || lng === null) {
    return { lat: null, lng: null, state: 'partial', message: '위도와 경도는 함께 입력해 주세요.' };
  }
  return { lat, lng, state: 'ok', message: null };
}

export type SaveDecision =
  | { kind: 'blocked'; blockers: SaveBlocker[]; message: string; solutions: string[] }
  | { kind: 'duplicate'; match: DuplicateMatch; message: string }
  | { kind: 'ready'; locationless: boolean };

export function decideSave(input: {
  name: string;
  latText: string;
  lngText: string;
  duplicate: DuplicateMatch | null;
  /** 기존 기록 카드에서 "새 장소로 별도 저장"을 고른 경우. */
  allowDuplicate: boolean;
  /**
   * 위치를 확인하지 못해도 저장을 허용할지(#8).
   * "위치 없이 일단 저장"을 고른 경우에만 켠다 — 위험한 좌표로 저장하지 않는 원칙은 그대로다.
   */
  allowNoLocation?: boolean;
}): SaveDecision {
  const blockers: SaveBlocker[] = [];
  const solutions: string[] = [];

  if (!input.name.trim()) {
    blockers.push('name');
    solutions.push('가게명을 입력해 주세요.');
  }

  const coords = readCoordinate(input.latText, input.lngText);
  // 잘못 입력한 좌표(범위 밖·한쪽만)는 "위치 없이"로도 통과시키지 않는다.
  const invalidCoords = coords.state === 'invalid' || coords.state === 'partial';
  const missingCoords = coords.state === 'none' && input.allowNoLocation === true;
  if (coords.state !== 'ok' && !missingCoords) {
    blockers.push('location');
    solutions.push(
      invalidCoords
        ? (coords.message ?? '위도·경도를 확인해 주세요.')
        : '후보 위치 다시 찾기로 위치를 고르거나, 세부 정보에서 좌표를 직접 입력해 주세요.',
    );
  }

  if (blockers.length > 0) {
    return {
      kind: 'blocked',
      blockers,
      message:
        blockers.includes('location') && blockers.includes('name')
          ? '가게명과 위치를 확인해야 저장할 수 있어요.'
          : blockers.includes('location')
            ? '위치를 확인해야 저장할 수 있어요.'
            : '가게명을 입력해 주세요.',
      solutions,
    };
  }

  if (input.duplicate && !input.allowDuplicate) {
    return { kind: 'duplicate', match: input.duplicate, message: '이미 저장한 장소예요.' };
  }

  return { kind: 'ready', locationless: missingCoords };
}

/** 저장 직후 "되돌리기" 안내. 실수로 저장한 사람이 한 번에 취소할 수 있게. */
export function undoNotice(placeName: string): string {
  const name = placeName.trim() || '방금 저장한 장소';
  return `‘${name}’ 저장을 되돌렸어요.`;
}

export function attachNotice(patch: PlacePatch): string {
  return hasPatchContent(patch)
    ? '기존 기록에 링크와 메모를 추가했어요.'
    : '기존 기록에 더할 링크나 메모가 없어요.';
}
