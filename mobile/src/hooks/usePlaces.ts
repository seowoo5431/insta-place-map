import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ApiClient } from '../api/client';
import { ApiError, toUserMessage } from '../api/client';
import type { Category, ListPlacesQuery, Place, PlaceStatus } from '../api/types';
import type { LatLng, PlaceSort } from '../utils/nearSort';
import { listRequestSort } from '../utils/searchOrigin';
import { readPlaceCache, writePlaceCache } from '../services/placeCache';

export interface PlaceFilter {
  tag: string | null;
  status: PlaceStatus | null;
  category: Category | null;
  /** 세부 업종 칩(#45). */
  subCategory?: string | null;
  /** 동네 칩(#45). */
  region?: string | null;
  q: string;
  /** 최신순 | 가까운 순(피드맵) | 별점 | 이름(#46). */
  sort?: PlaceSort;
  /** `sort=near`일 때 기준 좌표(현재 위치 또는 지도 중심). */
  origin?: LatLng | null;
  /** 지도에 보이는 영역 `서,남,동,북`(이 지역 재검색, #6). */
  bbox?: string | null;
  /** 메뉴 가격 칩(#55). under_5000·under_10000·under_20000·under_30000. */
  priceFilter?: string | null;
}

export interface UsePlacesResult {
  places: Place[];
  loading: boolean;
  error: string | null;
  reload: () => void;
  loadMore: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: string | null;
  /** 지금 필터에 맞는 전체 개수(페이지와 무관, #6 배지). */
  matched: number | null;
  cacheFallbackEligible?: boolean;
}

export const PLACE_PAGE_SIZE = 200;
const EMPTY_PLACES: Place[] = [];

interface PlacePage {
  key: ListPlacesQuery;
  places: Place[];
  nextOffset: number | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  moreError: string | null;
  matched: number | null;
  cacheFallbackEligible?: boolean;
}

export interface ListSortParams {
  sort: PlaceSort;
  lat: number | null;
  lng: number | null;
}

/**
 * 목록(`GET /api/places`) 요청에 실을 정렬과 기준 좌표.
 *
 * '가까운 순'이라도 기준 좌표(현재 위치·지도 중심)를 아직 못 받았으면 서버에는 최신순으로
 * 요청한다. 좌표 없이 `sort=near`를 보내면 서버가 400 `no_location`을 돌려주기 때문이다
 * (2026-12-19 스크린샷 IMG_9874). 이때 받은 목록은 화면(`HomeScreen`)이 로컬
 * `sortPlaces`로 가까운 순 정렬한다.
 */
export function listSortParams(filter: Pick<PlaceFilter, 'sort' | 'origin'>): ListSortParams {
  const origin = filter.origin ?? null;
  const sort = listRequestSort(filter.sort, origin);
  return sort === 'near' && origin ? { sort, lat: origin.lat, lng: origin.lng } : { sort, lat: null, lng: null };
}

