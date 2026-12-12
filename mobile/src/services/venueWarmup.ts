/**
 * 저장 장소의 사진·메뉴·영업시간을 **미리 받아 두는** 백그라운드 큐(2026-12-13).
 *
 * 서우 님: "핀이나 가게 클릭했을때 0.001초만에 볼 수 있게".
 * 예전에는 핀을 누른 뒤에야 `/venue-photos`·`/venue-menu`·`/opening-hours` 를 불러
 * 사진·메뉴가 1~4초 늦게 떴다. 이제 저장 장소 목록이 로드되면(또는 새 장소가 담기면)
 * 조용히 미리 받아 `services/venueInfoCache` 에 담고, 사진 상위 5장은 `Image.prefetch` 로
 * 디스크 캐시까지 데워 둔다. 그러면 핀을 누르는 순간 네트워크를 기다리지 않는다.
 *
 * 서버 예절:
 * - 네이버 플레이스 조회는 한 사람당 분당 30회(`venue_naver`)다. 한 장소를 2.4초 간격으로
 *   처리해 분당 25곳 아래로 묶고(동시 2곳), 한도(429)에 걸리면 1분 쉬었다가 한 번만 더 한다.
 * - 한 장소의 사진 응답 하나로 서버가 메뉴·영업시간까지 같이 받아 담으므로(가게 캐시),
 *   세 요청을 함께 보내도 네이버를 세 번 긁지 않는다.
 * - 이미 담아 둔 구역은 다시 부르지 않는다(사진·메뉴 7일, 영업시간 12시간).
 */

import { Image } from 'expo-image';

import { ApiError, type ApiClient } from '../api/client';
import type { Place } from '../api/types';
import { venueGalleryUris } from '../utils/venuePhotoGallery';
import {
  fetchOpeningHours, fetchPlaceVenueMenu, fetchVenuePhotos, menuEligible, type VenuePhotoSet,
} from './venueInfo';
import { hasVenueInfo } from './venueInfoCache';

/** 사진은 카드와 같은 400px 로 받아 둔다(핀 카드·미리보기 카드가 쓰는 폭). */
const PREFETCH_PHOTO_WIDTH = 400;
/** 미리 데워 둘 사진 장수(서버 최대 6장, 화면은 5장까지). */
const PREFETCH_PHOTO_COUNT = 5;
/** 한 장소를 시작하는 최소 간격(ms) — 분당 25곳. */
const PLACE_GAP_MS = 2400;
/** 동시에 처리할 장소 수. */
const CONCURRENCY = 2;
/** 한도에 걸렸을 때 쉬는 시간. */
const RATE_LIMIT_PAUSE_MS = 60_000;
/** 한 번에 큐에 넣는 최대 장소 수. */
const MAX_QUEUE = 240;
/** 한 장소를 다시 시도하는 최대 횟수(한도에 걸린 경우). */
const MAX_ATTEMPTS = 2;

const queue: Place[] = [];
const queued = new Set<string>();
const attempts = new Map<string, number>();
let running = 0;
let lastStartAt = 0;
let pausedUntil = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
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

async function warmPlace(api: ApiClient, place: Place): Promise<void> {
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
  const limited = results.some((result) => result.status === 'rejected' && isRateLimited(result.reason));
  if (!limited) return;
  // 한도에 걸렸다면 잠깐 쉬고, 이 장소는 한 번만 다시 줄 세운다.
  pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
  const tried = (attempts.get(place.id) ?? 0) + 1;
  attempts.set(place.id, tried);
  if (tried < MAX_ATTEMPTS && !queued.has(place.id) && queue.length < MAX_QUEUE) {
    queue.push(place);
    queued.add(place.id);
  }
}

function pump(): void {
  if (!activeApi || timer) return;
  while (running < CONCURRENCY && queue.length) {
    const now = Date.now();
    const wait = Math.max(pausedUntil - now, lastStartAt + PLACE_GAP_MS - now, 0);
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, wait);
      return;
    }
    const place = queue.shift();
    if (!place) return;
    queued.delete(place.id);
    attempts.delete(place.id);
    if (alreadyWarm(place)) continue;
    const api = activeApi;
    lastStartAt = now;
    running += 1;
    void warmPlace(api, place).catch(() => undefined).finally(() => {
      running -= 1;
      pump();
    });
  }
  if (!queue.length && !running) {
    // 다 비었으면 다음 목록이 올 때까지 조용히 쉰다.
    activeApi = null;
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
  running = 0;
  lastStartAt = 0;
  pausedUntil = 0;
  activeApi = null;
  if (timer) clearTimeout(timer);
  timer = null;
}

/** 테스트용: 지금 큐에 남은 장소 수. */
export function venueWarmupPending(): number {
  return queue.length + running;
}
