/**
 * 저장 장소의 사진·메뉴·영업시간을 **미리 받아 두는** 백그라운드 큐(2026-12-13).
 *
 * 서우 님: "핀이나 가게 클릭했을때 0.001초만에 볼 수 있게".
 * 예전에는 핀을 누른 뒤에야 `/venue-photos`·`/venue-menu`·`/opening-hours` 를 불러
 * 사진·메뉴가 1~4초 늦게 떴다. 이제
 *
 * 1. 목록이 로드되면 **한 요청**으로 여러 곳의 가게 자료를 미리 받아(`/api/places/venue-bundles`)
 *    `services/venueInfoCache` 에 담고,
 * 2. 사진 상위 5장은 `Image.prefetch` 로 디스크 캐시까지 데워 둔다.
 *
 * 그래서 핀을 누르는 순간 네트워크를 기다리지 않는다. 서버가 한 요청에 즉시 주는 곳은 캐시에
 * 있는 곳이고, 아직 없는 곳은 서버가 응답 뒤 백그라운드로 6곳까지 채운다(`pending`). 남은 곳은
 * 이 큐가 조금씩 다시 물어본다.
 *
 * 서버 예절:
 * - 배치 한 번에 20곳(서버 상한 40곳), 배치 사이 1.2초 — 네이버를 긁는 것은 서버가 정한
 *   한도(`venue_naver` 분당 30회)·6곳 상한 안에서만 일어난다.
 * - 한도(429)에 걸리면 1분 쉬었다가 한 번만 더 한다.
 */

import { Image } from 'expo-image';

import { ApiError, type ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { venueGalleryUris } from '../utils/venuePhotoGallery';
import {
  cachedVenuePhotos, fetchOpeningHours, fetchPlaceVenueMenu, fetchVenuePhotos, menuEligible,
  prewarmVenueBundles, type VenuePhotoSet,
} from './venueInfo';
import { hasVenueInfo } from './venueInfoCache';

/** 사진은 카드와 같은 400px 로 받아 둔다(핀 카드·미리보기 카드가 쓰는 폭). */
const PREFETCH_PHOTO_WIDTH = 400;
/** 미리 데워 둘 사진 장수(서버 최대 6장, 화면은 5장까지). */
const PREFETCH_PHOTO_COUNT = 5;
/** 배치 한 번에 물어볼 장소 수. */
const BATCH_SIZE = 20;
/** 배치 사이 최소 간격(ms). */
const BATCH_GAP_MS = 1200;
/** 한 번에 큐에 넣는 최대 장소 수. */
const MAX_QUEUE = 240;
/** 한도에 걸렸을 때 쉬는 시간. */
const RATE_LIMIT_PAUSE_MS = 60_000;
/** 한 장소를 다시 시도하는 최대 횟수(한도·아직 서버 캐시에 없음).
 * 2026-12-13: 3회로는 저장 장소가 많을 때(배치 20곳 중 서버가 응답 뒤 6곳씩 채움) 뒤쪽
 * 장소가 이번 세션에 안 채워져 사진·메뉴가 빈 채로 남았다. 앱을 다시 켜지 않아도 채워지게
 * 5회로 늘린다(배치 사이 1.2초, 화면을 열어 둔 동안만).
 */
const MAX_ATTEMPTS = 5;

const queue: Place[] = [];
const queued = new Set<string>();
const attempts = new Map<string, number>();
let lastBatchAt = 0;
let pausedUntil = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let activeApi: ApiClient | null = null;

function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.isRateLimited;
}

function alreadyWarm(place: Place): boolean {
  if (!hasVenueInfo('photos', place.id) || !hasVenueInfo('hours', place.id)) return false;
  return !menuEligible(place) || hasVenueInfo('menu', place.id);
}

/** 사진 상위 5장을 기기 디스크 캐시까지 당겨 둔다(실패는 조용히). */
async function prefetchPhotos(set: VenuePhotoSet, baseUrl: string): Promise<void> {
  const uris = venueGalleryUris(set.urls, baseUrl, PREFETCH_PHOTO_WIDTH).slice(0, PREFETCH_PHOTO_COUNT);
  for (const uri of uris) {
    try {
      await Image.prefetch(uri, { cachePolicy: 'memory-disk' });
    } catch {
      // 사진 하나가 실패해도 나머지를 그대로 둔다.
    }
  }
}

