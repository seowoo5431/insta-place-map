/**
 * 동선 이동 콘솔의 '도착' 기록(2026-12-21).
 *
 * - 동선 경유지가 검색·지도 탭으로 만든 임시 경유지면 저장소에 장소가 없다. 도착 기록을
 *   남기려면 먼저 `POST /api/places`로 저장한 뒤, 기존 방문 기록(PATCH)과 방문 사진
 *   (`kind='visit'`)을 쓴다. 그래야 장소 상세·목록에서도 별점과 사진이 그대로 보인다.
 * - 이미 저장된 장소는 그 id를 그대로 쓴다.
 * - 순수 함수만 둔다(react-native 없이 테스트).
 */

import type { Place, PlacePatch, PlacePayload } from '../api/types';
import type { RoutePlace } from './routePlanner';
import { normalizeVisitDate, todayVisitDate, visitDateText } from './visitRecord';

/** 임시 경유지를 저장소 장소로 만들 때 보내는 값. `reuseExisting`과 함께 쓴다. */
export function routeStopSavePayload(stop: RoutePlace): PlacePayload {
  return {
    name: stop.name.trim().slice(0, 60),
    category: stop.category,
    region: stop.region,
    address: stop.address,
    sub_category: stop.sub_category ?? null,
    lat: stop.lat,
    lng: stop.lng,
    coord_accuracy: stop.coord_accuracy,
    source_url: stop.source_url,
    source_platform: stop.source_platform,
    station: stop.station,
  };
}

/**
 * 도착 기록 패치 — 도착했으니 `visited`·`status`를 true/visited로 두고 별점을 저장한다.
 * 이미 방문 날짜가 있으면 그 날짜를 지키고, 없으면 오늘로 채운다.
 */
export function arrivalVisitPatch(input: {
  rating: number;
  visitedAt?: string | null;
  today?: string;
}): PlacePatch {
  const rawRating = Number.isFinite(input.rating) ? input.rating : 0;
  const rating = Math.max(0, Math.min(5, Math.round(rawRating)));
  const existingDate = normalizeVisitDate(visitDateText(input.visitedAt));
  const today = normalizeVisitDate(input.today) ?? todayVisitDate();
  return {
    visited: true,
    status: 'visited',
    rating,
    visited_at: existingDate ?? today,
  };
}

/** 저장 응답(Place)을 동선 경유지 모양(RoutePlace)으로 합친다. 좌표는 비면 이전 값을 쓴다. */
export function routePlaceFromSaved(previous: RoutePlace, saved: Place): RoutePlace {
  return {
    ...previous,
    ...saved,
    lat: typeof saved.lat === 'number' ? saved.lat : previous.lat,
    lng: typeof saved.lng === 'number' ? saved.lng : previous.lng,
  };
}
