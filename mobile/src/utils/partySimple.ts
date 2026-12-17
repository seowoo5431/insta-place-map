/**
 * 파티(모임) — **단순하고 빠른** 공동 맛집 목록 (2026-12-14).
 *
 * 쏙핀과 다르게 '동선 + 파티'로 차별화한다는 서우 님 기준에 맞춰, 예전 1,843줄짜리
 * 파티 화면(캘린더·방장 설정·투두·사진 업로드)을 되살리지 않고 아래 네 가지만 남긴다.
 *
 * 1) 목록: 내 파티 카드 + `+ 새 파티`(이름만) + `코드로 참여`
 * 2) 방: 멤버가 담은 맛집을 **득표순 한 줄 목록**으로. 하트 한 번 = ❤️ 투표(즉시 반영)
 * 3) 담기: 내 저장 장소에서 체크해 바로 추가
 * 4) 동선: 득표 상위 곳을 기존 `RouteScreen`으로 넘겨 0ms에 순서를 짠다
 *
 * 이 파일은 화면 없이 계산만 한다(노드 테스트에서 그대로 검사한다).
 * 서버 왕복을 기다리지 않고 화면을 먼저 바꾸는 `optimisticVote`가 '체감 지연 0ms'의 핵심이다.
 */

import type { PartyItem, PartySummary, Place } from '../api/types';
import { parsePartyDeepLink } from './deepLink';

/** 동선에 넘길 득표 상위 후보 수(서버 `POST /api/parties/{code}/route` 기본값과 같다). */
export const PARTY_ROUTE_LIMIT = 4;

/** 화면에만 있는 상태: 방금 담아서 서버 응답을 기다리는 줄. */
export type PartyRoomItem = PartyItem & { pending?: boolean };

/**
 * 서버 응답을 화면이 안심하고 그릴 수 있는 모양으로 맞춘다.
 *
 * 참여 전(미리보기) 응답은 `added_by_name`·`mine`·`voted_by_me`를 보내지 않는다
 * (프라이버시). 그대로 쓰면 화면에서 `undefined 담음`처럼 보이므로 여기서 채운다.
 */
export function normalizePartyItems(items: readonly PartyItem[]): PartyRoomItem[] {
  return rankedPartyItems(
    items.map((item) => ({
      ...item,
      category: item.category ?? '기타',
      added_by_name: item.added_by_name ?? '',
      mine: Boolean(item.mine),
      voted_by_me: Boolean(item.voted_by_me),
      vote_count: Math.max(0, Math.floor(item.vote_count || 0)),
      has_coords: item.has_coords ?? (typeof item.lat === 'number' && typeof item.lng === 'number'),
      note: item.note ?? null,
      place_id: item.place_id ?? null,
    })),
  );
}

/**
 * 담는 순간 목록에 먼저 넣는 줄(서버 응답 전). id 는 `pending:`로 시작해 서버 id 와 겹치지 않는다.
 * 그래서 응답이 오면 `mergePartyItems`가 이 줄을 실제 줄로 바꿔 준다.
 */
export function pendingPartyItem(place: Place, addedByName: string): PartyRoomItem {
  const stamp = new Date().toISOString();
  return {
    id: `pending:${place.id}`,
    place_id: place.id,
    name: place.name,
    region: place.region,
    address: place.address,
    category: place.category,
    lat: place.lat,
    lng: place.lng,
    note: place.note,
    added_by_name: addedByName,
    mine: true,
    has_coords: typeof place.lat === 'number' && typeof place.lng === 'number',
    vote_count: 0,
    voted_by_me: false,
    rank: 0,
    created_at: stamp,
    pending: true,
  };
}

/** 방 머리말 부제: `서우, 성희 · 3명 · 5곳`(이름은 3명까지만 적는다). */
export function partyMembersLabel(
  members: readonly { name: string }[],
  memberCount: number,
  placeCount: number,
): string {
  const names = members.map((member) => member.name.trim()).filter(Boolean);
  const head = names.slice(0, 3).join(', ');
  const rest = Math.max(0, names.length - 3);
  const who = head ? `${head}${rest > 0 ? ` 외 ${rest}명` : ''} · ` : '';
  return `${who}${partyCountsLabel(memberCount || names.length, placeCount)}`;
}

const PARTY_CODE = /^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/;

