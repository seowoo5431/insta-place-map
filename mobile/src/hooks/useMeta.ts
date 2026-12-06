import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ApiClient } from '../api/client';
import { toUserMessage } from '../api/client';
import type { MetaResponse } from '../api/types';
import { readMetaCache, writeMetaCache } from '../services/placeCache';

/**
 * 태그·카테고리·기분 목록. 앱을 다시 켜도 매번 실패하지 않도록 한 번만 읽고 재시도 함수를 제공한다.
 *
 * 서버가 잠들어 있어도 칩·기분·통계 자리가 비지 않게 마지막 응답을 기기에 담아 두고,
 * 다음 실행에서는 그 값을 먼저 보여 준 뒤 조용히 새 값으로 바꾼다.
 */
export function useMeta(
  api: ApiClient,
  sessionKey: string | null = null,
): { meta: MetaResponse | null; error: string | null; reload: () => void } {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const metaRef = useRef<MetaResponse | null>(null);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  // 계정이 바뀌면 이전 계정의 meta 를 남기지 않는다.
  useEffect(() => {
    if (!sessionKey) {
      setMeta(null);
      setError(null);
      return undefined;
    }
    let cancelled = false;
    void readMetaCache(AsyncStorage, api.baseUrl, sessionKey).then((cached) => {
      if (cancelled || !cached) return;
      setMeta((current) => current ?? cached);
    });
    return () => {
      cancelled = true;
    };
  }, [api.baseUrl, sessionKey]);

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
          void writeMetaCache(AsyncStorage, api.baseUrl, sessionKey, value);
        }
      })
      .catch((err) => {
        // 저장해 둔 값이 있으면 화면은 그대로 쓸 수 있다(오류 배너를 띄우지 않는다).
        if (!cancelled && !metaRef.current) setError(toUserMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [api, sessionKey, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { meta, error, reload };
}
