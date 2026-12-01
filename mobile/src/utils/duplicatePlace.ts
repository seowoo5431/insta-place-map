import type { Place, PlacePatch } from '../api/types';
import { normalizeShareUrl } from './shareInput';

/**
 * 이미 저장한 장소와 같은 곳인지 비교한다.
 *
 * 세션 안의 `SaveGuard`는 같은 화면에서 두 번 누른 것만 막는다. 이 검사는
 * `GET /api/places`로 받은 기존 저장 목록과 비교해, 몇 달 전에 저장한 같은 가게를
 * "새 장소"로 또 쌓지 않게 한다.
 *
 * 판단 순서(서버가 준 근거가 강한 순서):
 * 1. `source_url`이 같다 — 같은 게시물을 다시 공유한 경우(가장 확실).
 * 2. 이름 + 주소가 같다 — 같은 가게를 다른 링크로 저장한 경우.
 * 3. 이름 + 좌표가 150m 안 — 주소 표기가 달라도 같은 자리.
 */
export type DuplicateReason = 'source_url' | 'name_address' | 'name_nearby';

export interface DuplicateCandidate {
  sourceUrl?: string | null;
  name: string;
  address?: string | null;
  lat: number | null;
  lng: number | null;
}

export interface DuplicateMatch {
  place: Place;
  reason: DuplicateReason;
  /** 좌표가 둘 다 있을 때만 계산한 거리(m). */
  distanceM: number | null;
}

/** "같은 자리"로 보는 반경. 골목 안 다른 지점은 별도 장소로 남긴다. */
export const DUPLICATE_RADIUS_M = 150;

/** 이름·주소 비교용: 공백·가운뎃점·괄호·문장부호를 지우고 소문자로. */
export function normalizeForCompare(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[()[\]{}·・.,'"`~!?/\\|:\-–—]/g, '')
    .trim();
}

/** 두 좌표 사이 거리(m). 하버사인. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

function sameUrl(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeShareUrl(a ?? '');
  const right = normalizeShareUrl(b ?? '');
  return left.length > 0 && right.length > 0 && left === right;
}

/** 기존 저장 목록에서 같은 장소를 찾는다. 가장 강한 근거를 가진 하나를 돌려준다. */
export function findDuplicatePlace(
  existing: Place[] | null | undefined,
  candidate: DuplicateCandidate,
): DuplicateMatch | null {
  if (!existing || existing.length === 0) return null;
  const name = normalizeForCompare(candidate.name);
  const address = normalizeForCompare(candidate.address);

  let byUrl: DuplicateMatch | null = null;
  let byAddress: DuplicateMatch | null = null;
  let byNearby: DuplicateMatch | null = null;

  for (const place of existing) {
    const distance =
      candidate.lat !== null && candidate.lng !== null && place.lat !== null && place.lng !== null
        ? distanceMeters({ lat: candidate.lat, lng: candidate.lng }, { lat: place.lat, lng: place.lng })
        : null;

    if (!byUrl && sameUrl(candidate.sourceUrl, place.source_url)) {
      byUrl = { place, reason: 'source_url', distanceM: distance };
      continue;
    }

    if (name.length === 0 || normalizeForCompare(place.name) !== name) continue;
    const sameAddress = address.length > 0 && normalizeForCompare(place.address) === address;
    if (!byAddress && sameAddress) {
      byAddress = { place, reason: 'name_address', distanceM: distance };
      continue;
    }
    if (!byNearby && distance !== null && distance <= DUPLICATE_RADIUS_M) {
      byNearby = { place, reason: 'name_nearby', distanceM: distance };
    }
  }

  return byUrl ?? byAddress ?? byNearby;
}

/** 기존 기록 카드에 보여 줄 한 문장. */
export function describeDuplicate(match: DuplicateMatch): string {
  switch (match.reason) {
    case 'source_url':
      return '같은 링크로 이미 저장한 장소예요.';
    case 'name_address':
      return '같은 이름·주소로 이미 저장한 장소예요.';
    case 'name_nearby':
      return match.distanceM === null
        ? '같은 이름의 장소를 이미 저장했어요.'
        : `같은 이름의 장소를 ${match.distanceM}m 안에 이미 저장했어요.`;
  }
}

/** 메모를 잃지 않고 덧붙인다. 이미 있는 문장이면 그대로 둔다. */
export function mergeNote(existing: string | null | undefined, added: string | null | undefined): string | null {
  const base = (existing ?? '').trim();
  const extra = (added ?? '').trim();
  if (!extra) return existing ?? null;
  if (!base) return extra;
  if (base.includes(extra)) return base;
  return `${base}\n${extra}`;
}

/**
 * "기존 기록에 링크·메모 추가"가 서버에 보낼 PATCH.
 * 기존 값이 있으면 덮어쓰지 않는다(사용자가 예전에 적은 메모·출처를 지우지 않는다).
 */
export function buildAttachPatch(
  existing: Place,
  input: { sourceUrl?: string | null; sourceText?: string | null; note?: string | null },
): PlacePatch {
  const patch: PlacePatch = {};
  if (!existing.source_url && input.sourceUrl) patch.source_url = input.sourceUrl;
  if (!existing.source_text && input.sourceText) patch.source_text = input.sourceText;
  const note = mergeNote(existing.note, input.note);
  if (note !== (existing.note ?? null) && note !== null) patch.note = note;
  return patch;
}

/** PATCH 할 것이 하나도 없으면 화면은 요청을 보내지 않고 안내만 한다. */
export function hasPatchContent(patch: PlacePatch): boolean {
  return Object.keys(patch).some((key) => patch[key as keyof PlacePatch] !== undefined);
}
