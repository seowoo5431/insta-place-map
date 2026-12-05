import { useEffect, useState } from 'react';

import type { ApiClient } from '../api/client';
import type { MapSymbolTap, Place, VenueMenu } from '../api/types';

type MenuPlace = Pick<Place, 'name' | 'address' | 'category'> & Partial<Pick<Place, 'id' | 'is_sample'>>;

export function useVenueMenu(api: ApiClient, place: MenuPlace | null | undefined, symbol?: MapSymbolTap, active = true) {
  const { id, name, address, category, is_sample } = place ?? {};
  const { caption, latitude, longitude } = symbol ?? {};
  const eligible = active && !is_sample && (category === '맛집' || category === '카페' || category === '술집');
  const key = JSON.stringify([api.baseUrl, id, name, address, caption, latitude, longitude]);
  const [result, setResult] = useState<{ key: string; menu: VenueMenu | null } | null>(null);

  useEffect(() => {
    if (!eligible || !address || !name) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const request = id ? api.getVenueMenu(id, { signal }).then((value) => value.venue_menu)
      : caption && latitude != null && longitude != null
        ? api.getMapSymbol({ caption, latitude, longitude }, { includeMenu: true, signal }).then((value) =>
          value.place?.name === name && value.place.address === address ? value.venue_menu : null)
        : null;
    void request?.then((menu) => {
      if (!signal.aborted) setResult({ key, menu: menu ?? null });
    }).catch(() => {
      if (!signal.aborted) setResult({ key, menu: null });
    });
    return () => controller.abort();
  }, [api, eligible, key, id, name, address, caption, latitude, longitude]);

  return eligible && result?.key === key ? result.menu : null;
}