/** 아직 서버 캐시에 없는 한 곳을 그 자리에서 받아 둔다(개별 요청 하나). */
async function warmOne(api: ApiClient, place: Place): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (!hasVenueInfo('photos', place.id)) {
    jobs.push(fetchVenuePhotos(api, place.id).then((set) => prefetchPhotos(set, api.baseUrl)));
  }
  if (menuEligible(place) && !hasVenueInfo('menu', place.id)) {
    jobs.push(fetchPlaceVenueMenu(api, place));
  }
  if (!hasVenueInfo('hours', place.id)) {
    jobs.push(fetchOpeningHours(api, place.id));
  }
  if (!jobs.length) return;
  const results = await Promise.allSettled(jobs);
  if (results.some((result) => result.status === 'rejected' && isRateLimited(result.reason))) {
    throw new ApiError('rate limited', { status: 429, code: 'rate_limited' });
  }
}

/** 다음 배치를 처리한다. 큐가 비면 조용히 쉰다. */
function pump(): void {
  if (!activeApi || timer || running) return;
  const api = activeApi;
  const batch: Place[] = [];
  while (queue.length && batch.length < BATCH_SIZE) {
    const place = queue.shift();
    if (!place) break;
    queued.delete(place.id);
    if (alreadyWarm(place)) continue;
    batch.push(place);
  }
  if (!batch.length) {
    activeApi = queue.length ? activeApi : null;
    return;
  }
  const now = Date.now();
  const wait = Math.max(pausedUntil - now, lastBatchAt + BATCH_GAP_MS - now, 0);
  if (wait > 0) {
    // 배치를 아직 시작하지 않았으므로 큐 맨 앞으로 되돌린다.
    queue.unshift(...batch);
    for (const place of batch) queued.add(place.id);
    timer = setTimeout(() => {
      timer = null;
      pump();
    }, wait);
    return;
  }
  running = true;
  lastBatchAt = now;
  void runBatch(api, batch).finally(() => {
    running = false;
    if (!queue.length) activeApi = null;
    else pump();
  });
}

async function runBatch(api: ApiClient, batch: Place[]): Promise<void> {
  try {
    const { warmed, pending } = await prewarmVenueBundles(api, batch.map((place) => place.id));
    // 받아 온 곳의 사진은 기기 디스크 캐시까지 데운다.
    for (const placeId of warmed) {
      const set = cachedVenuePhotos(placeId);
      if (set) void prefetchPhotos(set, api.baseUrl);
    }
    // 아직 덜 찬 곳(사진·메뉴·영업시간)은 조금씩 다시 물어본다. 서버가 채우는 중(`pending`)인 곳도
    // 여기 들어와 다음 배치에서 한 번 더 확인한다.
    for (const place of batch) {
      if (alreadyWarm(place)) {
        attempts.delete(place.id);
        continue;
      }
      const tried = (attempts.get(place.id) ?? 0) + 1;
      attempts.set(place.id, tried);
      if (tried > MAX_ATTEMPTS || queued.has(place.id) || queue.length >= MAX_QUEUE) continue;
      queue.push(place);
      queued.add(place.id);
    }
  } catch (error) {
    if (isRateLimited(error)) {
      pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
      // 한도에 걸린 배치는 잠시 뒤 한 번만 다시 줄 세운다.
      for (const place of batch) {
        const tried = (attempts.get(place.id) ?? 0) + 1;
        attempts.set(place.id, tried);
        if (tried > MAX_ATTEMPTS || queued.has(place.id) || queue.length >= MAX_QUEUE) continue;
        queue.push(place);
        queued.add(place.id);
      }
      return;
    }
    // 예전 서버(번들 경로 없음) 등 — 한 곳씩 받는 예전 길로 마저 데운다.
    for (const place of batch) {
      try {
        await warmOne(api, place);
        attempts.delete(place.id);
      } catch (inner) {
        if (isRateLimited(inner)) pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
      }
    }
  }
}

/**
 * 저장 장소 목록을 백그라운드 큐에 넣는다. 여러 번 불러도 이미 줄 선 장소는 한 번만 처리한다.
 * (`places` 는 최근 것부터 주는 것이 좋다 — 서버가 최신순으로 준다.)
 */
export function scheduleVenueWarmup(api: ApiClient, places: Place[]): void {
  activeApi = api;
  const targets = places.filter((place) => Boolean(place?.id) && !place.is_sample);
  for (const place of targets) {
    if (queued.has(place.id) || alreadyWarm(place)) continue;
    if (queue.length >= MAX_QUEUE) break;
    queue.push(place);
    queued.add(place.id);
  }
  pump();
}

/** 테스트용: 큐를 비운다. */
export function resetVenueWarmup(): void {
  queue.length = 0;
  queued.clear();
  attempts.clear();
  lastBatchAt = 0;
  pausedUntil = 0;
  running = false;
  activeApi = null;
  if (timer) clearTimeout(timer);
  timer = null;
}

/** 테스트용: 지금 큐에 남은 장소 수. */
export function venueWarmupPending(): number {
  return queue.length + (running ? 1 : 0);
}
