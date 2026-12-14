/**
 * 파티 방 목록의 **가게 사진 자리** 계산(2026-12-14).
 *
 * 파티 후보는 두 모양으로 온다.
 * - 내가 담은 곳: `place_id` 가 있고 내 저장 장소 목록에서 사진을 바로 꺼낼 수 있다.
 * - 남이 담은 곳: 서버가 **다른 사람의 장소 id 를 숨기므로**(`db.party_item_view`) `place_id` 가
 *   `null` 이다. 대신 이름·주소·좌표는 오므로, 이름+좌표로 지도 이름표 조회(`map-symbol`)를 해
 *   네이버 플레이스 사진을 받아 온다. 실패하면 화면은 카테고리 아이콘으로 남는다.
 *
 * 이 파일은 네트워크 없이 '무엇을 물어볼지'만 정한다(노드 테스트 대상).
 */

import type { PartyItem } from '../api/types';

/**
 * 이름+좌표로 사진을 찾아볼 최대 곳 수.
 *
 * 지도 이름표 조회는 서버의 `place_search` 버킷(분당 20회)을 함께 쓴다. 방 하나에 60곳까지
 * 담길 수 있어 전부 물으면 한도를 먹고 사진도 늦게 뜬다. 화면에 보이는 만큼(득표순 앞 12곳)만
 * 찾고, 나머지는 스크롤해 다시 들어올 때 채워진다.
 */
export const PARTY_PHOTO_LOOKUP_LIMIT = 12;

/** 사진 자리 하나. `key` 는 화면 상태(Map)의 열쇠다. */
export type PartyPhotoTarget =
  | { kind: 'place'; key: string; placeId: string; name: string }
  | { kind: 'geo'; key: string; name: string; lat: number; lng: number };

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 이름 비교·캐시 열쇠용: 공백만 하나로 줄이고 소문자로. */
function compactName(name: string | null | undefined): string {
  return (name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * 이 후보의 사진 열쇠.
 * - `place:<id>` — 내 저장 장소(사진을 바로 안다).
 * - `geo:<이름>@<위도>,<경도>` — 남이 담은 곳(이름·좌표로 찾는다). 좌표가 소수 4자리보다
 *   정밀하면 같은 가게가 매번 다른 열쇠가 되므로 4자리(약 11m)로 맞춘다.
 * - 좌표도 id 도 없으면 `null`(사진을 찾을 방법이 없다 — 아이콘 그대로).
 */
export function partyPhotoKey(
  item: Pick<PartyItem, 'place_id' | 'name' | 'lat' | 'lng'>,
): string | null {
  if (item.place_id) return `place:${item.place_id}`;
  const name = compactName(item.name);
  if (!name || !finite(item.lat) || !finite(item.lng)) return null;
  return `geo:${name}@${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
}

/**
 * 사진을 찾아볼 후보 목록.
 *
 * `hasPhoto` 는 이미 화면이 사진을 아는 장소 id(내 저장 장소 중 사진이 있는 곳)다 — 그 줄은
 * 요청하지 않는다. 목록 순서(득표순)를 지키고, 이름+좌표 조회는 `limit` 곳까지만 담는다.
 */
export function partyPhotoTargets(
  items: readonly PartyItem[],
  options: { hasPhoto?: ReadonlySet<string>; limit?: number } = {},
): PartyPhotoTarget[] {
  const limit = Math.max(0, Math.floor(options.limit ?? PARTY_PHOTO_LOOKUP_LIMIT));
  const hasPhoto = options.hasPhoto ?? new Set<string>();
  const targets: PartyPhotoTarget[] = [];
  const seen = new Set<string>();
  let geo = 0;
  for (const item of items) {
    if (item.place_id && hasPhoto.has(item.place_id)) continue;
    const key = partyPhotoKey(item);
    if (!key || seen.has(key)) continue;
    if (item.place_id) {
      seen.add(key);
      targets.push({ kind: 'place', key, placeId: item.place_id, name: item.name });
      continue;
    }
    if (geo >= limit) continue;
    const name = compactName(item.name);
    if (!name || !finite(item.lat) || !finite(item.lng)) continue;
    geo += 1;
    seen.add(key);
    targets.push({ kind: 'geo', key, name, lat: item.lat, lng: item.lng });
  }
  return targets;
}

/** 사진 열쇠 목록의 지문 — 후보가 그대로면 화면이 같은 요청을 다시 하지 않게 쓴다. */
export function partyPhotoSignature(targets: readonly PartyPhotoTarget[]): string {
  return targets.map((target) => target.key).join('|');
}
