/**
 * 폴더 보드(핀터레스트형 2열 카드) 도우미.
 *
 * 폴더 목록 API는 폴더마다 `items`(최대 3곳)에 각 장소의 `photos`를 함께 준다.
 * 카드 위쪽 콜라주는 장소당 첫 사진을 하나씩 모아 최대 3장을 쓰고, 모자라면
 * 같은 장소의 다른 사진으로 채운다. 사진이 하나도 없으면 색감 블록으로 대신한다.
 */

import type { PlacePhoto } from '../api/types';
import { PHOTO_LIST_WIDTH, photoUri } from './photos';

export type CollageLayout = 'empty' | 'single' | 'duo' | 'trio';

export const FOLDER_COLLAGE_LIMIT = 3;

/** 콜라주 틀: 0장 색감 블록 · 1장 크게 · 2장 나란히 · 3장 큰 사진 + 작은 두 장. */
export function collageLayout(count: number): CollageLayout {
  if (!Number.isFinite(count) || count <= 0) return 'empty';
  if (count === 1) return 'single';
  if (count === 2) return 'duo';
  return 'trio';
}

interface FolderPhotoItem {
  photos?: Pick<PlacePhoto, 'url'>[] | null;
}

/**
 * 폴더 카드 콜라주 사진 주소. 장소마다 첫 사진을 먼저 쓰고, 3장이 안 되면
 * 같은 장소의 두 번째 사진으로 채운다. 서버 주소가 비어 있으면 상대 주소를 그대로 돌려준다.
 */
export function folderCollagePhotos(
  items: FolderPhotoItem[] | null | undefined,
  baseUrl = '',
  limit: number = FOLDER_COLLAGE_LIMIT,
): string[] {
  const max = Math.max(0, Math.min(FOLDER_COLLAGE_LIMIT, Math.floor(limit)));
  const firstPass: Pick<PlacePhoto, 'url'>[] = [];
  const rest: Pick<PlacePhoto, 'url'>[] = [];
  for (const item of items ?? []) {
    const photos = item.photos ?? [];
    photos.forEach((photo, index) => {
      if (index === 0) firstPass.push(photo);
      else rest.push(photo);
    });
  }
  return [...firstPass, ...rest].slice(0, max).map((photo) =>
    baseUrl ? photoUri(baseUrl, photo, { width: PHOTO_LIST_WIDTH }) : photo.url,
  );
}

/** flexWrap 없이 두 열로 나눠 핀터레스트처럼 높이가 다른 카드를 쌓는다. */
export function splitBoardColumns<T>(items: T[]): [T[], T[]] {
  const left: T[] = [];
  const right: T[] = [];
  items.forEach((item, index) => (index % 2 === 0 ? left : right).push(item));
  return [left, right];
}

/** 카드 사진 영역의 세로/가로 비율. 두 열이 서로 다른 높이로 흘러 보드처럼 보이게 한다. */
export function collageAspect(index: number): number {
  const variants = [1, 1.16, 1.06, 0.94];
  return variants[index % variants.length] as number;
}
