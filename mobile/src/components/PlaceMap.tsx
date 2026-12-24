import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import type { Camera, LocationTrackingMode, NaverMapViewRef } from '@mj-studio/react-native-naver-map';
import { naverBounds, useNaverMap, type MapRegion } from './useNaverMap';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';

import type { MapSymbolTap, Place, PlacePhoto } from '../api/types';
import { useTheme } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { folderColorValue, radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import {
  cullPins,
  clusterLabel,
  clusterPins,
  clusterZoomRegion,
  fitRegionToPoints,
  pinMarkerKey,
  type MapBounds,
  type MapScreenSize,
  type PinCluster,
  type PinPoint,
} from '../utils/mapCluster';
import { MapPin, PIN_ANCHOR, PIN_MARKER_BOX } from './MapPin';
import { MapSkeleton } from './MapSkeleton';
import { pinDisplayFor, photoPinIds, type PinDisplay } from '../utils/photoPins';
import { CLUSTER_BADGE_BOX, CLUSTER_BADGE_COLORS, clusterBadgeFontSize } from '../utils/clusterBadge';
import {
  CAMERA_LIVE_MS,
  faceIdleDecision,
  faceIdleViewport,
  shouldUpdateHere,
  viewportChanged,
  viewportFromRegion,
  type MapViewport,
} from '../utils/mapViewport';
import { pinMarkerSize } from '../utils/pinGeometry';
import { PHOTO_PIN_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import { PressableScale } from './PressableScale';
import { SchematicMap } from './SchematicMap';
import { hasUsableCoordinates, MAP_SETUP_NOTICE } from '../utils/mapAvailability';
import { mapContentPadding, shouldRecenterMyLocation } from '../utils/mapContentPadding';
import { confirmAction } from '../utils/confirmAction';
import { hapticLight } from '../services/haptics';
import { AppText as Text } from './AppText';

const SEOUL: MapRegion = {
  latitude: 37.5563,
  longitude: 126.97,
  latitudeDelta: 0.06,
  longitudeDelta: 0.06,
};

/**
 * 내 위치 점의 색. 지도 앱이 공통으로 쓰는 파랑이라 브랜드 색(앰버)과 섞지 않는다.
 * 네이버 지도 SDK의 기본 현위치 아이콘 위에 옅은 원만 얹는다.
 */
const MY_LOCATION_COLOR = '#3F6E8C';
const MY_LOCATION_HALO = 'rgba(47, 128, 237, 0.14)';
/** 걸어서 움직이는 동안 점을 다시 찍는 거리(m). 너무 촘촘하면 배터리를 먹는다. */
const MY_LOCATION_STEP_M = 25;
/** 핀을 눌렀을 때 당겨 볼 범위(현재 범위의 절반, 0.004~0.02도). */
const FOCUS_MIN_DELTA = 0.004;
const FOCUS_MAX_DELTA = 0.02;
/** 번호 핀 상자(px). 배지 30 + 그림자 여백. */
const ROUTE_BADGE_BOX = 36;

/**
 * 번호 배지 그림(숫자를 구워 넣은 PNG, 3x) — `scripts/render_route_badges.py` 가 그린다.
 *
 * 1215 실기기에서 지도에 **까만 원만 보이고 숫자가 사라졌다**(IMG_9815). iOS 네이버 지도
 * SDK 는 마커의 자식 View 를 삽입되는 순간 `CALayer renderInContext` 로 한 번만 캡처해
 * 아이콘으로 쓰는데, 그 캡처에서 원(배경·테두리)은 남고 그 위의 숫자 글자만 빠졌다.
 * 라이브러리도 커스텀 마커에는 View 대신 `image` 를 권한다. 그래서 숫자는 View 가 아니라
 * **그림 자체**로 넘긴다 — SDK 가 그림을 아이콘으로 그리므로 캡처 문제와 무관하다.
 */
const ROUTE_BADGES: readonly number[] = [
  require('../../assets/route-badge/badge-1.png'),
  require('../../assets/route-badge/badge-2.png'),
  require('../../assets/route-badge/badge-3.png'),
  require('../../assets/route-badge/badge-4.png'),
  require('../../assets/route-badge/badge-5.png'),
  require('../../assets/route-badge/badge-6.png'),
];
/**
 * 클러스터 배지의 원(낮·밤). 숫자는 넣지 않는다 — SDK 네이티브 caption 이 그린다.
 *
 * 위 `ROUTE_BADGES` 와 같은 이유다: iOS 는 마커 자식 View 를 삽입 순간 한 번만 캡처해
 * Text(숫자)를 놓친다. 그래서 **원은 그림(`image`)** 으로 넘기고 **숫자는 네이티브 캡션**으로
 * 그려, 캡처 단계가 숫자를 건드리지 않게 했다(개수마다 PNG 를 만들 필요도 없다).
 */
const CLUSTER_BADGES = {
  light: require('../../assets/cluster-badge/cluster-light.png'),
  dark: require('../../assets/cluster-badge/cluster-dark.png'),
} as const;

const ROUTE_BADGES_ACTIVE: readonly number[] = [
  require('../../assets/route-badge/badge-active-1.png'),
  require('../../assets/route-badge/badge-active-2.png'),
  require('../../assets/route-badge/badge-active-3.png'),
  require('../../assets/route-badge/badge-active-4.png'),
  require('../../assets/route-badge/badge-active-5.png'),
  require('../../assets/route-badge/badge-active-6.png'),
];

export type MapPinPlace = Pick<Place, 'id' | 'name' | 'lat' | 'lng' | 'category'> &
  Partial<Pick<Place, 'visited' | 'status' | 'folder_color'>> & { photos?: Pick<PlacePhoto, 'url'>[] };

/** 동선 모드에서 지도에 찍는 번호 핀(순서대로 넘긴다). */
export interface RouteMapStop {
  id: string;
  latitude: number;
  longitude: number;
  /** 지도에 이름표로 쓰는 가게 이름(`2번`은 번호 배지가 대신한다). */
  name: string;
  /**
   * 배지에 새길 번호(1부터). 없으면 넘긴 순서 그대로 1,2,3… 이다.
   * 이동 콘솔처럼 동선의 일부 구간(3번 → 4번)만 그릴 때 실제 번호를 유지하려고 쓴다(2026-12-21).
   */
  badge?: number;
}

/**
 * 동선 모드(2026-12-15).
 *
 * 넘기면 지도가 **번호 핀 + 경로선**만 그린다(저장 핀·클러스터는 숨긴다). 번호는 넘긴 순서
 * 그대로 1,2,3… 이고, 선은 흰 테두리를 깐 앰버 실선이라 밝은 지도에서도 또렷하다.
 */
export interface PlaceMapRoute {
  stops: RouteMapStop[];
  /**
   * 구간별 실제 길찾기 경로(`stops[i] → stops[i+1]`).
   * 없거나 2점 미만이면 그 구간만 번호 핀 사이를 직선으로 잇는다(기존 폴백).
   */
  paths?: { latitude: number; longitude: number }[][];
  /** 지금 보고 있는 경유지 id(그 번호만 앰버로 반전). */
  activeId?: string | null;
  onPressStop?: (id: string) => void;
}

export interface PlaceMapProps<T extends MapPinPlace = Place> {
  places: T[];
  onSelect: (place: T) => void;
  selectedId?: string | null;
  focusOnPinChange?: boolean;
  /** 지도 위 컨트롤(내 위치·전체 보기)을 띄울 하단 여백. 홈은 시트 높이만큼 비운다. */
  controlsBottom?: number;
  /** 장소 카드가 가리는 부분을 비운다. 카드를 사용하는 화면은 첫 높이를 재는 동안 0을 넘긴다. */
  bottomInset?: number;
  /**
   * 검색바·필터 칩 등 위쪽에서 지도를 덮는 영역 높이(px).
   * `bottomInset` 과 함께 주면 카메라가 **실제로 보이는 지도 띠의 정가운데**를 가리킨다(2026-12-21).
   */
  topInset?: number;
  showZoomControls?: boolean;
  showMapControls?: boolean;
  /** 전체 도구 묶음 없이 `+/-` 옆에 내 위치(2번 누르면 나침반) 버튼을 함께 둘 때. */
  showMyLocationControl?: boolean;
  /** 지도 빈 곳(핀 밖)을 탭했을 때. 홈은 시트를 접어 지도만 크게 보여 준다. */
  onPressBackground?: (point: { latitude: number; longitude: number }) => void;
  /** 지도 이동·줌이 멈췄을 때 보이는 영역(이 지역 재검색, #6). */
  onRegionIdle?: (bounds: { west: number; south: number; east: number; north: number }) => void;
  /** 지도에서 임의 지점을 골라 저장하는 모드(#7). 누르면 다음 탭 좌표로 저장 시트를 연다. */
  onPickPoint?: () => void;
  /** 지점 고르기 모드가 켜져 있는지(버튼 모양). */
  pickingPoint?: boolean;
  onTapSymbol?: (symbol: MapSymbolTap) => void;
  /** 검색에서 고른 새 장소라 저장 핀과 구분한다. */
  searchPin?: MapSymbolTap;
  /** 지도 탭으로 고른 임시 지점(동선 추가 확인 중). 번호 핀·저장 핀과 다른 핀으로 미리 보여 준다. */
  pickedPoint?: { latitude: number; longitude: number; caption?: string | null } | null;
  rememberedCamera?: Camera;
  onRememberCamera?: (camera: Camera) => void;
  /** 도식 지도에서 저장 장소의 사진을 열 서버 주소. */
  photoBaseUrl?: string;
  /**
   * 값이 바뀌면 보이는 핀이 모두 들어오게 지도를 맞춘다(카테고리 필터 전환).
   * 필터 문자열을 그대로 넘기면 된다 — 같은 값이면 다시 움직이지 않는다.
   */
  autoFitKey?: string;
  /** 동선 모드. 넘기면 번호 핀·경로선만 그린다. */
  route?: PlaceMapRoute | null;
}

function PinMarkerInner<T extends MapPinPlace>({
  Marker,
  place,
  active,
  dimmed,
  mode,
  photo,
  colors,
  onSelect,
}: {
  Marker: MarkerComponent;
  place: T;
  active: boolean;
  dimmed: boolean;
  /** 줌에 따른 표시 단계(점 · 아이콘 · 사진). */
  mode: PinDisplay;
  /** 사진 핀일 때 쓸 대표 사진의 절대 주소. */
  photo: string | null;
  colors: ThemeColors;
  onSelect: (place: T) => void;
}) {
  const size = pinMarkerSize(mode);
  return (
    <Marker
      latitude={place.lat as number}
      longitude={place.lng as number}
      width={size.width}
      height={size.height}
      // 멀리서 보거나 다른 핀이 선택된 동안에는 배경 이름표를 숨겨 선택 이름이 읽히게 한다.
      caption={{ text: !active && (mode === 'dot' || dimmed) ? '' : place.name, align: 'Top', color: colors.ink, haloColor: colors.surface, textSize: active ? 13 : 11, requestedWidth: 110, offset: 3 }}
      isHideCollidedCaptions={!active}
      isHideCollidedSymbols={active}
      zIndex={active ? 10 : 0}
      // 핀(동그라미)의 아래 끝이 좌표를 가리킨다 — 도식 지도와 같은 기준(꼬리 없음).
      anchor={PIN_ANCHOR}
      alpha={dimmed ? 0.72 : 1}
      onTap={() => onSelect(place)}
    >
      <View collapsable={false} style={[styles.pinSnapshot, { width: size.width, height: size.height }]}>
        <MapPin
          label={place.name}
          status={place.visited ? 'visited' : (place.status ?? 'before')}
          category={place.category}
          color={folderColorValue(place.folder_color)}
          active={active}
          showLabel={false}
          mode={mode}
          photoUri={photo}
        />
      </View>
    </Marker>
  );
}

/**
 * 핀 하나. `memo` 로 감싸 지도가 다시 그려질 때 데이터·표시 단계가 같은 핀은 건드리지 않는다(#33).
 * 선택(active)만 바뀌면 네이티브 마커 prop 으로 반영되고 재마운트하지 않는다.
 */
const PinMarker = memo(PinMarkerInner) as typeof PinMarkerInner;

/** 가까이 모인 핀을 대신하는 숫자 배지(`2`, `3`, `12`). 누르면 그 묶음이 펼쳐지는 줌으로 간다. */
type MarkerComponent = NonNullable<ReturnType<typeof useNaverMap>>['NaverMapMarkerOverlay'];

function ClusterMarkerInner({
  Marker,
  cluster,
  scheme,
  onPress,
}: {
  Marker: MarkerComponent;
  cluster: PinCluster;
  scheme: 'light' | 'dark';
  /** 클러스터를 눌러 펼치기. 부모에서 useCallback 으로 고정해 memo 가 유지되게 한다. */
  onPress: (cluster: PinCluster) => void;
}) {
  const label = clusterLabel(cluster.count);
  const badge = CLUSTER_BADGE_COLORS[scheme];
  return (
    <Marker
      latitude={cluster.latitude}
      longitude={cluster.longitude}
      width={CLUSTER_BADGE_BOX}
      height={CLUSTER_BADGE_BOX}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={5}
      image={CLUSTER_BADGES[scheme]}
      // 숫자는 SDK 가 직접 글자로 그린다(캡처 없음). 가운데 정렬로 원 한가운데에 얹는다.
      caption={{ text: label, align: 'Center', color: badge.text, haloColor: 'transparent', textSize: clusterBadgeFontSize(cluster.count), requestedWidth: 0 }}
      onTap={() => onPress(cluster)}
    />
  );
}
const ClusterMarker = memo(ClusterMarkerInner);

/**
 * 동선 번호 핀 — 흰 링을 두른 원 안에 순서 숫자. 지금 보는 곳은 앰버로 반전한다.
 *
 * 자식 View 대신 그림(PNG)을 `image` 로 넘긴다. iOS 는 자식 View 를 삽입 순간 한 번만
 * 캡처해서 Text(숫자)를 놓치기 때문이다 — 위 `ROUTE_BADGES` 주석 참고.
 */
function RouteBadgeInner({
  Marker,
  stop,
  index,
  active,
  colors,
  onPress,
}: {
  Marker: MarkerComponent;
  stop: RouteMapStop;
  index: number;
  active: boolean;
  colors: ThemeColors;
  onPress: (id: string) => void;
}) {
  const badges = active ? ROUTE_BADGES_ACTIVE : ROUTE_BADGES;
  const badge = badges[Math.max(0, Math.min(index, badges.length - 1))];
  return (
    <Marker
      latitude={stop.latitude}
      longitude={stop.longitude}
      width={ROUTE_BADGE_BOX}
      height={ROUTE_BADGE_BOX}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={active ? 12 : 6}
      image={badge}
      caption={{ text: stop.name, align: 'Bottom', color: colors.ink, haloColor: colors.surface, textSize: 11, requestedWidth: 96, offset: 2 }}
      // 2026-12-17 IMG_9837: 가까운 핀들의 이름표가 겹쳐 읽히지 않았다. SDK 가 겹치는 이름표를
      // 숨기게 하고(선택한 핀은 늘 보인다), 폭도 조금 줄여 겹칠 자리를 덜 만든다.
      isHideCollidedCaptions={!active}
      onTap={() => onPress(stop.id)}
    />
  );
}
const RouteBadge = memo(RouteBadgeInner);

/**
 * 네이버 지도를 열 수 없으면 도식 지도에 저장 핀을 표시한다.
 *
 * 기본 지도 위에 저장한 카테고리 핀을 표시하고,
 * 오른쪽 아래에 '내 위치'·'전체 핀 보기' 버튼을 둔다.
 *
 * - 네이버 지도에는 이름과 업종 핀을 표시한다. 멀리서는 폴더 색 점만, 확대하면
 *   대표 사진이 있는 곳은 둥근 사진 썸네일(포토 핀)로 바뀐다.
 * - 멀리서 보면 가까운 핀을 **묶인 개수**(`2`, `12`) 배지로 묶고, 누르면 그 묶음이 펼쳐지는
 *   줌으로 부드럽게 당긴다(2026-12-14 쏙핀 스타일 개편).
 * - 지도를 줄였다 늘리는 동안에도 `onCameraChanged` 로 뷰포트를 따라가(2%·3px + 100ms 스로틀)
 *   클러스터·핀 단계가 손가락에 즉시 반응한다.
 * - 클러스터 반경은 **화면 픽셀** 기준이다(#34). 가로로 넓은 기기·가로 화면에서도 겹치지 않는다.
 * - 지도에 그리는 핀은 지금 보이는 영역 근처만이다(#33). 5,000곳을 저장해도 그릴 핀 수가 일정하다.
 * - 지도가 처음 열리는 동안에는 흰 화면 대신 지도 스켈레톤을 보여 준다(#40).
 */
export function PlaceMapView<T extends MapPinPlace>({
  places,
  onSelect,
  selectedId = null,
  focusOnPinChange = true,
  controlsBottom = 180,
  bottomInset,
  topInset = 0,
  showZoomControls = true,
  showMapControls = true,
  showMyLocationControl = false,
  onPressBackground,
  onRegionIdle,
  onPickPoint,
  pickingPoint = false,
  onTapSymbol,
  searchPin,
  pickedPoint = null,
  rememberedCamera,
  onRememberCamera,
  photoBaseUrl = '',
  autoFitKey,
  route = null,
}: PlaceMapProps<T>) {
  const { colors, scheme } = useTheme();
  const mapRef = useRef<NaverMapViewRef | null>(null);
  const [initialCamera] = useState(rememberedCamera);
  // 동작 줄이기·사용자 토글이 켜져 있으면 지도 이동은 애니메이션 없이 즉시 끝낸다.
  const { animated: motionOn } = useMotionSettings();
  const duration = useCallback((ms: number) => (motionOn ? ms : 0), [motionOn]);
  const pinned = useMemo(() => places.filter(hasUsableCoordinates), [places]);
  /** 동선 모드인가 — 저장 핀·클러스터를 숨기고 번호 핀·경로선만 그린다. */
  const routeStops = useMemo(() => (route ? route.stops.filter((stop) => Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)) : []), [route]);
  /**
   * 지도에 그릴 경로선 조각. 실제 길찾기 경로(`route.paths[i]`)가 있으면 실제 도로·노선을 그리고,
   * 없거나 로딩 중이면 그 구간만 직선으로 이어 준다(2026-12-21).
   */
  const routeSegments = useMemo(() => {
    if (!route || routeStops.length < 2) return [];
    const paths = Array.isArray(route.paths) ? route.paths : [];
    const segments: { key: string; coords: { latitude: number; longitude: number }[] }[] = [];
    for (let index = 0; index < routeStops.length - 1; index += 1) {
      const from = routeStops[index];
      const to = routeStops[index + 1];
      if (!from || !to) continue;
      const given = paths[index];
      const valid = Array.isArray(given)
        ? given.filter(
            (point) =>
              point &&
              Number.isFinite(point.latitude) &&
              Number.isFinite(point.longitude) &&
              point.latitude >= -90 &&
              point.latitude <= 90 &&
              point.longitude >= -180 &&
              point.longitude <= 180,
          )
        : [];
      segments.push({
        key: `route:${from.id}>${to.id}`,
        coords:
          valid.length >= 2
            ? valid
            : [
                { latitude: from.latitude, longitude: from.longitude },
                { latitude: to.latitude, longitude: to.longitude },
              ],
      });
    }
    return segments;
  }, [route, routeStops]);
  const routeMode = Boolean(route);
  /** 동선이 바뀔 때마다(순서·구성) 새로 맞춘다. */
  const routeFitKey = routeMode ? routeStops.map((stop) => stop.id).join('>') : null;
  const naver = useNaverMap();
  /** 지금 카메라가 무엇을 가리키고 있는지. 'me' 면 시트 높이가 바뀔 때 내 위치로 다시 맞춘다. */
  const cameraFocusRef = useRef<'me' | 'other'>('other');
  const [locating, setLocating] = useState(false);
  /** 내 위치 버튼 상태: 한 번 누르면 Follow, 다시 누르면 Face, 다시 누르면 None. */
  const [trackingMode, setTrackingMode] = useState<LocationTrackingMode>('None');
  const trackingModeRef = useRef<LocationTrackingMode>('None');
  const [notice, setNotice] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  // 지도 SDK 가 `onInitialized` 를 끝내 주지 않는 경우(키·네트워크 문제)에도 스켈레톤이 화면을 덮지 않게 한다.
  useEffect(() => {
    if (mapReady) return undefined;
    const timer = setTimeout(() => setMapReady(true), 10_000);
    return () => clearTimeout(timer);
  }, [mapReady]);
  // 지도 위에 찍는 현재 위치. 권한이 있고 위치를 받은 뒤에만 채운다.
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  /** 마지막으로 화면에 반영한 내 위치. 같은 자리·미세 흔들림은 setHere 를 건너뛴다. */
  const hereRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const watch = useRef<Location.LocationSubscription | null>(null);
  /** 화면을 떠났는지. 늦게 도착한 위치 구독을 바로 해지하는 데 쓴다. */
  const gone = useRef(false);
  /** 지도가 그려지는 화면 크기(px). 픽셀 클러스터링(#34)과 컬링에 쓴다. */
  const [mapSize, setMapSize] = useState<MapScreenSize>({ width: 0, height: 0 });
  /**
   * 지도 카메라(중심 + 폭). SDK 이벤트의 `region` 은 남서쪽 모서리라 `viewportFromRegion` 으로
   * 중심으로 옮겨서 넣는다(`utils/mapViewport` 주석).
   */
  const [viewport, setViewport] = useState<MapViewport>({
    latitude: SEOUL.latitude,
    longitude: SEOUL.longitude,
    latitudeDelta: SEOUL.latitudeDelta,
    longitudeDelta: SEOUL.longitudeDelta,
  });
  /** 마지막으로 커밋한 뷰포트. 이벤트 콜백이 최신 값을 즉시 보도록 ref 로도 들고 있는다. */
  const viewportRef = useRef<MapViewport>(viewport);

  /**
   * 지금 지도의 줌 단계(SDK 값). 우리가 그리는 `+`/`-` 버튼이 이 값에서 한 단계씩 움직인다.
   * 2026-12-17 IMG_9837: SDK 기본 버튼은 밤 테마에서 흰 네모로 떠 화면만 튀었다(테마를 못 따라감).
   * 그래서 SDK 버튼을 끄고 앱 팔레트로 그린다.
   */
  const [zoomLevel, setZoomLevel] = useState<number | null>(null);
  const zoomLevelRef = useRef<number | null>(null);

  /**
   * 핀치 줌·드래그 중에도 클러스터·핀 단계가 따라오게 뷰포트를 조금씩 갱신한다.
   * 예전에는 `onCameraIdle`(손을 뗀 뒤)에서만 갱신해, 손가락이 움직이는 동안 지도만 움직였다.
   * 매 프레임 리렌더하지 않게 두 겹으로 막는다 — `viewportChanged`(2%·3px) + `CAMERA_LIVE_MS` 스로틀.
   */
  const commitViewport = useCallback((region: { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number }) => {
    const next = viewportFromRegion(region);
    if (!next) return;
    const current = viewportRef.current;
    if (!viewportChanged(current, next, { screen: mapSize })) return;
    viewportRef.current = next;
    setViewport(next);
  }, [mapSize]);

  const livePushAt = useRef(0);
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveQueued = useRef<{ latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null>(null);
  const stopLivePush = useCallback(() => {
    if (liveTimer.current) {
      clearTimeout(liveTimer.current);
      liveTimer.current = null;
    }
    liveQueued.current = null;
  }, []);
  /** 카메라가 움직이는 동안: 스로틀 간격을 지켜 뷰포트를 갱신한다(마지막 값은 타이머가 따라간다). */
  const pushLiveCamera = useCallback((region: { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number }) => {
    const now = Date.now();
    const wait = CAMERA_LIVE_MS - (now - livePushAt.current);
    if (wait <= 0) {
      livePushAt.current = now;
      liveQueued.current = null;
      commitViewport(region);
      return;
    }
    liveQueued.current = region;
    if (liveTimer.current) return;
    liveTimer.current = setTimeout(() => {
      liveTimer.current = null;
      const queued = liveQueued.current;
      liveQueued.current = null;
      if (!queued) return;
      livePushAt.current = Date.now();
      commitViewport(queued);
    }, wait);
  }, [commitViewport]);
  // 화면을 닫을 때 남은 타이머를 끈다(없어진 화면에 setState 하지 않게).
  useEffect(() => stopLivePush, [stopLivePush]);

  const points = useMemo<PinPoint[]>(
    () => pinned.map((place) => ({ id: place.id, latitude: place.lat as number, longitude: place.lng as number })),
    [pinned],
  );

  /** 지도에 그릴 현재 위치 점(좌표가 바뀔 때만 새로 만든다). */  const myLocationOverlay = useMemo(
    () => here
      ? {
          isVisible: true,
          position: here,
          circleRadius: 18,
          circleColor: MY_LOCATION_HALO,
          circleOutlineWidth: 1,
          circleOutlineColor: MY_LOCATION_HALO,
        }
      : undefined,
    [here],
  );

  const region = useMemo<MapRegion>(() => {
    return fitRegionToPoints(points, { padding: 1.6, minDelta: 0.02 }) ?? SEOUL;
  }, [points]);

  /** 지금 보이는 영역(+여백). 아직 카메라를 못 받았으면 범위에서 계산한다. */
  const bounds = useMemo<MapBounds | null>(() => {
    const { latitude, longitude, latitudeDelta, longitudeDelta } = viewport;
    if (![latitude, longitude, latitudeDelta, longitudeDelta].every((value) => Number.isFinite(value))) return null;
    if (latitudeDelta <= 0 || longitudeDelta <= 0) return null;
    return {
      west: Math.max(-180, longitude - longitudeDelta / 2),
      south: Math.max(-90, latitude - latitudeDelta / 2),
      east: Math.min(180, longitude + longitudeDelta / 2),
      north: Math.min(90, latitude + latitudeDelta / 2),
    };
  }, [viewport]);

  // 지도에 그릴 핀: 화면 근처만(#33). 선택 핀은 밖이어도 남긴다.
  const visiblePoints = useMemo(
    () => cullPins(points, bounds, { keepIds: [selectedId] }),
    [bounds, points, selectedId],
  );

  const clustered = useMemo(
    () =>
      clusterPins(visiblePoints, {
        latitudeDelta: viewport.latitudeDelta,
        longitudeDelta: viewport.longitudeDelta,
        screen: mapSize.width > 0 ? mapSize : null,
        focusId: selectedId,
      }),
    [mapSize, selectedId, viewport.latitudeDelta, viewport.longitudeDelta, visiblePoints],
  );
  const byId = useMemo(() => new Map(pinned.map((place) => [place.id, place])), [pinned]);
  // 사진 핀으로 그릴 장소(대표 사진이 있고, 한 화면 한도 안). 나머지는 아이콘·점 핀.
  const photoIds = useMemo(
    () => (photoBaseUrl ? photoPinIds(pinned) : new Set<string>()),
    [photoBaseUrl, pinned],
  );
  /** 지금 줌에서 이 장소를 점·아이콘·사진 중 무엇으로 그릴지. */
  const pinMode = useCallback(
    (place: T): PinDisplay => pinDisplayFor(viewport.latitudeDelta, photoIds.has(place.id)),
    [photoIds, viewport.latitudeDelta],
  );
  const pinPhoto = useCallback(
    (place: T): string | null => {
      const photo = primaryPhoto(place.photos);
      return photo && photoBaseUrl ? photoUri(photoBaseUrl, photo, { width: PHOTO_PIN_WIDTH }) : null;
    },
    [photoBaseUrl],
  );

  // 동선이 바뀌면(순서·구성) 번호 핀이 모두 들어오게 맞춘다. 화면을 열 때도 한 번.
  const lastRouteFit = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !routeFitKey) return;
    if (lastRouteFit.current === routeFitKey) return;
    lastRouteFit.current = routeFitKey;
    const fit = fitRegionToPoints(
      routeStops.map((stop) => ({ id: stop.id, latitude: stop.latitude, longitude: stop.longitude })),
      { padding: 1.9, minDelta: 0.01, singleDelta: 0.008 },
    );
    if (fit) map.animateRegionTo({ ...naverBounds(fit), duration: 0 });
  }, [mapReady, routeFitKey, routeStops]);

  /** 줌 한 단계. 지도 SDK 줌 범위(6~21)를 지킨다. */
  const zoomBy = useCallback((delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    const current = zoomLevel ?? 14;
    const next = Math.min(21, Math.max(6, current + delta));
    if (next === current) return;
    zoomLevelRef.current = next;
    setZoomLevel(next);
    map.animateCameraTo({
      latitude: viewport.latitude,
      longitude: viewport.longitude,
      zoom: next,
      duration: duration(180),
    });
  }, [duration, viewport.latitude, viewport.longitude, zoomLevel]);

  const fitAll = useCallback(() => {
    if (!mapRef.current) return;
    cameraFocusRef.current = 'other';
    const fitPoints = routeMode
      ? routeStops.map((stop) => ({ id: stop.id, latitude: stop.latitude, longitude: stop.longitude }))
      : points;
    mapRef.current.animateRegionTo({ ...naverBounds(fitRegionToPoints(fitPoints, { padding: 1.6, minDelta: 0.02 }) ?? SEOUL), duration: duration(320) });
  }, [duration, points, routeMode, routeStops]);

  // 카테고리·상태 필터가 바뀌면 보이는 핀이 화면에 쏙 들어오게 맞춘다.
  const lastFitKey = useRef(initialCamera ? autoFitKey : undefined);
  // 마지막으로 보던 지도 위치(#16): 실행 직후 저장본이 늦게 도착하면 한 번만 그 자리로 옮긴다.
  // 사용자가 이미 지도를 움직였다면(카메라 idle 뒤) 덮어쓰지 않는다.
  const appliedRemembered = useRef(Boolean(initialCamera));
  const movedAt = useRef(false);
  useEffect(() => {
    if (!mapReady || !rememberedCamera || appliedRemembered.current) return;
    appliedRemembered.current = true;
    if (movedAt.current && !initialCamera) return;
    // 복원한 자리를 필터 자동 맞춤이 곧바로 덮지 않게 한다.
    lastFitKey.current = autoFitKey;
    cameraFocusRef.current = 'other';
    mapRef.current?.animateCameraTo({ ...rememberedCamera, duration: 0 });
  }, [initialCamera, mapReady, rememberedCamera]);

  useEffect(() => {
    if (!mapReady || autoFitKey === undefined || lastFitKey.current === autoFitKey) return;
    if (selectedId || searchPin) { lastFitKey.current = autoFitKey; return; }
    const map = mapRef.current;
    const fit = fitRegionToPoints(points, { padding: 1.6, minDelta: 0.02, singleDelta: 0.008 });
    if (!fit || !map) return;
    lastFitKey.current = autoFitKey;
    cameraFocusRef.current = 'other';
    map.animateRegionTo({ ...naverBounds(fit), duration: duration(380) });
  }, [autoFitKey, duration, mapReady, points, searchPin, selectedId]);

  /**
   * 첫 지도는 서울이 아니라 **지금 있는 곳**에서 연다(2026-12-17 AI 테스터 민지·소라).
   *
   * 예전에는 저장한 곳도 없고 마지막 지도 위치도 없으면 늘 서울역(37.5563, 126.97)에서
   * 시작해, 대전에서 앱을 연 사람도 서울 지도를 먼저 봤다. 위치 권한이 이미 허용돼 있으면
   * (앱은 열 때 권한을 묻지 않고 점만 찍는다) 한 번만 내 위치로 카메라를 옮긴다.
   * - 저장한 장소가 있으면 그쪽이 우선이다(아래 자동 맞춤이 그린다).
   * - 마지막으로 보던 위치 복원본이 있으면 그것이 우선이다.
   * - 사용자가 이미 지도를 움직였거나 한 번 옮겼으면 다시 건드리지 않는다.
   */
  const centeredOnMe = useRef(false);
  // 카드·시트가 덮는 아래 높이를 아직 재지 못했으면(0) 가시 영역 중심도 모른다 — 다음 렌더를 기다린다.
  const viewportReady = bottomInset !== 0;
  useEffect(() => {
    if (!mapReady || !viewportReady || centeredOnMe.current || !here) return;
    if (initialCamera || rememberedCamera || points.length > 0 || movedAt.current) return;
    centeredOnMe.current = true;
    lastFitKey.current = autoFitKey;
    cameraFocusRef.current = 'me';
    mapRef.current?.animateCameraTo({
      latitude: here.latitude,
      longitude: here.longitude,
      zoom: 14,
      duration: duration(320),
    });
  }, [autoFitKey, duration, here, initialCamera, mapReady, points.length, rememberedCamera, viewportReady]);

  // 위(검색바·칩)와 아래(미리보기 카드)를 함께 비운 콘텐츠 패딩 — 카메라는 이 패딩을 제외한
  // 띠의 정가운데에 놓인다. 위 패딩이 빠지면 카메라가 검색바 뒤쪽으로 치우쳐 핀이 가운데
  // 보이지 않는다(2026-12-21 서우 님: 화살표로 넘길 때 장소가 가운데에 나오게).
  const contentPadding = useMemo(
    () => mapContentPadding({ top: topInset, bottom: bottomInset, height: mapSize.height }),
    [bottomInset, mapSize.height, topInset],
  );
  // 2026-12-23 성능: 네이티브 지도에 넘기는 객체 props 를 매 렌더 새로 만들지 않는다.
  const mapPadding = useMemo(
    () => ({ top: contentPadding.top, bottom: contentPadding.bottom }),
    [contentPadding.top, contentPadding.bottom],
  );
  const initialRegion = useMemo(() => naverBounds(region), [region]);
  const handleInitialized = useCallback(() => setMapReady(true), []);
  const lastSearchPin = useRef<MapSymbolTap | undefined>(undefined);
  const lastSelection = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedId) lastSelection.current = null;
    if (!searchPin) lastSearchPin.current = undefined;
    const map = mapRef.current;
    if (!mapReady || !map || !viewportReady) return;

    // 카드 여백을 적용한 뒤 한 번만 움직인다. 이후 펼치고 접을 때는 지도 여백만 바뀐다.
    if (searchPin) {
      if (lastSearchPin.current === searchPin) return;
      lastSearchPin.current = searchPin;
      cameraFocusRef.current = 'other';
      map.animateRegionTo({ ...naverBounds({ ...searchPin, latitudeDelta: 0.008, longitudeDelta: 0.008 }), duration: duration(320) });
      return;
    }
    if (!selectedId || lastSelection.current === selectedId) return;
    const place = byId.get(selectedId);
    if (place?.lat == null || place.lng == null) return;
    const keepZoom = !focusOnPinChange && lastSelection.current !== null;
    lastSelection.current = selectedId;
    cameraFocusRef.current = 'other';
    if (keepZoom) {
      map.animateCameraTo({ latitude: place.lat, longitude: place.lng, duration: duration(240) });
      return;
    }
    map.animateRegionTo({
      ...naverBounds({
        latitude: place.lat,
        longitude: place.lng,
        latitudeDelta: Math.min(FOCUS_MAX_DELTA, Math.max(FOCUS_MIN_DELTA, viewport.latitudeDelta * 0.5)),
        longitudeDelta: Math.min(FOCUS_MAX_DELTA, Math.max(FOCUS_MIN_DELTA, viewport.longitudeDelta * 0.5)),
      }),
      duration: duration(320),
    });
  }, [byId, duration, focusOnPinChange, mapReady, searchPin, selectedId, viewportReady, viewport.latitudeDelta, viewport.longitudeDelta]);

  /**
   * 내 위치 점을 갱신한다. Face(나침반) 추적 중에는 네이티브 지도가 현위치·카메라를 직접
   * 따라 옮기므로 `shouldUpdateHere` 로 40m 이상 실제로 움직였을 때만 JS 리렌더를 일으킨다.
   */
  const applyHere = useCallback((next: { latitude: number; longitude: number }) => {
    if (!shouldUpdateHere(hereRef.current, next, { face: trackingModeRef.current === 'Face' })) return;
    hereRef.current = next;
    setHere(next);
  }, []);

  /** 위치가 움직이면 지도 위 점을 따라 옮긴다(처음 한 번만 건다). */
  const followMe = useCallback(async () => {
    if (watch.current) return;
    try {
      const subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, distanceInterval: MY_LOCATION_STEP_M },
        (position) => applyHere({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      );
      // 구독을 다는 사이에 화면을 떠났으면 바로 해지한다(떠난 화면이 위치를 계속 받지 않게).
      if (gone.current) subscription.remove();
      else watch.current = subscription;
    } catch {
      // 따라가지 못해도 이미 찍은 점은 그대로 둔다(지도를 다시 못 여는 것보다 낫다).
    }
  }, [applyHere]);

  // 화면을 열 때 이미 위치 권한이 있으면 묻지 않고 점을 찍는다. 권한 요청은 '내 위치' 버튼에서만 한다.
  useEffect(() => {
    gone.current = false;
    void (async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (gone.current || !permission.granted) return;
        const last = await Location.getLastKnownPositionAsync();
        if (gone.current) return;
        // 오래된 저장 위치는 지도에 찍지 않는다(곧 따라가기 구독이 진짜 위치를 준다).
        if (last && Date.now() - last.timestamp < 10 * 60 * 1000) {
          applyHere({ latitude: last.coords.latitude, longitude: last.coords.longitude });
        }
        await followMe();
      } catch {
        // 권한 조회가 실패해도 지도는 그대로 쓴다.
      }
    })();
    return () => {
      gone.current = true;
      watch.current?.remove();
      watch.current = null;
    };
  }, [applyHere, followMe]);

  const openCluster = useCallback((cluster: PinCluster) => {
    // 묶인 핀 좌표를 함께 넘겨, 한 번 탭에 그 묶음이 화면에 펼쳐지도록 맞춘다.
    const members: PinPoint[] = [];
    for (const id of cluster.memberIds) {
      const place = byId.get(id);
      if (!place || place.lat == null || place.lng == null) continue;
      members.push({ id: place.id, latitude: place.lat, longitude: place.lng });
    }
    // 뷰포트는 ref 로 읽는다 — viewport 상태에 묶으면 팬 중(100ms 스로틀)마다 이 콜백이 새로
    // 만들어져 클러스터 배지 memo 가 풀린다(2026-12-23 성능).
    cameraFocusRef.current = 'other';
    mapRef.current?.animateRegionTo({ ...naverBounds(clusterZoomRegion(cluster, viewportRef.current, members)), duration: duration(360) });
  }, [byId, duration]);

  /** 동선 번호 핀 탭 — 콜백을 고정해 RouteBadge memo 를 유지한다. */
  const handleRouteStopPress = useCallback((id: string) => {
    if (route?.onPressStop) route.onPressStop(id);
    else {
      const place = byId.get(id);
      if (place) onSelect(place);
    }
  }, [byId, onSelect, route]);

  const applyTrackingMode = useCallback((mode: LocationTrackingMode) => {
    trackingModeRef.current = mode;
    // 나침반(Face)으로 들어갈 때 따라가기 중 대기하던 뷰포트 갱신이 회전 중에 튀지 않게 버린다.
    if (mode === 'Face') stopLivePush();
    setTrackingMode(mode);
    mapRef.current?.setLocationTrackingMode(mode);
  }, [stopLivePush]);

  /**
   * 카드·시트가 펼쳐지거나 접히면 mapPadding(contentInset)이 바뀐다.
   * 네이버 지도 SDK 는 contentInset 을 바꿀 때 보이는 지도는 그대로 두고 카메라 좌표만
   * 새 콘텐츠 영역의 중심으로 옮긴다(keepCamera:NO). 그래서 가운데 있던 내 위치 점은
   * 예전 화면 자리에 그대로 남아, 펼친 카드 뒤로 들어가거나 위로 치우친다.
   * 내 위치를 따라가는 중(Follow·Face)이고 카메라가 내 위치를 가리키던 중이면
   * 바뀐 가시 영역의 정가운데로 카메라를 다시 맞춘다(2026-12-23 서우 님).
   */
  const lastPaddingRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${contentPadding.top}:${contentPadding.bottom}`;
    if (lastPaddingRef.current === null) {
      lastPaddingRef.current = key;
      return;
    }
    if (lastPaddingRef.current === key) return;
    lastPaddingRef.current = key;
    if (!mapReady || cameraFocusRef.current !== 'me') return;
    if (!here || !shouldRecenterMyLocation(trackingModeRef.current, true)) return;
    const map = mapRef.current;
    if (!map) return;
    const mode = trackingModeRef.current;
    map.animateCameraTo({ latitude: here.latitude, longitude: here.longitude, duration: duration(240) });
    // 카메라 이동은 SDK 의 위치 추적을 풀어 버리므로(goToMe 와 같은 이유) 이동 뒤에 다시 켠다.
    applyTrackingMode(mode);
  }, [applyTrackingMode, contentPadding.bottom, contentPadding.top, duration, here, mapReady]);

  /**
   * 내 위치 버튼(2026-12-21): 한 번 누르면 Follow(내 위치로 이동·따라가기),
   * 이미 내 위치를 따라가는 중이면 다시 눌러 Face(휴대폰 방향 나침반),
   * 나침반 중 한 번 더 누르면 None(추적 해제). 지도를 손으로 움직이면 SDK 가 NoFollow 로 바꾼다.
   * 권한이 없으면 조용히 한 줄 안내만 남긴다(지도는 그대로).
   */
  const goToMe = useCallback(async () => {
    if (locating) return;
    const currentMode = trackingModeRef.current;
    if (currentMode === 'Follow') {
      hapticLight('select');
      applyTrackingMode('Face');
      return;
    }
    if (currentMode === 'Face') {
      hapticLight('select');
      applyTrackingMode('None');
      return;
    }
    setLocating(true);
    setNotice(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setNotice('위치 권한을 허용하면 내 위치로 이동할 수 있어요.');
        // 다시 물어볼 수 없는 상태(설정에서 꺼 둠)면 설정으로 안내한다.
        if (!permission.canAskAgain) {
          confirmAction({
            title: '위치 권한이 꺼져 있어요',
            message: '설정에서 땅콩의 위치 접근을 허용하면 지도에 내 위치가 표시돼요.',
            confirmLabel: '설정 열기',
            cancelLabel: '닫기',
            destructive: false,
            onConfirm: () => void Linking.openSettings(),
          });
        }
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const me = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      applyHere(me);
      void followMe();
      // 먼저 현재 위치로 카메라를 옮겨(줌도 가까이) 두고 Follow 를 켠다. Follow 뒤에 카메라 API 를
      // 부르면 SDK 가 그 이동을 NoFollow 로 바꿔 버리므로 순서를 지킨다.
      mapRef.current?.animateCameraTo({
        latitude: me.latitude,
        longitude: me.longitude,
        zoom: Math.max(15, zoomLevel ?? 14),
        duration: duration(320),
      });
      cameraFocusRef.current = 'me';
      applyTrackingMode('Follow');
    } catch {
      setNotice('현재 위치를 확인하지 못했어요.');
    } finally {
      setLocating(false);
    }
  }, [applyHere, applyTrackingMode, duration, followMe, locating, zoomLevel]);

  const measureMap = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (!(width > 0) || !(height > 0)) return;
    setMapSize((current) =>
      Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1 ? current : { width, height },
    );
  }, []);

  if (!naver) {
    return (
      <View style={styles.wrapper} onLayout={measureMap}>
        <View style={[styles.mapSetupNotice, { bottom: controlsBottom + spacing.md, backgroundColor: colors.surface }]} accessibilityRole="alert">
          <Ionicons name="information-circle-outline" size={20} color={colors.inkSoft} />
          <Text kind="tight" style={[styles.mapSetupText, { color: colors.inkSoft }]}>{MAP_SETUP_NOTICE}</Text>
        </View>
        <SchematicMap<MapPinPlace>
          places={[
            ...places,
            ...(searchPin ? [{ id: 'search-preview', name: searchPin.caption, lat: searchPin.latitude, lng: searchPin.longitude, category: '기타' as const }] : []),
            ...(pickedPoint ? [{ id: 'picked-preview', name: pickedPoint.caption || '추가할 곳', lat: pickedPoint.latitude, lng: pickedPoint.longitude, category: '기타' as const }] : []),
          ]}
          photoBaseUrl={photoBaseUrl}
          onSelect={(pin) => { const place = byId.get(pin.id); if (place) onSelect(place); }}
          selectedId={searchPin ? 'search-preview' : selectedId}
          onPressBackground={() => onPressBackground?.({ latitude: Number.NaN, longitude: Number.NaN })}
        />
      </View>
    );
  }

  return (
    <View style={styles.wrapper} onLayout={measureMap}>
      <naver.NaverMapView
        locale="ko"
        ref={mapRef}
        style={styles.map}
        // 2026-12-17 AI 테스터(민지): 한국어 화면의 지도가 접근성 트리에서 영어 `Map` 으로 읽혔다.
        accessibilityLabel="지도"
        initialCamera={initialCamera}
        initialRegion={initialRegion}
        // 밤 테마에서는 지도 자체도 야간 팔레트로 — 시트·버튼만 검고 지도만 대낮이던 문제(A-5).
        isNightModeEnabled={scheme === 'dark'}
        mapPadding={mapPadding}
        onInitialized={handleInitialized}
        isShowCompass={false}
        isShowZoomControls={false}
        // 앱의 '내 위치' 버튼 하나로만 위치를 다룬다(네이버 SDK 버튼과 겹치지 않게).
        isShowLocationButton={false}
        isTiltGesturesEnabled={false}
        // 지도 위 현재 위치 점. 좌표를 받은 뒤에만 보여 준다.
        locationOverlay={myLocationOverlay}
        onTapMap={(tap) => onPressBackground?.({ latitude: tap.latitude, longitude: tap.longitude })}
        onTapSymbol={onTapSymbol}
        onCameraChanged={({ region }) => {
          // 나침반(Face) 추적 중에는 지도가 헤딩을 따라 돌면서 region 의 delta 가 계속 바뀐다.
          // 그때마다 뷰포트를 커밋하면 마커·클러스터가 100ms 마다 다시 그려져 앱이 끊긴다.
          // 회전 중에는 아무것도 하지 않고, 중심이 충분히 움직였을 때 onCameraIdle 에서만 맞춘다.
          if (trackingModeRef.current === 'Face') return;
          pushLiveCamera(region);
        }}
        // 지도를 손으로 끌거나 돌리면 SDK 가 따라가기·나침반을 NoFollow 로 바꾸고 여기로 알려 준다.
        onOptionChanged={({ locationTrackingMode }) => {
          trackingModeRef.current = locationTrackingMode;
          setTrackingMode(locationTrackingMode);
        }}
        onCameraIdle={({ region, ...camera }) => {
          // 손을 떼면 그 자리에서 바로 맞춘다(대기 중인 스로틀 값은 버린다).
          stopLivePush();
          livePushAt.current = Date.now();
          movedAt.current = true;
          const next = viewportFromRegion(region);
          const hasZoom = typeof camera.zoom === 'number' && Number.isFinite(camera.zoom);
          const setZoom = (zoom: number) => {
            if (zoom === zoomLevelRef.current) return;
            zoomLevelRef.current = zoom;
            setZoomLevel(zoom);
          };
          if (trackingModeRef.current === 'Face') {
            // 나침반(Face): 회전하면 축에 맞춘 bounding box 의 delta 만 바뀌고 중심은 그대로다.
            // 중심이 24px 이상 움직였거나(걸어서 이동) 줌이 실제로 바뀐 경우에만 커밋한다.
            if (!next) return;
            const decision = faceIdleDecision(viewportRef.current, next, {
              screen: mapSize,
              zoom: hasZoom ? (camera.zoom as number) : null,
              currentZoom: zoomLevelRef.current,
            });
            if (hasZoom && zoomLevelRef.current === null) setZoom(camera.zoom as number);
            if (!decision.commit) return;
            const committed = faceIdleViewport(viewportRef.current, next, decision);
            viewportRef.current = committed;
            setViewport(committed);
            if (hasZoom) setZoom(camera.zoom as number);
            onRememberCamera?.(camera);
            onRegionIdle?.({
              west: Math.max(-180, committed.longitude - committed.longitudeDelta / 2),
              south: Math.max(-90, committed.latitude - committed.latitudeDelta / 2),
              east: Math.min(180, committed.longitude + committed.longitudeDelta / 2),
              north: Math.min(90, committed.latitude + committed.latitudeDelta / 2),
            });
            return;
          }
          if (hasZoom) setZoom(camera.zoom as number);
          onRememberCamera?.(camera);
          if (next) {
            onRegionIdle?.({
              west: Math.max(-180, next.longitude - next.longitudeDelta / 2),
              south: Math.max(-90, next.latitude - next.latitudeDelta / 2),
              east: Math.min(180, next.longitude + next.longitudeDelta / 2),
              north: Math.min(90, next.latitude + next.latitudeDelta / 2),
            });
          }
          if (!next) return;
          const current = viewportRef.current;
          const same =
            Math.abs(current.latitude - next.latitude) < 1e-7 &&
            Math.abs(current.longitude - next.longitude) < 1e-7 &&
            Math.abs(current.latitudeDelta - next.latitudeDelta) < 1e-6 &&
            Math.abs(current.longitudeDelta - next.longitudeDelta) < 1e-6;
          if (same) return;
          viewportRef.current = next;
          setViewport(next);
        }}
      >
        {pickedPoint ? <naver.NaverMapMarkerOverlay latitude={pickedPoint.latitude} longitude={pickedPoint.longitude}
          width={PIN_MARKER_BOX.icon} height={PIN_MARKER_BOX.icon} anchor={PIN_ANCHOR} zIndex={13}
          isHideCollidedSymbols
          caption={{ text: pickedPoint.caption || '추가할 곳', align: 'Top', color: colors.accentDark, haloColor: colors.surface, textSize: 12, requestedWidth: 110, offset: 3 }}>
          <View collapsable={false} style={styles.pinSnapshot}>
            <MapPin label={pickedPoint.caption || '추가할 곳'} status="before" active showLabel={false} />
          </View>
        </naver.NaverMapMarkerOverlay> : null}
        {searchPin ? <naver.NaverMapMarkerOverlay latitude={searchPin.latitude} longitude={searchPin.longitude}
          width={PIN_MARKER_BOX.icon} height={PIN_MARKER_BOX.icon} anchor={PIN_ANCHOR} zIndex={11}
          isHideCollidedSymbols
          caption={{ text: searchPin.caption, align: 'Top', color: colors.accentDark, haloColor: colors.surface, textSize: 13, requestedWidth: 110, offset: 3 }}>
          <View collapsable={false} style={styles.pinSnapshot}>
            <MapPin label={searchPin.caption} status="before" active showLabel={false} />
          </View>
        </naver.NaverMapMarkerOverlay> : null}
        {/* 동선 경로선: 흰 테두리를 먼저 깔고 그 위에 앰버 실선을 그린다(밝은 지도에서도 또렷). */}
        {routeSegments.map((segment) => (
          <naver.NaverMapPolylineOverlay
            key={`${segment.key}:outline`}
            coords={segment.coords}
            width={8}
            color={colors.surface}
            capType="Round"
            joinType="Round"
          />
        ))}
        {routeSegments.map((segment) => (
          <naver.NaverMapPolylineOverlay
            key={`${segment.key}:line`}
            coords={segment.coords}
            width={4}
            color={colors.accent}
            capType="Round"
            joinType="Round"
          />
        ))}
        {routeMode
          ? routeStops.map((stop, index) => (
              <RouteBadge
                Marker={naver.NaverMapMarkerOverlay}
                key={`route:${stop.id}`}
                stop={stop}
                index={typeof stop.badge === 'number' && Number.isFinite(stop.badge) ? Math.round(stop.badge) - 1 : index}
                active={route?.activeId === stop.id}
                colors={colors}
                onPress={handleRouteStopPress}
              />
            ))
          : clustered.singles.map((point) => {
          const place = byId.get(point.id);
          if (!place) return null;
          const active = !searchPin && selectedId === place.id;
          const mode = pinMode(place);
          return (
            <PinMarker
              Marker={naver.NaverMapMarkerOverlay}
              // 키는 id·줌 단계·스냅숏 색 데이터만 쓴다. 핀을 눌러 선택만 바뀔 때는 다시 만들지 않는다(#33).
              key={pinMarkerKey({ id: place.id, mode, visited: place.visited, status: place.status, folderColor: place.folder_color })}
              place={place}
              active={active}
              dimmed={Boolean(selectedId || searchPin) && !active}
              mode={mode}
              photo={mode === 'photo' ? pinPhoto(place) : null}
              colors={colors}
              onSelect={onSelect}
            />
          );
        })}
        {routeMode
          ? null
          : clustered.clusters.map((cluster) => (
              <ClusterMarker Marker={naver.NaverMapMarkerOverlay} key={cluster.id} cluster={cluster} scheme={scheme} onPress={openCluster} />
            ))}
      </naver.NaverMapView>

      {/* 첫 로딩(#40): 지도가 준비되기 전 흰 화면 대신 지도 스켈레톤. */}
      <MapSkeleton visible={!mapReady} />

      {showMyLocationControl && !showMapControls ? (
        <View style={[styles.routeControls, { bottom: controlsBottom }]} pointerEvents="box-none">
          {notice ? (
            <View style={[styles.notice, { backgroundColor: colors.surface }]}>
              <Text kind="tight" style={[styles.noticeText, { color: colors.inkSoft }]} numberOfLines={2}>
                {notice}
              </Text>
            </View>
          ) : null}
          <PressableScale hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={
              trackingMode === 'Face'
                ? '나침반 추적 끄기'
                : trackingMode === 'Follow'
                  ? '한 번 더 누르면 나침반 모드'
                  : '내 위치로 이동'
            }
            accessibilityState={{ busy: locating, selected: trackingMode !== 'None' }}
            onPress={() => void goToMe()}
            style={[
              styles.control,
              { backgroundColor: colors.surface, borderColor: colors.lineStrong },
              trackingMode !== 'None' ? styles.controlActive : null,
            ]}
          >
            {locating ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <Ionicons
                name={trackingMode === 'Face' ? 'compass' : trackingMode === 'Follow' || trackingMode === 'NoFollow' || here ? 'locate' : 'locate-outline'}
                size={20}
                color={trackingMode !== 'None' || here ? MY_LOCATION_COLOR : colors.ink}
              />
            )}
          </PressableScale>
          {showZoomControls ? (
            <View style={[styles.zoomPill, { backgroundColor: colors.surface, borderColor: colors.lineStrong }]} pointerEvents="box-none">
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="지도 확대"
                hitSlop={6}
                onPress={() => zoomBy(1)}
                style={styles.zoomButton}
              >
                <Ionicons name="add" size={20} color={colors.ink} />
              </PressableScale>
              <View style={[styles.zoomDivider, { backgroundColor: colors.line }]} />
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="지도 축소"
                hitSlop={6}
                onPress={() => zoomBy(-1)}
                style={styles.zoomButton}
              >
                <Ionicons name="remove" size={20} color={colors.ink} />
              </PressableScale>
            </View>
          ) : null}
        </View>
      ) : showZoomControls ? (
        <View
          style={[styles.zoomControls, { bottom: controlsBottom + (showMapControls ? 156 : 0), backgroundColor: colors.surface, borderColor: colors.lineStrong }]}
          pointerEvents="box-none"
        >
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="지도 확대"
            hitSlop={6}
            onPress={() => zoomBy(1)}
            style={styles.zoomButton}
          >
            <Ionicons name="add" size={20} color={colors.ink} />
          </PressableScale>
          <View style={[styles.zoomDivider, { backgroundColor: colors.line }]} />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="지도 축소"
            hitSlop={6}
            onPress={() => zoomBy(-1)}
            style={styles.zoomButton}
          >
            <Ionicons name="remove" size={20} color={colors.ink} />
          </PressableScale>
        </View>
      ) : null}

      {showMapControls ? <View style={[styles.controls, { bottom: controlsBottom }]} pointerEvents="box-none">
        {notice ? (
          <View style={[styles.notice, { backgroundColor: colors.surface }]}>
            <Text kind="tight" style={[styles.noticeText, { color: colors.inkSoft }]} numberOfLines={2}>
              {notice}
            </Text>
          </View>
        ) : null}
        <PressableScale hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="전체 핀 보기"
          onPress={fitAll}
          style={[styles.control, { backgroundColor: colors.surface, borderColor: colors.lineStrong }]}
        >
          <Ionicons name="scan-outline" size={20} color={colors.ink} />
        </PressableScale>
        {/* 지도에서 임의 지점 저장(#7): 검색에 없는 팝업·비밀 스팟도 내 장소로. */}
        {onPickPoint ? (
          <PressableScale hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={pickingPoint ? '지점 고르기 취소' : '지도에서 지점 골라 저장'}
            accessibilityState={{ selected: pickingPoint }}
            onPress={onPickPoint}
            style={[styles.control, { backgroundColor: pickingPoint ? colors.ink : colors.surface, borderColor: pickingPoint ? colors.ink : colors.lineStrong }]}
          >
            <Ionicons name={pickingPoint ? 'close' : 'pin-outline'} size={20} color={pickingPoint ? colors.onPrimary : colors.ink} />
          </PressableScale>
        ) : null}
        <PressableScale hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={
            trackingMode === 'Face'
              ? '나침반 추적 끄기'
              : trackingMode === 'Follow'
                ? '한 번 더 누르면 나침반 모드'
                : here ? '내 위치로 이동(지도에 현재 위치 표시 중)' : '내 위치로 이동'
          }
          accessibilityState={{ busy: locating, selected: trackingMode !== 'None' || Boolean(here) }}
          onPress={() => void goToMe()}
          style={[
            styles.control,
            { backgroundColor: colors.surface, borderColor: colors.lineStrong },
            trackingMode !== 'None' || here ? styles.controlActive : null,
          ]}
        >
          {locating ? (
            <ActivityIndicator size="small" color={colors.ink} />
          ) : (
            <Ionicons
              name={trackingMode === 'Face' ? 'compass' : trackingMode === 'Follow' || trackingMode === 'NoFollow' || here ? 'locate' : 'locate-outline'}
              size={20}
              color={trackingMode !== 'None' || here ? MY_LOCATION_COLOR : colors.ink}
            />
          )}
        </PressableScale>
      </View> : null}
    </View>
  );
}

/**
 * 지도 컴포넌트는 memo 다(2026-12-23 성능).
 *
 * 부모(HomeScreen)가 검색어를 칠하거나 시트 상태를 바꿔 다시 그려도, places·onSelect·
 * onTapSymbol·onPressBackground·onPickPoint 같은 props 가 그대로면 지도와 마커 트리를
 * 다시 만들지 않는다. 그려야 할 때만 그린다.
 */
export const PlaceMap = memo(PlaceMapView) as typeof PlaceMapView;

const styles = StyleSheet.create({
  // 전체화면 지도는 네 모서리를 깎지 않는다. 예전에는 둥근 모서리로 잘라 모서리에
  // 바탕색 회색 쐐기가 남았다(2026-12-09 B-3). 둥글게 쓰는 화면은 바깥 틀이 자운다.
  wrapper: { flex: 1 },
  map: { flex: 1 },
  mapSetupNotice: { position: 'absolute', zIndex: 2, left: spacing.md, right: spacing.md, flexDirection: 'row', gap: 8, padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', ...shadow.sm },
  mapSetupText: { ...typography.small, flex: 1, lineHeight: 20 },
  // zIndex: 네이버 지도는 네이티브 뷰라, 같은 부모의 뒤 형제가 지도 위에 오지 못하는 기기가 있다.
  // 도구 버튼은 언제나 지도 위에 있어야 하므로 합성 레이어 순서를 숫자로 고정한다(2026-12-15).
  controls: { position: 'absolute', right: spacing.screen, alignItems: 'flex-end', gap: spacing.sm, zIndex: 3 },
  routeControls: { position: 'absolute', right: spacing.screen, alignItems: 'flex-end', gap: spacing.sm, zIndex: 3 },
  /** 테마를 따르는 `+`/`-` 한 묶음(밤에는 어두운 면 + 옅은 테두리). */
  zoomControls: {
    position: 'absolute',
    right: spacing.screen,
    zIndex: 3,
    width: 44,
    borderRadius: radius.control, borderCurve: 'continuous',
    borderWidth: 1,
    overflow: 'hidden',
  },
  zoomPill: {
    width: 44,
    borderRadius: radius.control, borderCurve: 'continuous',
    borderWidth: 1,
    overflow: 'hidden',
  },
  zoomButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  zoomDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: 8 },
  control: {
    // 2026-12-17 AI 테스터(현식·지은·민지·소라): 42pt 라 손가락 목표(44pt)보다 작았다.
    width: 44,
    height: 44,
    borderRadius: 22, borderCurve: 'continuous',
    // 밝은 지도 위에서 흰 원의 경계가 사라지지 않게 얇은 링을 둘러 둔다(B-6).
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** 현재 위치가 지도에 찍혀 있으면 버튼도 켜진 모양으로 둔다. */
  controlActive: {
    borderWidth: 1,
    borderColor: MY_LOCATION_HALO,
  },
  notice: {
    maxWidth: 220,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.control, borderCurve: 'continuous',
  },
  noticeText: { ...typography.caption, fontFamily: fontFamily.regular, lineHeight: 16 },
  pinSnapshot: {
    width: PIN_MARKER_BOX.icon,
    height: PIN_MARKER_BOX.icon,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
});
