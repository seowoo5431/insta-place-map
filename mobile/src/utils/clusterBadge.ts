/**
 * 클러스터 배지(쏙핀 스타일)의 크기·글자 크기·색.
 *
 * 2026-12-14 개편: 쏙핀 참고 이미지(`downloads/ssokpin-refs/s2.png`)처럼 **묶인 실제 개수**를
 * 회색 원 안 흰 숫자로 보여 준다(예전에는 `+3` 처럼 숨은 개수만 셌다).
 *
 * 배지는 두 조각으로 그린다.
 * - 원(그림): `scripts/render_cluster_badges.py` 가 굽는다(낮·밤 두 장). 마커 `image` 로 넘긴다.
 * - 숫자(네이티브 캡션): 지도 SDK 가 글자로 그린다. iOS 는 마커 자식 View 를 삽입 순간 한 번만
 *   캡처해 Text 를 놓치므로(`PlaceMap` 의 `ROUTE_BADGES` 주석), 숫자를 View 에 두지 않는다.
 *   그래서 개수마다 PNG 를 만들 필요도 없다.
 *
 * react-native 를 쓰지 않는 순수 숫자·문자 파일이라 node 테스트가 그대로 검사한다.
 */

/** 원 지름(pt). 쏙핀 배지와 같은 정도로, 지도 위에서 손가락으로 누를 만한 크기. */
export const CLUSTER_BADGE_SIZE = 40;
/** 마커 상자(pt). 원(40) + 그림자 여백. SDK 는 상자에 그림을 맞춰 그린다. */
export const CLUSTER_BADGE_BOX = 48;

/** 낮·밤 배지 색. `scripts/render_cluster_badges.py` 의 값과 같아야 한다. */
export const CLUSTER_BADGE_COLORS = {
  /** 낮: 웜 그레이 원 · 흰 링 · 흰 숫자(지도 위에서 또렷하게 — 언슬롭 2차 지도 팔레트). */
  light: { fill: '#6E6559', ring: '#FFFFFF', text: '#FFFFFF' },
  /** 밤: 웜 페이퍼 원 · 어두운 링 · 어두운 숫자(밤 지도에서도 경계가 보인다). */
  dark: { fill: '#B5AC9E', ring: '#1C1A18', text: '#1C1A18' },
} as const;

/**
 * 배지 안 숫자 크기(pt) — 자릿수가 늘면 한 단계 줄여 원 안에 균형 있게 넣는다.
 *
 * 원 지름(40)은 개수와 상관없이 같게 둔다. 쏙핀도 `2`·`12` 모두 같은 크기 원이다.
 */
export function clusterBadgeFontSize(count: number): number {
  const digits = String(clusterBadgeCount(count)).length;
  if (digits <= 2) return 13;
  if (digits === 3) return 11;
  return 10;
}

/**
 * 배지에 쓰는 개수(반올림, 최소 2). `mapCluster.clusterLabel` 과 같은 값을 만든다
 * (배지 글자와 크기가 어긋나지 않게 한 곳에서 계산한다).
 */
export function clusterBadgeCount(count: number): number {
  if (!Number.isFinite(count)) return 2;
  return Math.max(2, Math.round(count));
}
