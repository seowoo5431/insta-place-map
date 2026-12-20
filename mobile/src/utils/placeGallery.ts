/**
 * 핀을 눌렀을 때 카드에 보여 줄 사진 목록(2026-12-13).
 *
 * 서우 님: "사진도 한 장밖에 안 보임, 5장 볼 수 있게".
 * 예전 작은 카드는 `place.photos` 의 첫 장(없으면 빈 아이콘)만 그려서, 매장 사진이 서버에
 * 6장 있어도 한 장(또는 0장)만 보였다. 지금은 **내가 올린 사진 → 매장 사진(네이버·구글)**
 * 순서로 이어 붙여 최대 5장을 한 줄에 보여 준다(같은 주소는 한 번만).
 *
 * 주소 변환은 화면 폭에 맞춰 한다 — 목록·카드 사진은 `/api/photos/?w=`, 매장 사진은
 * `/venue-photos/{token}/image?w=`(서버가 그림 바이트를 준다). 그래야 HTML 위젯이 아니라
 * 그림이 온다.
 */

import type { PlacePhoto } from '../api/types';
import { PHOTO_LIST_WIDTH, photoUri } from './photos';
import { venueGalleryUris } from './venuePhotoGallery';

/** 작은 카드에 보여 줄 사진 장수(서우 님 "5장"). */
export const COMPACT_PHOTO_LIMIT = 5;
/**
 * 접힌 카드에서 스크롤 없이 한 번에 보여 줄 사진 칸 수(2026-12-20).
 *
 * 서우 님 "그리고 접은카드에서도 사진이 여러장보이게끔해줘". 예전에는 104px 사진을 가로
 * 스크롤 안에 넣어, 카드를 넘기는 좌우 스와이프(장소 이동)가 사진 스크롤을 가로챘고 나머지
 * 사진은 보이지 않았다. 이제 카드 폭을 꽉 채우는 칸으로 앞의 3장을 **함께** 보여 주고,
 * 나머지 장수는 마지막 칸의 `+N` 배지로 알린다(누르면 전체화면에서 나머지를 넘겨 본다).
 */
export const COMPACT_PHOTO_VISIBLE = 3;
/** 작은 카드에서 매장 사진을 받을 폭(px). 카드 사진 높이 96~100, 레티나 3배를 감당한다. */
export const COMPACT_PHOTO_WIDTH = 400;
/** 펼친 카드·상세 갤러리 장수(서버 매장 사진 상한과 같은 6장). */
export const PLACE_GALLERY_LIMIT = 6;

export interface PlaceGalleryInput {
  /** 내가 올린 사진(개인 사진). 앞에 둔다. */
  photos?: PlacePhoto[] | null;
  /** 서버가 준 매장 사진 주소(네이버 절대 주소·구글 서명 경로). */
  venueUrls?: string[] | null;
  /**
   * `venueUrls`와 같은 순서의 **카드용 400px 썸네일**(2026-12-13).
   * 네이버가 만들어 주는 작은 썸네일이 있으면 작은 카드는 이것을 쓴다(124KB → 70KB).
   * 없는 자리는 원래 주소로 그린다.
   */
  venueThumbs?: string[] | null;
  baseUrl: string;
  /** 내 사진을 받을 폭(px). */
  photoWidth?: number;
  /** 매장 사진을 받을 폭(px). */
  venueWidth?: number;
  limit?: number;
}

/** 카드·갤러리에 그릴 사진 주소(중복 없이, 최대 `limit` 장). */
export function placeGalleryUris({
  photos, venueUrls, venueThumbs, baseUrl, photoWidth = PHOTO_LIST_WIDTH, venueWidth = 400,
  limit = COMPACT_PHOTO_LIMIT,
}: PlaceGalleryInput): string[] {
  const uris: string[] = [];
  const seen = new Set<string>();
  const push = (uri: string) => {
    if (!uri || seen.has(uri) || uris.length >= limit) return;
    seen.add(uri);
    uris.push(uri);
  };
  for (const photo of photos ?? []) {
    if (photo?.url) push(photoUri(baseUrl, photo, { width: photoWidth }));
  }
  const urls = venueUrls ?? [];
  const thumbs = venueThumbs ?? [];
  urls.forEach((url, index) => {
    // 작은 카드(400px 이하)는 서버가 준 작은 썸네일이 있으면 그것을 쓴다.
    const preferred = venueWidth <= COMPACT_PHOTO_WIDTH && thumbs[index] ? thumbs[index] : url;
    const uri = venueGalleryUris([preferred], baseUrl, venueWidth)[0];
    if (uri) push(uri);
  });
  return uris;
}

/**
 * 접힌 카드 사진 줄: 앞의 `COMPACT_PHOTO_VISIBLE` 장은 그대로 보여 주고, 나머지는 `+N`으로 센다.
 * 전체 목록 자체는 `COMPACT_PHOTO_LIMIT`(5장)에서 자른다(사진 보기에서 이어 넘겨 본다).
 */
export function compactStripPhotos(uris: string[]): { visible: string[]; hidden: number; shots: string[] } {
  const shots = uris.slice(0, COMPACT_PHOTO_LIMIT);
  const visible = shots.slice(0, COMPACT_PHOTO_VISIBLE);
  return { visible, hidden: shots.length - visible.length, shots };
}
