import { useCallback, useEffect, useState } from 'react';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { MetaResponse } from '../api/types';

/** 태그·카테고리·기분 목록. 앱을 다시 켜도 매번 실패하지 않도록 한 번만 읽고 재시도 함수를 제공한다. */
export function useMeta(api: ApiClient, sessionKey: string | null = null): { meta: MetaResponse | null; error: string | null; reload: () => void } {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!sessionKey) {
      setMeta(null);
      setError(null);
      return undefined;
    }
    let cancelled = false;
    void api
      .meta()
      .then((value) => {
        if (!cancelled) {
          setMeta(value);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(toUserMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [api, sessionKey, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { meta, error, reload };
}
