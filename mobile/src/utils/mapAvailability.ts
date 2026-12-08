/** 지도 키가 없는 Android에서 네이티브 MapView를 열지 않도록 모든 화면이 같은 판단을 쓴다. */
export function canUseNativeMap(platform: string, googleMapsApiKey?: unknown): boolean {
  return platform === 'ios' ||
    (platform === 'android' && typeof googleMapsApiKey === 'string' && googleMapsApiKey.trim().length > 0);
}

export const MAP_SETUP_NOTICE =
  'Android 지도가 아직 연결되지 않았어요. Google Maps 키를 설정한 새 앱 빌드가 필요해요. 장소 검색과 저장은 계속 사용할 수 있어요.';

export function hasUsableCoordinates<T extends { lat: unknown; lng: unknown }>(
  point: T,
): point is T & { lat: number; lng: number } {
  return typeof point.lat === 'number' && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    typeof point.lng === 'number' && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}
