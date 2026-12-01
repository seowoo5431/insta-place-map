import { useCallback, useEffect, useRef, useState } from 'react';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { Category, Place, PlaceStatus } from '../api/types';

export interface PlaceFilter {
  tag: string | null;
  status: PlaceStatus | null;
  category: Category | null;
  q: string;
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
        sort: 'recent',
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
  }, [api, filter.tag, filter.status, filter.category, filter.q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, filter.q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, revision]);

  return { places, loading, error, reload: load };
}
