import { useEffect, useState } from 'react';

import type { ApiClient } from '../api/client';
import { cachedVenuePhotos, fetchVenuePhotos, type VenuePhotoSet } from '../services/venueInfo';
import { hydrateVenueInfo, subscribeVenueInfo } from '../services/venueInfoCache';

const EMPTY: VenuePhotoSet = { urls: [], attribution: null };

/**
 * 저장 장소의 매장 사진(네이버 플레이스 → Google, 최대 6장).
 *
 * 2026-12-13 서우 님: "핀 한 번 눌렀을 때 쏙핀처럼 사진이 뜨게", "사진도 한 장밖에 안 보임
 * 5장 볼 수 있게", "핀 눌렀을 때 0.001초 만에". 그래서
 *
 * - 첫 렌더(`useState` 초기값)에서 **메모리 캐시**를 동기적으로 꺼낸다 — 한 틱도 기다리지 않는다.
 * - 캐시에 없으면 한 번만 받아(같은 요청은 공유) 캐시에 담는다.
 * - 앱을 켜며 저장소에서 올라온 값(`hydrateVenueInfo`)도 구독해 바로 그린다.
 *
 * 주소 변환(`/venue-photos/{token}` → `/image?w=`)은 부르는 쪽이 `venueGalleryUris` 로 한다.
 */
export function useVenuePhotos(
  api: ApiClient | null | undefined,
  placeId: string | null | undefined,
  active = true,
): VenuePhotoSet {
  // 저장소 → 메모리 승격은 앱에서 한 번. (여기서 불러도 idempotent)
  hydrateVenueInfo();
  const enabled = Boolean(active && api && placeId);
  const [set, setSet] = useState<VenuePhotoSet | null>(() => (enabled ? cachedVenuePhotos(placeId) : null));

  useEffect(() => {
    if (!enabled || !placeId || !api) {
      setSet(null);
      return undefined;
    }
    const cached = cachedVenuePhotos(placeId);
    if (cached) {
      setSet(cached);
      return undefined;
    }
    let alive = true;
    void fetchVenuePhotos(api, placeId)
      .then((next) => { if (alive) setSet(next); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [api, enabled, placeId]);

  // 앱 시작 시 저장소에서 올라온 값·프리페치가 담은 값을 그대로 반영한다.
  useEffect(() => {
    if (!enabled || !placeId) return undefined;
    return subscribeVenueInfo(() => {
      const cached = cachedVenuePhotos(placeId);
      if (cached) setSet(cached);
    });
  }, [enabled, placeId]);

  return set ?? EMPTY;
}
