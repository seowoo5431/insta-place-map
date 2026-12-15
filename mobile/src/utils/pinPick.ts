/**
 * 가운데 핀('지도에서 지점 골라 저장')과 상태 필터 칩의 순수 부분(2026-12-15).
 *
 * 서우 님이 실기기(1220)에서 세 가지를 제보했다.
 * 1) 지도 도구의 '지점 골라 저장'을 눌러도 화면에 아무 변화가 없어 눌렸는지 알 수 없었고,
 *    지도 빈 곳을 눌러야만 저장 시트가 열렸다(가게 이름표를 누르면 그 가게 카드가 열렸다).
 * 2) 장소 검색창이 반투명이라 뒤 지도 색이 비쳐 위아래로 갈라져 보였다.
 * 3) '안 간 곳'·'다녀온' 칩을 다시 눌러도 풀리지 않았다(전체로 돌아갈 수 없었다).
 *
 * 여기서는 react-native 없이 검사할 수 있는 조각(안내 문구·좌표 판정·이름 다듬기·사진 업로드
 * 집계)만 둔다. 화면은 이 조각을 그대로 쓴다.
 */

import type { PlacePhoto } from '../api/types';
import type { PickedPhoto } from '../services/photoPicker';

/** 지점 고르기를 켜면 지도 위에 바로 뜨는 안내. 버튼이 눌렸다는 것이 한눈에 보이게 한다. */
export const PICK_POINT_BANNER = {
  title: '지도에서 저장할 곳을 눌러 주세요',
  hint: '빈 곳도, 가게 이름표도 그 자리 그대로 담겨요',
  cancel: '취소',
} as const;

/** 장소 이름 한 칸의 최대 길이(저장 시 칸과 같다). */
export const PIN_NAME_MAX = 60;

export interface PinPickTarget {
  latitude: number;
  longitude: number;
  /** 이름표(가게·건물)를 눌렀으면 그 이름, 빈 곳이면 `null`. */
  name: string | null;
}

/** 이름표 이름·캡션을 저장 칸에 넣을 수 있는 한 줄로 다듬는다(줄바꿈·겹공백 정리). */
export function pinInitialName(value?: string | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, PIN_NAME_MAX);
}

/**
 * 지도에서 누른 지점을 저장할 좌표로 바꾼다.
 * 빈 곳(`caption` 없음)이면 이름은 비고, 좌표가 숫자가 아니면 `null`(시트를 열지 않는다).
 */
export function pinPickTarget(
  point?: { latitude?: number | null; longitude?: number | null; caption?: string | null } | null,
): PinPickTarget | null {
  if (!point) return null;
  const { latitude, longitude } = point;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude, name: pinInitialName(point.caption) || null };
}

/** 상태 칩은 `utils/filterChips` 가 단일 선택·클릭 취소로 처리한다. */
export interface PinPhotoUploadResult {
  /** 마지막으로 성공한 업로드가 돌려준 사진 목록(실패가 섞여도 이어서 쓴다). */
  photos: PlacePhoto[];
  uploaded: number;
  failed: number;
}

/**
 * 시트에서 고른 사진을 방금 만든 장소에 차례로 붙인다.
 * 한 장이 실패해도 나머지는 계속 올린다 — 장소 저장 자체는 이미 끝났기 때문이다.
 */
export async function uploadPickedPhotos(
  picked: PickedPhoto[],
  upload: (photo: PickedPhoto) => Promise<PlacePhoto[]>,
): Promise<PinPhotoUploadResult> {
  let photos: PlacePhoto[] = [];
  let uploaded = 0;
  let failed = 0;
  for (const photo of picked) {
    try {
      photos = await upload(photo);
      uploaded += 1;
    } catch {
      failed += 1;
    }
  }
  return { photos, uploaded, failed };
}

/** 장소는 담았지만 사진을 못 올렸을 때 알릴 한 줄. 다 올렸으면 `null`(조용히 닫는다). */
export function pinPhotoNotice(failed: number, uploaded: number): string | null {
  if (failed <= 0) return null;
  if (uploaded > 0) return `사진 ${failed}장은 올리지 못했어요. 장소는 담았어요.`;
  return '사진은 올리지 못했어요. 장소는 담았어요.';
}
