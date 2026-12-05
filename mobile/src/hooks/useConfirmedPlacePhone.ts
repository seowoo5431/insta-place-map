import { useEffect, useState } from 'react';

import type { ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { confirmedPlacePhone } from '../utils/placeSearch';

export function useConfirmedPlacePhone(api: Pick<ApiClient, 'searchPlaces'>, place: Place, enabled = true): string | null {
  const { id, name, region, address, phone, is_sample: sample } = place;
  const key = JSON.stringify([id, name, region, address]);
  const [contact, setContact] = useState<{ key: string; phone: string | null } | null>(null);

  useEffect(() => {
    if (!enabled || phone || !address || sample) return;
    const controller = new AbortController();
    const query = [name, region].filter(Boolean).join(' ').slice(0, 80);
    void api.searchPlaces(query, 8, { signal: controller.signal }).then(({ items }) => {
      if (!controller.signal.aborted) {
        setContact({ key, phone: confirmedPlacePhone({ name, address }, items) });
      }
    }).catch(() => undefined);
    return () => controller.abort();
  }, [api, enabled, key, sample, address, name, region, phone]);

  return phone || (enabled && contact?.key === key ? contact.phone : null);
}
