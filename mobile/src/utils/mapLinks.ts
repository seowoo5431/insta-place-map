/**
 * 카카오맵·네이버지도 길찾기 링크 (issue #13).
 *
 * 좌표·가게명으로 **앱 스킴**과 **웹 폴백** 주소를 함께 만든다. 앱이 깔려 있으면 앱을 열고,
 * 없으면 웹 지도로 넘긴다. 서버 `place.route_links`가 오면 그대로 써도 되고(좌표·이름이 같다),
 * 랭킹 카드처럼 서버 링크가 없는 장소는 `routeLinksFor()`로 만든다.
 *
 * 형식(지도 서비스 공개 문서):
 * - 카카오맵 앱 `kakaomap://route?ep={위도},{경도}&by=car` (이름 파라미터 없음)
 * - 카카오맵 웹 `https://map.kakao.com/link/to/{이름},{위도},{경도}`
 * - 네이버지도 앱 `nmap://route/public?dlat={위도}&dlng={경도}&dname={이름}&appname={앱}`
 *   (`nmap://`에는 `appname`이 필수다)
 * - 네이버지도 웹 `https://map.naver.com/p/directions/-/{경도},{위도},{이름},,/-/transit` (경도, 위도 순)
 */

import type { PlaceRouteLinks, RouteLink } from '../api/types';

/** 네이버지도 앱 스킴의 `appname`(iOS 번들 ID = Android 패키지명). */
export const NAVER_MAP_APP_NAME = 'com.seowoo.pinmap';

function pointOf(lat: number | null | undefined, lng: number | null | undefined): { lat: number; lng: number } | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/** 소수점 7자리까지, 불필요한 0은 뺀 좌표 문자열(서버 `map_links.py`와 같은 형식). */
function formatCoord(value: number): string {
  const fixed = value.toFixed(7);
  // `Number(...).toString()`은 1e-7처럼 지수 표기를 만들 수 있어 문자열에서 0만 다듬는다.
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

export function kakaoRouteLink(name: string | null | undefined, lat: number | null, lng: number | null): RouteLink | null {
  const point = pointOf(lat, lng);
  if (!point) return null;
  const coords = `${formatCoord(point.lat)},${formatCoord(point.lng)}`;
  const encodedName = encodeURIComponent((name ?? '').trim());
  return {
    provider: 'kakao',
    label: '카카오맵',
    app: `kakaomap://route?ep=${coords}&by=car`,
    web: encodedName
      ? `https://map.kakao.com/link/to/${encodedName},${coords}`
      : `https://map.kakao.com/link/map/${coords}`,
  };
}

export function naverRouteLink(name: string | null | undefined, lat: number | null, lng: number | null): RouteLink | null {
  const point = pointOf(lat, lng);
  if (!point) return null;
  const encodedName = encodeURIComponent((name ?? '').trim());
  const dname = encodedName ? `&dname=${encodedName}` : '';
  return {
    provider: 'naver',
    label: '네이버지도',
    app:
      `nmap://route/public?dlat=${formatCoord(point.lat)}&dlng=${formatCoord(point.lng)}${dname}` +
      `&appname=${encodeURIComponent(NAVER_MAP_APP_NAME)}`,
    // 네이버 웹 길찾기는 (경도, 위도) 순서다.
    web: `https://map.naver.com/p/directions/-/${formatCoord(point.lng)},${formatCoord(point.lat)}${
      encodedName ? `,${encodedName}` : ''
    },,/-/transit`,
  };
}

/** 장소 하나의 길찾기 링크. 좌표가 없으면 `null`(버튼을 숨긴다). */
export function routeLinksFor(place: { name: string; lat: number | null; lng: number | null }): PlaceRouteLinks | null {
  const kakao = kakaoRouteLink(place.name, place.lat, place.lng);
  const naver = naverRouteLink(place.name, place.lat, place.lng);
  if (!kakao || !naver) return null;
  return { kakao, naver };
}

/** `Linking`을 그대로 쓰지 않고 테스트에서 가짜 구현을 넣을 수 있게 최소 모양만 의존한다. */
export interface LinkOpener {
  canOpenURL(url: string): Promise<boolean>;
  openURL(url: string): Promise<unknown>;
}

/**
 * 앱 스킴을 먼저 시도하고, 앱이 없거나 열리지 않으면 웹 주소로 넘어간다.
 * 어디로 열렸는지(`'app' | 'web'`)를 돌려준다.
 */
export async function openRouteLink(link: RouteLink, opener: LinkOpener): Promise<'app' | 'web'> {
  let canOpen = false;
  try {
    canOpen = await opener.canOpenURL(link.app);
  } catch {
    canOpen = false; // iOS는 LSApplicationQueriesSchemes에 없는 스킴을 물으면 던질 수 있다.
  }
  if (canOpen) {
    try {
      await opener.openURL(link.app);
      return 'app';
    } catch {
      // 앱 실행 실패 → 아래 웹 폴백으로 넘어간다.
    }
  }
  await opener.openURL(link.web);
  return 'web';
}
