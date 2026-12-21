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

/**
 * 나침반(Face) 추적 중 `onCameraIdle` 에서 뷰포트를 다시 커밋할 최소 중심 이동(px).
 *
 * Face 모드에서는 지도가 휴대폰 헤딩을 따라 회전한다. 회전하면 SDK 가 주는 `region` 은
 * 화면에 딱 맞는 축 정렬 bounding box 라서 중심은 그대로여도 `latitudeDelta`·`longitudeDelta`
 * 가 매번 바뀐다(2026-12-21 서우 님 실기기: "나침반키니까 앱이 뚝뚝끊기는데?").
 * 그래서 회전만으로 바뀐 delta 는 무시하고, 중심이 화면에서 이만큼(24px) 이상 움직였거나
 * 줌이 실제로 바뀐 경우에만 뷰포트를 다시 그린다.
 */
export const FACE_IDLE_MIN_SHIFT_PX = 24;
/** 나침반(Face) 추적 중 실제 줌 변경으로 볼 최소 줌 단계 차이. */
export const FACE_IDLE_MIN_ZOOM_DELTA = 0.25;
/** 나침반(Face) 추적 중 내 위치 점(JS 상태)을 다시 그릴 최소 이동 거리(m). */
export const FACE_LOCATION_STEP_M = 40;

export interface FaceIdleDecision {
  /** 이번 idle 에서 뷰포트를 다시 커밋할지. */
  commit: boolean;
  /** 중심이 기준(24px) 이상 움직였는지. */
  centerMoved: boolean;
  /** 줌이 기준(0.25단계) 이상 바뀌었는지. */
  zoomChanged: boolean;
}

/**
 * 나침반(Face) 모드의 `onCameraIdle` 에서 받은 새 region 을 커밋할지 판단한다.
 *
 * 회전으로 인한 `latitudeDelta`/`longitudeDelta` 변화는 보지 않는다. 중심 이동은 화면 px 로,
 * 줌 변화는 SDK 카메라의 `zoom` 값으로만 본다(회전은 bounding box delta 를 부풀리지만 zoom 은
 * 건드리지 않는다). 값이 비정상이면 커밋하지 않는다.
 */
export function faceIdleDecision(
  current: MapViewport,
  next: MapViewport,
  options: { screen?: { width: number; height: number } | null; zoom?: number | null; currentZoom?: number | null } = {},
): FaceIdleDecision {
  const none: FaceIdleDecision = { commit: false, centerMoved: false, zoomChanged: false };
  if (![next.latitude, next.longitude, next.latitudeDelta, next.longitudeDelta].every((value) => Number.isFinite(value))) {
    return none;
  }
  if (!(current.latitudeDelta > 0) || !(current.longitudeDelta > 0)) {
    return { commit: true, centerMoved: true, zoomChanged: true };
  }
  const { screen } = options;
  const width = screen && screen.width > 0 ? screen.width : 390;
  const height = screen && screen.height > 0 ? screen.height : 844;
  const dx = (Math.abs(next.longitude - current.longitude) / current.longitudeDelta) * width;
  const dy = (Math.abs(next.latitude - current.latitude) / current.latitudeDelta) * height;
  const centerMoved = Math.hypot(dx, dy) >= FACE_IDLE_MIN_SHIFT_PX;
  const zoom = options.zoom;
  const currentZoom = options.currentZoom;
  const zoomChanged =
    typeof zoom === 'number' &&
    Number.isFinite(zoom) &&
    typeof currentZoom === 'number' &&
    Number.isFinite(currentZoom) &&
    Math.abs(zoom - currentZoom) >= FACE_IDLE_MIN_ZOOM_DELTA;
  return { commit: centerMoved || zoomChanged, centerMoved, zoomChanged };
}

/**
 * 나침반(Face) 모드에서 중심만 움직였을 때 커밋할 뷰포트.
 *
 * 줌이 바뀌지 않았으면 회전으로 부풀려진 새 delta 대신 이전 delta(줌 표현)를 유지한다.
 * 그래야 걸어가는 동안 핀 단계(점·아이콘·사진)와 클러스터가 회전 때문에 바뀌지 않는다.
 */
export function faceIdleViewport(current: MapViewport, next: MapViewport, decision: FaceIdleDecision): MapViewport {
  if (decision.zoomChanged) return next;
  return {
    latitude: next.latitude,
    longitude: next.longitude,
    latitudeDelta: current.latitudeDelta,
    longitudeDelta: current.longitudeDelta,
  };
}

/**
 * JS 쪽 내 위치 점(`here`)을 새로 그릴지 판단한다.
 *
 * 나침반(Face) 추적 중에는 네이티브 SDK 가 현위치 점·카메라를 직접 따라 옮기므로,
 * JS 상태는 `FACE_LOCATION_STEP_M` 이상 실제로 움직였을 때만 갱신해 불필요한 리렌더를 줄인다.
 * 좌표가 그대로면 어느 모드에서든 다시 그리지 않는다.
 */
export function shouldUpdateHere(
  previous: { latitude: number; longitude: number } | null | undefined,
  next: { latitude: number; longitude: number },
  options: { face?: boolean } = {},
): boolean {
  if (!Number.isFinite(next.latitude) || !Number.isFinite(next.longitude)) return false;
  if (!previous) return true;
  const midLat = ((previous.latitude + next.latitude) / 2) * (Math.PI / 180);
  const dy = (previous.latitude - next.latitude) * 111_320;
  const dx = (previous.longitude - next.longitude) * 111_320 * Math.cos(midLat);
  const meters = Math.hypot(dx, dy);
  const step = options.face ? FACE_LOCATION_STEP_M : 0;
  return meters >= Math.max(step, 0.5);
}
