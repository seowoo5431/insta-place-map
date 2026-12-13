/**
 * 지도 카메라 → 화면 뷰포트 변환·비교(순수 함수).
 *
 * 2026-12-14 개편에서 두 가지를 고정한다.
 *
 * 1. **SDK 카메라 이벤트의 `region` 은 남서쪽 모서리**다(`Region` 문서: latitude=남서쪽 위도,
 *    deltas=폭). 화면 코드의 `viewport` 는 중심 좌표 + 폭을 쓰므로, 이벤트를 받을 때
 *    `viewportFromRegion` 으로 중심으로 옮긴다. 예전에는 남서쪽 값을 그대로 중심으로 넣어
 *    클러스터가 반 화면 어긋난 범위에서 계산됐고, '이 지역 재검색' 영역도 밀려 있었다.
 * 2. **핀치 줌 중에도 즉시 반응**해야 한다. 지도는 손을 떼기 전에도 카메라 변경을 여러 번
 *    보내므로, 그때마다 뷰포트를 갱신하면 클러스터·핀 단계가 손가락을 따라 바뀐다. 다만
 *    매 프레임 리렌더하면 버벅이므로 `viewportChanged` 로 **의미 있는 변화만** 통과시키고
 *    화면 코드가 `CAMERA_LIVE_MS` 간격으로 스로틀한다.
 */

export interface MapViewport {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** 줌·이동 중 뷰포트를 다시 계산하는 최소 간격(ms). 10회/초 — 눈에 즉시 따라오고 렌더는 가볍다. */
export const CAMERA_LIVE_MS = 100;
/** 줌 변화로 볼 최소 비율(2%): 0.02 이면 log2 차이 0.03. 이보다 작으면 같은 단계로 본다. */
export const CAMERA_LIVE_ZOOM_RATIO = 0.02;
/** 중심 이동으로 볼 최소 거리(px). 손가락이 이보다 덜 움직였으면 다시 그리지 않는다. */
export const CAMERA_LIVE_MIN_SHIFT_PX = 3;

/**
 * SDK 가 준 `region`(남서쪽 모서리 + 폭)을 화면 뷰포트(중심 + 폭)로 옮긴다.
 * 값이 하나라도 비정상이면 null(뷰포트를 건드리지 않는다).
 */
export function viewportFromRegion(region: {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}): MapViewport | null {
  const { latitude, longitude, latitudeDelta, longitudeDelta } = region;
  if (![latitude, longitude, latitudeDelta, longitudeDelta].every((value) => Number.isFinite(value))) return null;
  if (!(latitudeDelta > 0) || !(longitudeDelta > 0)) return null;
  return {
    latitude: latitude + latitudeDelta / 2,
    longitude: longitude + longitudeDelta / 2,
    latitudeDelta,
    longitudeDelta,
  };
}

/**
 * 새 뷰포트가 지금 뷰포트와 **눈에 띄게** 다른가.
 *
 * - 줌(폭)이 `CAMERA_LIVE_ZOOM_RATIO`(2%) 이상 바뀌었거나,
 * - 중심이 화면에서 `CAMERA_LIVE_MIN_SHIFT_PX`(3px) 이상 움직였거나,
 * - 폭을 모르면(0 이하) 값이 다르기만 하면 바뀐 것으로 본다.
 *
 * `screen` 을 모르면 중심 이동을 폭의 1%로 본다(390px 화면에서 약 4px).
 */
export function viewportChanged(
  current: MapViewport,
  next: MapViewport,
  options: { screen?: { width: number; height: number } | null } = {},
): boolean {
  if (![next.latitude, next.longitude, next.latitudeDelta, next.longitudeDelta].every((value) => Number.isFinite(value))) {
    return false;
  }
  if (!(current.latitudeDelta > 0) || !(current.longitudeDelta > 0)) return true;

  const zoomRatio = next.latitudeDelta / current.latitudeDelta;
  if (!(zoomRatio > 0)) return true;
  if (Math.abs(Math.log2(zoomRatio)) >= Math.log2(1 + CAMERA_LIVE_ZOOM_RATIO)) return true;

  const { screen } = options;
  const width = screen && screen.width > 0 ? screen.width : 0;
  const height = screen && screen.height > 0 ? screen.height : 0;
  const dx = width > 0
    ? (Math.abs(next.longitude - current.longitude) / current.longitudeDelta) * width
    : Math.abs(next.longitude - current.longitude) / current.longitudeDelta * 390;
  const dy = height > 0
    ? (Math.abs(next.latitude - current.latitude) / current.latitudeDelta) * height
    : Math.abs(next.latitude - current.latitude) / current.latitudeDelta * 844;
  return Math.hypot(dx, dy) >= CAMERA_LIVE_MIN_SHIFT_PX;
}
