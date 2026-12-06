/** 사진·한줄 메모 화면 도우미(핀맵 보완). 순수 함수만 두어 테스트로 고정한다. */

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { MAX_PHOTOS_PER_PLACE } from '../services/photoPicker';

/** 카드·핀 썸네일 폭(px). 44px 카드도 레티나 2~3배까지 감당한다. */
export const PHOTO_THUMB_WIDTH = 200;
/** 미리보기 카드·공유 목록 사진 폭(px). 상세·사진 보기는 원본. */
export const PHOTO_CARD_WIDTH = 400;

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
