/** 사진·한줄 메모 화면 도우미(핀맵 보완). 순수 함수만 두어 테스트로 고정한다. */

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';
import { MAX_PHOTOS_PER_PLACE } from '../services/photoPicker';

/** 목록·카드(피드)의 사진 폭(px). 화면에 44~120px 로 그려져도 레티나 2~3배를 감당한다. */
export const PHOTO_LIST_WIDTH = 300;
/** 상세 시트·크게 보기의 사진 폭(px). 화면 폭을 꽉 채우므로 800px 이상으로 받는다. */
export const PHOTO_DETAIL_WIDTH = 900;

/**
 * 서버가 준 상대 주소(`/api/photos/…`)를 기기에서 열 수 있는 절대 주소로 만든다.
 *
 * `width` 를 주면 서버 썸네일(`?w=`)을 붙인다. 폭을 받는 곳은 우리 사진(`/api/photos/`)과
 * 매장 사진 프록시(`/venue-photos/{token}/image`)뿐이다 — 인스타 CDN 주소에 쿼리를 붙이면
 * 서명이 깨지거나 다른 사진이 온다.
 */
export function photoUri(
  baseUrl: string,
  photo: Pick<PlacePhoto, 'url'>,
  options: { width?: number } = {},
): string {
  if (/^https?:\/\//i.test(photo.url)) return photo.url;
  const base = baseUrl.replace(/\/+$/, '');
  const absolute = `${base}${photo.url.startsWith('/') ? '' : '/'}${photo.url}`;
  const width = options.width;
  if (!width || !absolute.includes('/api/photos/')) return absolute;
  return `${absolute}${absolute.includes('?') ? '&' : '?'}w=${Math.round(width)}`;
}

/**
 * 매장(구글) 사진 주소. 서버가 주는 `venue_photo_path` 는 사람이 보는 HTML 위젯 주소라
 * 그대로 이미지로 그리면 깨진다 — 이미지 바이트를 주는 `/image` 를 붙이고 폭을 넘긴다.
 */
export function venuePhotoUri(baseUrl: string, path: string, width?: number): string {
  const base = baseUrl.replace(/\/+$/, '');
  const clean = path.replace(/\/+$/, '');
  const absolute = `${base}${clean.startsWith('/') ? '' : '/'}${clean}`;
  const image = /\/image$/.test(absolute) ? absolute : `${absolute}/image`;
  return width ? `${image}${image.includes('?') ? '&' : '?'}w=${Math.round(width)}` : image;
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

/** 카드·상세에 그릴 사진 한 장과 출처 표시. 구글 사진은 `credit: 'google'`(출처 표기 필요). */
export interface LeadPhoto {
  uri: string;
  credit: 'google' | null;
}

/**
 * 대표 사진 후보를 우선순위대로 만든다.
 *
 * 1) 직접 올린 사진(내 기록) 2) 인스타·유튜브 게시물 썸네일 3) 서버가 상호·주소로 확인해 둔
 * 구글 매장 사진. 게시물 썸네일은 외부 CDN 주소라 만료될 수 있어, 화면은 앞 후보가 실패하면
 * 다음 후보로 넘어간다(`leadPhoto`는 첫 후보).
 */
export function leadPhotoCandidates(
  baseUrl: string,
  photos: Pick<PlacePhoto, 'url'>[] | undefined | null,
  sourcePhotoUrl: string | null | undefined,
  venuePhotoPath: string | null | undefined,
  options: { width?: number } = {},
): LeadPhoto[] {
  if (!baseUrl) return [];
  const candidates: LeadPhoto[] = [];
  const own = primaryPhoto(photos);
  if (own) candidates.push({ uri: photoUri(baseUrl, own, options), credit: null });
  const source = (sourcePhotoUrl || '').trim();
  if (/^https:\/\//i.test(source)) candidates.push({ uri: source, credit: null });
  if (venuePhotoPath) candidates.push({ uri: venuePhotoUri(baseUrl, venuePhotoPath, options.width), credit: 'google' });
  return candidates;
}

export function leadPhoto(
  baseUrl: string,
  photos: Pick<PlacePhoto, 'url'>[] | undefined | null,
  sourcePhotoUrl: string | null | undefined,
  venuePhotoPath: string | null | undefined,
  options: { width?: number } = {},
): LeadPhoto | null {
  return leadPhotoCandidates(baseUrl, photos, sourcePhotoUrl, venuePhotoPath, options)[0] ?? null;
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
