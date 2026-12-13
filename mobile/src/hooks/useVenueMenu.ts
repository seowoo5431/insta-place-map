import { useEffect, useState } from 'react';

import type { ApiClient } from '../api/client';
import type { MapSymbolTap, Place, VenueMenu } from '../api/types';
import {
  cachedSymbolMenu, cachedVenueMenu, fetchPlaceVenueMenu, fetchSymbolVenueMenu, menuEligible, symbolMenuKey,
} from '../services/venueInfo';
import { hydrateVenueInfo, subscribeVenueInfo } from '../services/venueInfoCache';

type MenuPlace = Pick<Place, 'name' | 'address' | 'category'> & Partial<Pick<Place, 'id' | 'is_sample'>>;

/**
 * 실시간 메뉴(네이버 플레이스 → 헤이유미).
 *
 * 2026-12-13: 핀을 누르면 메뉴가 1~4초 늦게 뜨던 것을 고친다. 백그라운드 프리페치가 담아 둔
 * 값을 **첫 렌더에서 동기적으로** 꺼내고(메뉴는 7일), 없을 때만 서버를 부른다. 같은 가게의
 * 요청은 겹치지 않는다(`services/venueInfo` 의 in-flight 공유). 지도 이름표(저장 안 된 곳)도
 * 이름·좌표로 같은 캐시 줄을 쓴다.
 */
export function useVenueMenu(api: ApiClient, place: MenuPlace | null | undefined, symbol?: MapSymbolTap, active = true) {
  hydrateVenueInfo();
  const { id, name, address, category, is_sample } = place ?? {};
  const { caption, latitude, longitude } = symbol ?? {};
  const eligible = active && !is_sample && menuEligible({ category });
  // 주소가 비어 있어도 서버가 이름·좌표로 찾아 주므로 이름표 메뉴는 이름만 있으면 물어본다.
  const hasSymbol = Boolean(caption && latitude != null && longitude != null && name);
  const symbolKey = hasSymbol && caption && latitude != null && longitude != null
    ? symbolMenuKey({ caption, latitude, longitude }, name ?? '', address ?? '')
    : null;

  const initial = (): VenueMenu | null => {
    if (!eligible) return null;
    if (id) return cachedVenueMenu(id);
    if (symbolKey) return cachedSymbolMenu(symbolKey);
    return null;
  };
  const [menu, setMenu] = useState<VenueMenu | null>(initial);

  useEffect(() => {
    // 주소가 없어도 저장된 장소 id가 있으면 서버가 좌표로 찾아본다(링크로 담은 장소).
    if (!eligible || !name || (!address && !id && !symbolKey)) {
      setMenu(null);
      return undefined;
    }
    let alive = true;
    const request = id
      ? fetchPlaceVenueMenu(api, { id, category: category as Place['category'], is_sample: Boolean(is_sample) })
      : symbolKey && symbol
        ? fetchSymbolVenueMenu(api, { name, address: address ?? '', category: category as Place['category'] }, symbol)
        : Promise.resolve(null);
    void request
      .then((next) => { if (alive) setMenu(next); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [api, address, category, eligible, id, is_sample, name, symbol, symbolKey]);

  useEffect(() => {
    if (!eligible) return undefined;
    return subscribeVenueInfo(() => {
      const next = id ? cachedVenueMenu(id) : symbolKey ? cachedSymbolMenu(symbolKey) : null;
      if (next) setMenu(next);
    });
  }, [eligible, id, symbolKey]);

  return menu;
}