/** 지도·목록 화면의 데이터. 저장이 일어나면 `revision` 을 올려 다시 읽는다. */
export function usePlaces(api: ApiClient, filter: PlaceFilter, revision: number, enabled: boolean, owner: string | null): UsePlacesResult {
  const [page, setPage] = useState<PlacePage | null>(null);
  const pending = useRef<AbortController | null>(null);
  // 오프라인 첫 화면: 마지막으로 받은 목록을 서버 응답 전에 먼저 그린다(계정별).
  const hydratedCacheKey = useRef<ListPlacesQuery | null>(null);
  const query = filter.q.trim();
  const origin = filter.origin ?? null;
  // Without coordinates use recent results; HomeScreen finishes distance sorting.
  const { sort: listSort, lat: listLat, lng: listLng } = listSortParams(filter);
  const serverNear = listSort === 'near';

  // 계정이 달라지면 지난 계정의 화면 데이터를 새 계정에 표시하지 않는다.
  const identity = useMemo(() => ({ api, owner }), [api, owner]);
  const key = useMemo<ListPlacesQuery>(() => ({
    tag: filter.tag,
    status: filter.status,
    category: filter.category,
    sub_category: filter.subCategory ?? null,
    region: filter.region ?? null,
    q: query || null,
    sort: listSort,
    lat: listLat,
    lng: listLng,
    bbox: filter.bbox ?? null,
    price_filter: filter.priceFilter ?? null,
    limit: PLACE_PAGE_SIZE,
  }), [identity, filter.tag, filter.status, filter.category, filter.subCategory, filter.region, query, serverNear, listSort, listLat, listLng, filter.sort, origin?.lat, origin?.lng, filter.bbox, filter.priceFilter]);

  // 지도·목록의 기본 목록(필터 없음)만 캐시한다. 검색 결과는 캐시하지 않는다.
  // 필터가 하나라도 켜져 있으면 캐시(무필터 목록)를 깔지 않는다 — 가격 필터·검색어가 빠져 있었다.
  const isBase = !filter.tag && !filter.status && !filter.category && !filter.subCategory
    && !filter.region && !filter.bbox && !serverNear && !filter.priceFilter && !query;

  useEffect(() => {
    if (!enabled || !owner || !isBase || hydratedCacheKey.current === key) return undefined;
    let cancelled = false;
    void readPlaceCache(AsyncStorage, api.baseUrl, owner).then((snapshot) => {
      if (cancelled) return;
      // 완료 전에 렌더 상태를 바꾸면 이 효과의 cleanup이 자기 자신의 캐시 읽기를 취소한다.
      hydratedCacheKey.current = key;
      if (!snapshot) return;
      setPage((current) => {
        const currentPage = current?.key === key ? current : null;
        // 최신 서버 응답이 비어 있어도(예: 다른 기기에서 마지막 핀 삭제) 옛 핀을 되살리지 않는다.
        if (currentPage && (currentPage.places.length || (!currentPage.loading && !currentPage.error))) return current;
        return {
          key, places: snapshot.places, nextOffset: null,
          loading: currentPage?.loading ?? true, loadingMore: false,
          error: currentPage?.error ?? null, moreError: null, matched: null,
        };
      });
    });
    return () => { cancelled = true; };
  }, [api.baseUrl, enabled, isBase, key, owner]);

  const load = useCallback(async (offset: number) => {
    if (!enabled || (offset > 0 && pending.current)) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const emptyPage: PlacePage = {
      key, places: EMPTY_PLACES, nextOffset: null, loading: false, loadingMore: false, error: null, moreError: null,
      matched: null,
    };
    setPage((current) => ({
      ...(current?.key === key ? current : emptyPage),
      loading: offset === 0, loadingMore: offset > 0, error: null, moreError: null, cacheFallbackEligible: false,
    }));
    try {
      const data = await api.listPlaces({ ...key, offset }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setPage((current) => {
        const previous = offset > 0 && current?.key === key ? current.places : EMPTY_PLACES;
        const places = new Map(previous.map((place) => [place.id, place]));
        for (const place of data.items) places.set(place.id, place);
        return {
          ...emptyPage,
          places: [...places.values()],
          nextOffset: data.next_offset ?? null,
          matched: data.matched ?? (offset > 0 ? current?.matched ?? null : data.total),
        };
      });
      if (isBase && owner && offset === 0) {
        // 이 계정의 정상 기본 응답이 정말 0건이면 캐시의 이전 핀도 없앤다.
        const confirmedEmpty = data.items.length === 0 && (data.matched ?? data.total) === 0;
        void writePlaceCache(AsyncStorage, api.baseUrl, owner, data.items, undefined, { confirmedEmpty });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setPage((current) => ({
        ...(current?.key === key ? current : emptyPage),
        loading: false, loadingMore: false,
        error: offset === 0 ? toUserMessage(err) : null,
        cacheFallbackEligible: offset === 0 && err instanceof ApiError && err.isNetworkError && !err.isUnauthorized,
        moreError: offset > 0 ? toUserMessage(err) : null,
      }));
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [api, enabled, isBase, key, owner]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      void load(0);
    }, query ? 250 : 0);
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [enabled, load, query, revision]);

  const current = page?.key === key ? page : null;
  const nextOffset = current?.nextOffset ?? null;
  const reload = useCallback(() => { void load(0); }, [load]);
  const loadMore = useCallback(() => { if (nextOffset !== null) void load(nextOffset); }, [load, nextOffset]);
  const places = current?.places ?? EMPTY_PLACES;
  const loading = enabled && (current?.loading ?? true);
  const error = current?.error ?? null;
  const hasMore = nextOffset !== null;
  const loadingMore = current?.loadingMore ?? false;
  const moreError = current?.moreError ?? null;
  const matched = current?.matched ?? null;
  const cacheFallbackEligible = current?.cacheFallbackEligible ?? false;
  // App 이 이 값을 그대로 HomeScreen 에 넘긴다. 매 렌더마다 새 객체를 만들면 화면이
  // `memo`여도 항상 다시 그려지므로, 값이 실제로 바뀔 때만 새 객체를 만든다(2026-12-08).
  return useMemo(
    () => ({ places, loading, error, reload, loadMore, hasMore, loadingMore, moreError, matched, cacheFallbackEligible }),
    [places, loading, error, reload, loadMore, hasMore, loadingMore, moreError, matched, cacheFallbackEligible],
  );
}
