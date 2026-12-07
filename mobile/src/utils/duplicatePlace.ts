import type { Place, PlacePatch } from '../api/types';

/**
 * 이미 저장한 장소와 같은 곳인지 비교한다.
 *
 * 세션 안의 `SaveGuard`는 같은 화면에서 두 번 누른 것만 막는다. 이 검사는
 * `GET /api/places`로 받은 기존 저장 목록과 비교해, 몇 달 전에 저장한 같은 가게를
 * "새 장소"로 또 쌓지 않게 한다.
 *
 * 판단 순서:
 * 0. 장소 id(`kakao:`/`naver:`, `placeKeyFromUrl`)가 같다 — 같은 지도 장소.
 * 1. 이름 + 주소가 같다 — 같은 가게를 다른 링크로 저장한 경우.
 * 2. 이름 + 좌표가 150m 안 — 주소 표기가 달라도 같은 자리.
 *
 * 링크(`source_url`)가 같다는 것은 판단 근거로 쓰지 않는다. 한 영상·게시물에 서로 다른
 * 가게가 여럿 나올 수 있어서, 링크만 보고 두 번째 가게를 "이미 저장한 곳"으로 접으면
 * 그 가게는 저장되지 않는다. 서버(`app/db.py`의 `find_duplicate_place`)도 같은 규칙이다.
 */
export type DuplicateReason = 'place_id' | 'name_address' | 'name_nearby';

export interface DuplicateCandidate {
  name: string;
  address?: string | null;
  lat: number | null;
  lng: number | null;
  /** 장소 id 근거(`kakao:123`/`naver:123`). 지도 장소 링크에서 읽은 값. */
  placeKey?: string | null;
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

/**
 * 카카오·네이버 **지도 장소 링크**에서 장소 id 근거(`kakao:123`/`naver:123`)를 읽는다.
 * 영상·게시물 링크는 장소 id가 아니므로 `null` 이다(서버 `app/db.py`와 같은 표기).
 */
export function placeKeyFromUrl(url: string | null | undefined): string | null {
  const text = (url ?? '').trim();
  if (!text) return null;
  const kakao = /(?:place\.)?map\.kakao\.com\/(\d+)/i.exec(text);
  if (kakao?.[1]) return `kakao:${kakao[1]}`;
  const naver =
    /map\.naver\.com\/(?:p\/)?(?:entry\/)?place\/(\d+)/i.exec(text) ??
    /(?:m\.)?place\.naver\.com\/(?:[a-z]+\/)?(\d+)/i.exec(text);
  if (naver?.[1]) return `naver:${naver[1]}`;
  return null;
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

/** 기존 저장 목록에서 같은 장소를 찾는다. 가장 강한 근거를 가진 하나를 돌려준다. */
export function findDuplicatePlace(
  existing: Place[] | null | undefined,
  candidate: DuplicateCandidate,
): DuplicateMatch | null {
  if (!existing || existing.length === 0) return null;
  const name = normalizeForCompare(candidate.name);
  const address = normalizeForCompare(candidate.address);

  let byPlaceId: DuplicateMatch | null = null;
  let byAddress: DuplicateMatch | null = null;
  let byNearby: DuplicateMatch | null = null;

  for (const place of existing) {
    const distance =
      candidate.lat !== null && candidate.lng !== null && place.lat !== null && place.lng !== null
        ? distanceMeters({ lat: candidate.lat, lng: candidate.lng }, { lat: place.lat, lng: place.lng })
        : null;

    if (!byPlaceId && candidate.placeKey && (place.canonical_place_key ?? '').trim() === candidate.placeKey.trim()) {
      byPlaceId = { place, reason: 'place_id', distanceM: distance };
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

  return byPlaceId ?? byAddress ?? byNearby;
}

/** 기존 기록 카드에 보여 줄 한 문장. */
export function describeDuplicate(match: DuplicateMatch): string {
  switch (match.reason) {
    case 'place_id':
      return '같은 장소(지도 링크)로 이미 저장한 곳이에요.';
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
