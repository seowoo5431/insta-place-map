import { useCallback, useEffect, useRef, useState } from 'react';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Category, Place, PlaceStatus } from '../api/types';
import type { LatLng, PlaceSort } from '../utils/nearSort';

export interface PlaceFilter {
  tag: string | null;
  status: PlaceStatus | null;
  category: Category | null;
  q: string;
  /** 최신순 | 가까운 순(피드맵). */
  sort?: PlaceSort;
  /** `sort=near`일 때 기준 좌표(현재 위치 또는 지도 중심). */
  origin?: LatLng | null;
}

export interface UsePlacesResult {
  places: Place[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** 지도·목록 화면의 데이터. 저장이 일어나면 `revision` 을 올려 다시 읽는다. */
export function usePlaces(api: ApiClient, filter: PlaceFilter, revision: number): UsePlacesResult {
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const near = filter.sort === 'near';
  const origin = filter.origin ?? null;
  // 좌표를 아직 못 받았으면 서버 정렬을 요청하지 않는다(400 no_location 대신 최신순으로 받아 앱이 정렬).
  const serverNear = near && origin !== null;

  const load = useCallback(async () => {
    const request = requestId.current + 1;
    requestId.current = request;
    setLoading(true);
    try {
      const data = await api.listPlaces({
        tag: filter.tag,
        status: filter.status,
        category: filter.category,
        q: filter.q.trim() || null,
        sort: serverNear ? 'near' : 'recent',
        lat: serverNear ? origin?.lat : null,
        lng: serverNear ? origin?.lng : null,
        limit: 200,
      });
      if (requestId.current !== request) return;
      setPlaces(data.items);
      setError(null);
    } catch (err) {
      if (requestId.current !== request) return;
      setError(toUserMessage(err));
    } finally {
      if (requestId.current === request) setLoading(false);
    }
  }, [api, filter.tag, filter.status, filter.category, filter.q, serverNear, origin?.lat, origin?.lng]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, filter.q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, revision]);

  return { places, loading, error, reload: load };
}