/** `3명 · 5곳` — 목록 카드와 방 머리말에 쓰는 한 줄. */
export function partyCountsLabel(memberCount: number, placeCount: number): string {
  const members = Math.max(1, Math.floor(memberCount || 1));
  const places = Math.max(0, Math.floor(placeCount || 0));
  return `${members}명 · ${places}곳`;
}

/** 방 머리말 아래 한 줄. 설명을 늘어놓지 않고 지금 상태만 말한다. */
export function partyRoomHint(party: Pick<PartySummary, 'member_count' | 'place_count'>): string {
  const places = Math.max(0, Math.floor(party.place_count || 0));
  if (places === 0) return '아직 담긴 곳이 없어요 — 아래에서 첫 가게를 담아 보세요';
  return `${Math.max(1, Math.floor(party.member_count || 1))}명이 함께 고르는 중 · ❤️ 많은 순`;
}

/**
 * 초대 코드 입력을 하나로 맞춘다: `pinmap://party/k7m2q9`, `https://…/party/k7m2q9`,
 * `PN-K7M2Q9`, `k7 m2q9` 모두 같은 코드가 된다. 코드가 아니면 null.
 */
export function normalizePartyCodeInput(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const linked = parsePartyDeepLink(value);
  if (linked) return linked.code;
  const code = value
    .replace(/^pn-/i, '')
    .replace(/[\s-]+/g, '')
    .toLowerCase();
  return PARTY_CODE.test(code) ? code : null;
}

/** 남에게 보낼 초대 한 덩어리(카톡·문자에 그대로 붙인다). 서버 문구를 먼저 쓴다. */
export function partyInviteText(
  party: Pick<PartySummary, 'title' | 'invite_code' | 'deep_link'> & {
    share_text?: string | null;
    share_url?: string | null;
    share_url_ref?: string | null;
  },
): string {
  const served = (party.share_text ?? '').trim();
  const base = (party.share_url ?? '').trim();
  const withRef = (party.share_url_ref ?? '').trim();
  // 서버 문구를 먼저 쓰되, ref가 붙은 주소가 있으면 그 주소로 바꾼다(D, 2026-12-18).
  if (served) return base && withRef && base !== withRef ? served.split(base).join(withRef) : served;
  const link = withRef || partyInviteLink(party);
  return `${party.title} 같이 고르자! 🥜\n${link}\n초대 코드 ${party.invite_code}`;
}

/** 초대 링크(카톡 미리보기가 뜨는 웹 주소 우선, 없으면 앱 딥링크). */
export function partyInviteLink(
  party: Pick<PartySummary, 'invite_code' | 'deep_link'> & {
    share_url?: string | null;
    share_url_ref?: string | null;
  },
): string {
  const web = (party.share_url_ref ?? '').trim() || (party.share_url ?? '').trim();
  if (web) return web;
  const deep = (party.deep_link ?? '').trim();
  return deep || `pinmap://party/${party.invite_code}`;
}

/**
 * ❤️ 투표를 **서버 응답 전에** 화면에 먼저 반영한다(낙관적 UI).
 *
 * - 같은 상태를 다시 누르면 아무것도 바뀌지 않는다(중복 요청 방지).
 * - 득표는 0 아래로 내려가지 않는다.
 * - `pending` 같은 화면 전용 표시는 그대로 남긴다(`T`로 받는 이유).
 */
export function optimisticVote<T extends PartyItem>(items: readonly T[], itemId: string, liked: boolean): T[] {
  return items.map((item) => {
    if (item.id !== itemId || item.voted_by_me === liked) return item;
    return {
      ...item,
      voted_by_me: liked,
      vote_count: Math.max(0, item.vote_count + (liked ? 1 : -1)),
    };
  });
}

/** 득표 많은 순. 같은 득표는 원래 순서(서버가 준 순서)를 지킨다 — 화면이 튀지 않게. */
export function rankedPartyItems<T extends PartyItem>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.vote_count - a.item.vote_count || a.index - b.index)
    .map(({ item }, index) => ({ ...item, rank: index + 1 }) as T);
}

/**
 * 서버가 돌려준 목록으로 맞춘다. 다만 **아직 서버에 없는 방금 담은 줄**(pending)은
 * 지우지 않고 맨 위에 남긴다(연달아 담아도 사라지지 않게).
 */
