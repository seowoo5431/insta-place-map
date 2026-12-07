/**
 * 2주 넘게 안 가 본 곳 — 앱 안 한 줄 카드의 순수 로직.
 *
 * 기기 로컬 알림·지오펜스는 2026-12-07 쏙핀식 단순화에서 걷어 냈다. 지금은 저장 탭 위
 * 카드에 "이번 주말에 가 볼까요?"를 띄울 대상만 고른다(서버·기기 밖으로 나가는 것 없음).
 */

import type { Place } from '../api/types';

export const UNVISITED_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

function daysSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const started = Date.parse(iso);
  if (!Number.isFinite(started)) return null;
  return Math.floor((now.getTime() - started) / DAY_MS);
}

/** 아직 안 가 본, 2주 넘은 내 장소(오래된 순). 시드·좌표 없는 곳은 뺀다. */
export function staleUnvisitedPlaces(places: Place[], now: Date = new Date()): Place[] {
  return places
    .filter((place) => {
      if (place.is_sample) return false;
      if (place.visited || place.status === 'visited') return false;
      if (!place.has_coords) return false;
      const age = daysSince(place.created_at, now);
      return age !== null && age >= UNVISITED_DAYS;
    })
    .sort((left, right) => (Date.parse(left.created_at) || 0) - (Date.parse(right.created_at) || 0));
}
