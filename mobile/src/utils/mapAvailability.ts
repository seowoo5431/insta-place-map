/** 지도 SDK가 없는 기존 개발 APK에서도 도식 지도를 유지한다. */
export function canUseNativeMap(platform: string, configured: boolean, installed: boolean): boolean {
  return (platform === 'ios' || platform === 'android') && configured && installed;
}

export const MAP_SETUP_NOTICE =
  '네이버 지도가 아직 연결되지 않았어요. 지도 설정을 확인해 주세요. 장소 검색과 저장은 계속 사용할 수 있어요.';

export function hasUsableCoordinates<T extends { lat: unknown; lng: unknown }>(
  point: T,
): point is T & { lat: number; lng: number } {
  return typeof point.lat === 'number' && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    typeof point.lng === 'number' && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}
