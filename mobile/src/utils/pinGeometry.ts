/**
 * 지도 핀의 크기·여백 수치(2026-12-12 "핀 모양도 깔끔하게" 개편).
 *
 * 예전 핀은 머리(동그라미) 아래에 작은 삼각형 꼬리를 따로 얹고, 다녀온 곳 체크 배지를
 * 오른쪽 위로 삐죽 내밀어 핀 비율이 어수선했다. 이제 핀은 **꼬리 없는 동그라미** 하나이고,
 * 좌표는 그 동그라미의 **아래 끝**에 붙는다(`PIN_ANCHOR`). 크기·테두리·배지는 모두
 * 이 파일의 숫자 하나에서 나오므로, 화면(네이티브 지도)과 도식 지도가 어긋나지 않는다.
 *
 * 지도 SDK 마커는 뷰를 그림으로 구워(`width`×`height`) 붙이기 때문에, 그 단계에서 가장 큰
 * 핀(선택된 핀)까지 잘리지 않도록 스냅숏 상자를 `PIN_MARKER_BOX` 로 잡아 둔다.
 * react-native 를 쓰지 않는 순수 숫자 파일이라 node 테스트가 그대로 검사한다.
 */

export type PinShape = 'dot' | 'icon' | 'photo';

/** 머리 지름(px). `active` 는 지도에서 선택된 핀. */
export const PIN_DIAMETERS: Record<PinShape, { base: number; active: number }> = {
  // 줌 아웃 — 꼬리·아이콘·배지 없이 작은 색 점 하나만 남긴다.
  dot: { base: 14, active: 20 },
  // 기본 — 카테고리 색 원 + 흰 아이콘.
  icon: { base: 28, active: 34 },
  // 포토 핀 — 대표 사진을 원형으로.
  photo: { base: 34, active: 40 },
};

/** 흰 테두리 두께(px). 지도 위에서 핀이 배경과 섞이지 않게 하는 얇은 링. */
export const PIN_RING: Record<PinShape, number> = { dot: 2, icon: 2.5, photo: 2.5 };
/** 선택된 핀의 흰 테두리 — 한 단계 두껍게 해서 떠 보이게 한다. */
export const PIN_RING_ACTIVE = 3;

/**
 * 지도 SDK 마커 스냅숏 상자(px, 정사각). 그 단계에서 가장 큰 핀 크기와 같다.
 * 핀은 이 상자의 **아래 가운데**에 붙으므로, 상자를 키우면 좌표에서 핀이 떠 보인다.
 */
export const PIN_MARKER_BOX: Record<PinShape, number> = { dot: 20, icon: 34, photo: 40 };

/** 이름표(캡슐) 높이 — 11px/14px 한 줄 + 위아래 여백 2px. */
export const PIN_LABEL_HEIGHT = 18;
/** 이름표와 머리 사이 간격(px). */
export const PIN_LABEL_GAP = 4;
/**
 * 이름표까지 붙인 핀의 전체 높이(px). 도식 지도는 이 값만큼 위로 당겨
 * 머리의 아래 끝을 좌표에 맞춘다(이름표가 있든 없든 머리 아래 끝은 같다).
 */
export const PIN_WITH_LABEL_HEIGHT = PIN_LABEL_HEIGHT + PIN_LABEL_GAP + PIN_MARKER_BOX.photo;

/** 지도 SDK 마커의 기준점 — 핀(동그라미)의 아래 끝이 좌표를 가리킨다. */
export const PIN_ANCHOR = { x: 0.5, y: 1 } as const;

/** 다녀온 곳 체크 배지 지름(px). 점 모드(줌 아웃)에서는 그리지 않는다(0). */
export function pinVisitedBadge(mode: PinShape, active: boolean): number {
  if (mode === 'dot') return 0;
  if (mode === 'photo') return active ? 15 : 14;
  return active ? 13 : 12;
}

/** 그 단계·선택 상태의 머리 지름. */
export function pinDiameter(mode: PinShape, active: boolean): number {
  const size = PIN_DIAMETERS[mode];
  return active ? size.active : size.base;
}

/** 그 단계·선택 상태의 흰 테두리 두께. */
export function pinRing(mode: PinShape, active: boolean): number {
  return active ? PIN_RING_ACTIVE : PIN_RING[mode];
}

/** 지도 SDK 마커 스냅숏 크기(정사각). */
export function pinMarkerSize(mode: PinShape): { width: number; height: number } {
  const box = PIN_MARKER_BOX[mode];
  return { width: box, height: box };
}

/** 핀 안에 넣는 아이콘 크기(px). 작은 핀일수록 같이 줄인다. */
export function pinGlyphSize(mode: PinShape, active: boolean): number {
  if (mode === 'dot') return active ? 11 : 0;
  if (mode === 'photo') return 0;
  return active ? 15 : 13;
}
