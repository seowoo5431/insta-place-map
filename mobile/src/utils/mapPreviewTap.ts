/**
 * 지도 탭으로 미리보기 카드를 내리는 판단(2026-12-12).
 *
 * 서우 님: "지도 눌렀을때 카드가 안내려가는 오류가 있는거같아".
 *
 * 원인은 지도 탭이 두 갈래로 나뉘어 있던 데 있다.
 * - 빈 지도: `onTapMap` → `onPressBackground` (카드를 닫는다).
 * - 지도 위 이름표(건물·가게 이름, 그리고 **핀 이름표**): `onTapSymbol` → `openSymbol`.
 *   네이버 지도는 글자가 촘촘해서 핀 둘레를 조금만 눌러도 이름표 탭이 된다. 그때 앱은
 *   카드를 닫는 대신 **같은 장소의 카드를 다시 열어**, 화면에서는 카드가 그대로 있는 것처럼 보였다.
 *
 * 그래서 규칙을 하나로 모은다.
 * - 빈 지도 탭: 떠 있는 카드를 내린다(펼친 카드도 한 번에).
 * - 이름표 탭: 그 자리가 **지금 카드에 떠 있는 장소**면 내리고, 다른 곳이면 그 장소 카드를 연다.
 * - 드래그·줌은 탭이 아니므로 여기에 오지 않는다(지도를 옮기다 카드가 닫히지 않는다).
 */

export type MapTapKind = 'background' | 'symbol';

/** 지도 위 한 점(이름표는 이름까지, 핀·카드는 좌표만). */
export interface MapPoint {
  name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** 위도·경도 두 점 사이 거리(m). 값이 이상하면 `Infinity`(같은 곳으로 보지 않는다). */
export function metersBetween(a: MapPoint, b: MapPoint): number {
  const values = [a.latitude, a.longitude, b.latitude, b.longitude];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return Infinity;
  const [lat1, lng1, lat2, lng2] = values as [number, number, number, number];
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 이름을 비교용으로 다듬는다(공백·가운뎃점·괄호 안 지점 표기 차이를 줄인다). */
export function normalizePlaceName(name: string | null | undefined): string {
  return (name || '')
    .normalize('NFC')
    .replace(/\s+/g, '')
    .replace(/[()[\]]/g, '')
    .trim();
}

/**
 * 같은 장소로 볼지: 이름이 같고(다듬은 뒤) 좌표가 가깝다(기본 40m).
 * 이름이 비었거나 좌표가 없으면 같은 곳으로 보지 않는다(엉뚱한 카드를 닫지 않게).
 */
export function sameMapPlace(
  a: MapPoint | null | undefined,
  b: MapPoint | null | undefined,
  maxMeters = 40,
): boolean {
  if (!a || !b) return false;
  const left = normalizePlaceName(a.name);
  const right = normalizePlaceName(b.name);
  if (!left || !right || left !== right) return false;
  const distance = metersBetween(a, b);
  return Number.isFinite(distance) && distance <= maxMeters;
}

/**
 * 이 탭이 떠 있는 미리보기 카드를 내려야 하는가.
 * - `hasPreview` 가 false 면 내릴 카드가 없다.
 * - 빈 지도 탭은 언제나 내린다.
 * - 이름표 탭은 지금 카드의 장소일 때만 내린다(다른 곳은 그 장소 카드를 연다).
 */
export function shouldDismissPreview(
  kind: MapTapKind,
  state: { hasPreview: boolean; sameAsPreview: boolean },
): boolean {
  if (!state.hasPreview) return false;
  if (kind === 'background') return true;
  return state.sameAsPreview;
}


/** Start a fresh request for the currently displayed failed symbol, not for a closed or superseded card. */
export function retryFailedMapSymbol<T extends object>(
  selection: { tap: T; error?: string } | null,
  activeTap: T | null,
  closing: boolean,
): T | null {
  if (closing || !selection?.error || selection.tap !== activeTap) return null;
  return { ...selection.tap };
}
