/**
 * 지도 핀의 표시 단계(줌에 따라 점 → 아이콘 → 사진).
 *
 * - 멀리서(넓게) 보면 핀이 많아 지저분해지므로 **폴더 색 점**만 남긴다.
 * - 중간 줌에서는 지금처럼 카테고리 아이콘 핀.
 * - 일정 줌보다 더 확대하면 대표 사진이 있는 곳은 **둥근 사진 썸네일(포토 핀)** 로 바뀐다.
 *
 * 기준값은 지도의 세로 범위(`latitudeDelta`, 도)다. 값이 작을수록 확대된 상태다.
 * 화면·마커와 분리한 순수 함수라 node 테스트로 고정한다.
 */

export type PinDisplay = 'dot' | 'icon' | 'photo';

/**
 * 이 값보다 넓게 보면(더 큰 delta) 색 점만 그린다. 도시 전체(가로 5km 안팎)가 한눈에 들어오는 정도.
 *
 * 2026-12-14 쏙핀 개편: 클러스터 배지가 개수를 대신하는 넓은 줌에서는 점만 남겨 지도를 비운다.
 * 경계를 0.045 → 0.05 로 조금 넓혀, 동네가 다 보이는 줌에서 아이콘 핀이 먼저 나타나게 했다.
 */
export const PIN_DOT_MIN_DELTA = 0.05;
/**
 * 이 값보다 확대되면(더 작은 delta) 사진이 있는 핀을 사진 썸네일로 그린다. 핀을 눌러 당긴 뒤의 줌.
 * 중간(아이콘) 구간이 0.05~0.021 로 넓어 28px 아이콘이 겹치지 않고, 그 아래에서 사진 핀(34px)이
 * 한곳씩 읽힌다(클러스터링이 꺼지는 `CLUSTER_MIN_DELTA` 0.007 보다 위라 묶음 배지와 함께 보인다).
 */
export const PIN_PHOTO_MAX_DELTA = 0.021;
/** 한 화면에서 사진을 그리는 핀의 최대 개수. 넘는 핀은 아이콘 핀으로 남겨 스크롤·메모리를 지킨다. */
export const PHOTO_PIN_LIMIT = 48;

/** 줌(세로 범위)과 사진 유무로 핀 표시 방식을 정한다. */
export function pinDisplayFor(latitudeDelta: number, hasPhoto: boolean): PinDisplay {
  if (!Number.isFinite(latitudeDelta) || latitudeDelta <= 0) return hasPhoto ? 'photo' : 'icon';
  if (latitudeDelta <= PIN_PHOTO_MAX_DELTA) return hasPhoto ? 'photo' : 'icon';
  if (latitudeDelta >= PIN_DOT_MIN_DELTA) return 'dot';
  return 'icon';
}

/** 사진 핀으로 그릴 장소 id 집합(위에서부터 최대 `limit`곳). 나머지는 아이콘 핀으로 둔다. */
export function photoPinIds<T extends { id: string; photos?: { url: string }[] | null }>(
  places: T[],
  limit: number = PHOTO_PIN_LIMIT,
): Set<string> {
  const ids = new Set<string>();
  const capped = Math.max(0, Math.floor(limit));
  for (const place of places) {
    if (ids.size >= capped) break;
    if (place.photos?.length) ids.add(place.id);
  }
  return ids;
}
