/** 사진·한줄 메모 화면 도우미(핀맵 보완). 순수 함수만 두어 테스트로 고정한다. */

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { MAX_PHOTOS_PER_PLACE } from '../services/photoPicker';

/**
 * 목록·카드(피드)·공유 목록의 사진 폭(px).
 * 화면에 44~120px 로 그려져도 레티나 2~3배를 감당하고, 원본(수백 KB) 대신 수십 KB로 내려온다.
 */
export const PHOTO_LIST_WIDTH = 300;
/** 지도 핀의 아주 작은 사진(30~34px). 핀이 수십 개 그려지는 화면이라 목록보다 조금 작게 받는다. */
export const PHOTO_PIN_WIDTH = 200;
/**
 * 상세 시트·사진 크게 보기(px).
 * 화면 폭을 꽉 채우므로 800px 이상으로 받는다 — 원본을 그대로 받으면 느리고 데이터도 크다.
 */
export const PHOTO_DETAIL_WIDTH = 900;

/**
 * 서버가 준 상대 주소(`/api/photos/…`)를 기기에서 열 수 있는 절대 주소로 만든다.
 *
 * `width` 를 주면 서버 썸네일(`?w=`)을 쓴다. 우리 사진(`/api/photos/`)에만 붙인다 —
 * 게시물 원본처럼 외부 CDN 주소에 쿼리를 붙이면 서명이 깨질 수 있다.
 */
export function photoUri(baseUrl: string, photo: Pick<PlacePhoto, 'url'>, options: { width?: number } = {}): string {
  const base = baseUrl.replace(/\/+$/, '');
  const absolute = /^https?:\/\//i.test(photo.url)
    ? photo.url
    : `${base}${photo.url.startsWith('/') ? '' : '/'}${photo.url}`;
  const width = options.width;
  if (!width || !absolute.includes('/api/photos/')) return absolute;
  return `${absolute}${absolute.includes('?') ? '&' : '?'}w=${Math.round(width)}`;
}

/** 아직 올리지 않은 사진의 미리보기 주소(data URI). */
export function pendingPhotoUri(photo: Pick<PickedPhoto, 'base64' | 'mime'>): string {
  return `data:${photo.mime};base64,${photo.base64}`;
}

/** 남은 사진 칸 수. 저장된 사진 + 아직 올리지 않은 사진을 함께 센다. */
export function remainingPhotoSlots(savedCount: number, pendingCount: number): number {
  return Math.max(0, MAX_PHOTOS_PER_PLACE - savedCount - pendingCount);
}

export function canAddPhoto(savedCount: number, pendingCount: number): boolean {
  return remainingPhotoSlots(savedCount, pendingCount) > 0;
}

/** 카드용 대표 사진(첫 장). 없으면 null. */
export function primaryPhoto<T extends Pick<PlacePhoto, 'url'>>(photos: T[] | undefined | null): T | null {
  return photos && photos.length > 0 ? (photos[0] ?? null) : null;
}

/**
 * 카드에 보여 줄 한줄 메모. 서버 `note`가 없으면 요약을 한 줄로 줄여 대신 쓴다.
 * (목록에서 "왜 저장했는지"가 바로 보이게 하는 것이 목적이다.)
 */
export function cardMemo(note: string | null | undefined, summary: string | null | undefined): string | null {
  const trimmed = (note || '').trim();
  if (trimmed) return trimmed;
  const fallback = (summary || '').trim();
  return fallback || null;
}