export function mergePartyItems<T extends PartyItem>(current: readonly T[], incoming: readonly PartyItem[]): T[] {
  const knownIds = new Set(incoming.map((item) => item.id));
  const knownPlaces = new Set(incoming.map((item) => item.place_id).filter(Boolean));
  const knownNames = new Set(incoming.map((item) => item.name.trim()));
  // 서버가 이미 줄을 돌려줬으면 화면 전용 pending 줄은 지운다(같은 가게가 두 줄로 남지 않게).
  const stillPending = current.filter((item) => {
    if (!(item as PartyRoomItem).pending) return false;
    if (knownIds.has(item.id)) return false;
    if (item.place_id && knownPlaces.has(item.place_id)) return false;
    return !knownNames.has(item.name.trim());
  });
  return rankedPartyItems([...stillPending, ...incoming] as T[]);
}

/** 이미 파티에 올라간 가게 이름(담기 목록에서 '이미 담김' 표시). */
export function partyItemNames(items: readonly PartyItem[]): Set<string> {
  return new Set(items.map((item) => item.name.trim()));
}

/** 이미 파티에 올라간 내 장소 id. */
export function partyPlaceIds(items: readonly PartyItem[]): Set<string> {
  return new Set(items.map((item) => item.place_id).filter((id): id is string => Boolean(id)));
}

/** 파티 후보 한 곳 → 동선 화면이 아는 `Place` 모양(없는 값은 빈 값으로 채운다). */
export function partyItemToPlace(item: PartyItem): Place | null {
  if (typeof item.lat !== 'number' || typeof item.lng !== 'number') return null;
  return {
    id: item.place_id ?? `party-${item.id}`,
    canonical_place_key: null,
    name: item.name,
    region: item.region,
    address: item.address,
    category: item.category,
    menus: [],
    summary: item.note,
    tags: [],
    note: item.note,
    rating: 0,
    status: 'before',
    lat: item.lat,
    lng: item.lng,
    coord_accuracy: 'approx',
    source_url: null,
    source_text: null,
    station: null,
    source_platform: null,
    is_sample: false,
    created_at: item.created_at,
    updated_at: item.created_at,
    has_coords: true,
    coord_label: '',
  };
}

/**
 * `이걸로 동선 짜기`에 넘길 곳: **좌표가 있는 곳 중 득표 상위 limit곳**.
 * 좌표가 없으면 지도·거리 계산이 안 되므로 빼고, 득표가 높아도 자리를 잡아먹지 않게 먼저 거른다.
 */
export function partyRoutePlaces(items: readonly PartyItem[], limit = PARTY_ROUTE_LIMIT): Place[] {
  const usable = items.filter((item) => typeof item.lat === 'number' && typeof item.lng === 'number');
  return rankedPartyItems(usable)
    .slice(0, Math.max(2, limit))
    .map(partyItemToPlace)
    .filter((place): place is Place => place !== null);
}

/** 동선 버튼을 누를 수 있는가 — 좌표가 있는 곳이 2곳 이상. */
export function canPlanPartyRoute(items: readonly PartyItem[]): boolean {
  return items.filter((item) => typeof item.lat === 'number' && typeof item.lng === 'number').length >= 2;
}

/** 좌표가 없어 동선에 못 들어가는 곳 수(0이면 안내하지 않는다). */
export function partyRouteSkipped(items: readonly PartyItem[]): number {
  return items.filter((item) => typeof item.lat !== 'number' || typeof item.lng !== 'number').length;
}

/** 하트 버튼 이름(화면 낭독기). */
export function partyVoteLabel(item: Pick<PartyItem, 'name' | 'vote_count' | 'voted_by_me'>): string {
  const count = item.vote_count > 0 ? `, ${item.vote_count}표` : '';
  return item.voted_by_me ? `${item.name} 투표 취소${count}` : `${item.name} 가고 싶어요${count}`;
}

/** 목록 줄 오른쪽에 붙는 한 줄: `카페 · 서우 담음`. */
export function partyItemMeta(item: Pick<PartyItem, 'category' | 'added_by_name' | 'mine'>): string {
  const who = item.mine ? '내가 담음' : `${item.added_by_name || '멤버'} 담음`;
  return [item.category, who].filter(Boolean).join(' · ');
}

/** 나가기/삭제 버튼 이름 — 만든 사람은 '삭제'만 할 수 있다(서버 규칙). */
export function partyLeaveLabel(isOwner: boolean): string {
  return isOwner ? '파티 삭제' : '파티 나가기';
}

/** 동선 화면 제목(예: `금요일 저녁 파티 동선`). */
export function partyRouteTitle(title: string): string {
  const trimmed = (title ?? '').trim();
  return trimmed ? `${trimmed} 동선` : '파티 동선';
}
