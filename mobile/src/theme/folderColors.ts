import type { FolderColor } from '../api/types';

/**
 * 폴더 대표 색. 서버에는 이름만 저장하고(예: `rose`) 실제 색은 여기서 정한다.
 * 카테고리 핀 색과 구분되되 지도에서 눈에 띄는 톤으로 골랐다.
 */
export const FOLDER_COLOR_VALUES: Record<FolderColor, string> = {
  peanut: '#D98324',
  peach: '#F28C6B',
  rose: '#E45C82',
  lavender: '#8B6FD6',
  sky: '#3B9BE8',
  mint: '#1FAF8A',
  olive: '#7A9B2E',
  slate: '#5B6B7C',
};

export const FOLDER_COLOR_ORDER: FolderColor[] = [
  'peanut', 'peach', 'rose', 'lavender', 'sky', 'mint', 'olive', 'slate',
];

export const FOLDER_COLOR_LABELS: Record<FolderColor, string> = {
  peanut: '땅콩',
  peach: '복숭아',
  rose: '장미',
  lavender: '라벤더',
  sky: '하늘',
  mint: '민트',
  olive: '올리브',
  slate: '슬레이트',
};

/** 폴더 색 이름을 실제 색으로. 모르는 값·없음이면 `null`(카테고리 색을 쓴다). */
export function folderColorValue(color: string | null | undefined): string | null {
  if (!color) return null;
  return FOLDER_COLOR_VALUES[color as FolderColor] ?? null;
}
