/**
 * 현재 위치 한 번 받기(피드맵의 "가까운 순").
 *
 * - 앱이 위치 권한을 물어보고, 거부하면 `null`(화면은 지도 중심 좌표로 대신 정렬한다).
 * - 좌표는 **정렬에만** 쓴다. 서버에 보내는 것은 `GET /api/places?sort=near&lat&lng`의 계산용이고,
 *   서버는 그 값을 저장하지 않는다(근처 알림과 같은 원칙).
 * - 네이티브 모듈은 테스트에서 부르지 않도록 늦게 require 한다.
 */

export interface CurrentLocation {
  lat: number;
  lng: number;
}

interface LocationModule {
  requestForegroundPermissionsAsync(): Promise<{ status?: string; granted: boolean }>;
  getLastKnownPositionAsync(): Promise<{ coords: { latitude: number; longitude: number } } | null>;
  getCurrentPositionAsync(options?: Record<string, unknown>): Promise<{ coords: { latitude: number; longitude: number } }>;
}

export type LocationPermission = 'granted' | 'denied' | 'unavailable';

export interface LocationResult {
  location: CurrentLocation | null;
  permission: LocationPermission;
}

function toCurrentLocation(position: { coords: { latitude: number; longitude: number } } | null): CurrentLocation | null {
  if (!position || typeof position.coords?.latitude !== 'number') return null;
  const { latitude, longitude } = position.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { lat: latitude, lng: longitude };
}

/** 권한을 묻고 현재 위치를 한 번 받는다. 실패는 던지지 않고 `permission`으로 알린다. */
export async function getCurrentLocation(module?: LocationModule): Promise<LocationResult> {
  let locationModule: LocationModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    locationModule = module ?? (require('expo-location') as LocationModule);
  } catch {
    return { location: null, permission: 'unavailable' };
  }

  try {
    const permission = await locationModule.requestForegroundPermissionsAsync();
    if (!permission.granted) return { location: null, permission: 'denied' };
  } catch {
    return { location: null, permission: 'unavailable' };
  }

  // 마지막으로 알던 위치가 있으면 먼저 쓴다(실내에서 GPS를 기다리지 않게).
  try {
    const last = toCurrentLocation(await locationModule.getLastKnownPositionAsync());
    if (last) return { location: last, permission: 'granted' };
  } catch {
    // 무시: 최신 위치로 다시 시도한다.
  }

  try {
    const fresh = toCurrentLocation(
      await locationModule.getCurrentPositionAsync({ accuracy: 3, mayShowUserSettingsDialog: true }),
    );
    return { location: fresh, permission: fresh ? 'granted' : 'unavailable' };
  } catch {
    return { location: null, permission: 'unavailable' };
  }
}
