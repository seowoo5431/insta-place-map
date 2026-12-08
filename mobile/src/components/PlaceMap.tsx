import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import * as Location from 'expo-location';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';

import type { Place, PlacePhoto } from '../api/types';
import { colors, radius, shadow, spacing, typography } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { photoUri, primaryPhoto } from '../utils/photos';
import { clusterLabel, clusterPins, clusterZoomRegion, fitRegionToPoints, type PinCluster, type PinPoint } from '../utils/mapCluster';
import { MapPin } from './MapPin';
import { PressableScale } from './PressableScale';
import { SchematicMap } from './SchematicMap';
import { canUseNativeMap, hasUsableCoordinates, MAP_SETUP_NOTICE } from '../utils/mapAvailability';

const SEOUL: Region = {
  latitude: 37.5563,
  longitude: 126.97,
  latitudeDelta: 0.06,
  longitudeDelta: 0.06,
};

/** 이보다 핀이 많으면 이름표가 겹쳐 지저분해져서 선택된 핀에만 이름을 붙인다. */
const LABEL_LIMIT = 12;
const MY_LOCATION_DELTA = 0.008;
/** 핀을 눌렀을 때 당겨 볼 범위(현재 범위의 절반, 0.004~0.02도). */
const FOCUS_MIN_DELTA = 0.004;
const FOCUS_MAX_DELTA = 0.02;

function googleMapsKey(): string | null {
  const extra = Constants.expoConfig?.extra as { googleMapsApiKey?: string } | undefined;
  return extra?.googleMapsApiKey?.trim() || null;
}

export type MapPinPlace = Pick<Place, 'id' | 'name' | 'lat' | 'lng' | 'category'> &
  Partial<Pick<Place, 'visited' | 'status'>> & { photos?: Pick<PlacePhoto, 'url'>[] };

export interface PlaceMapProps<T extends MapPinPlace = Place> {
  places: T[];
  onSelect: (place: T) => void;
  selectedId?: string | null;
  /** 지도 위 컨트롤(내 위치·전체 보기)을 띄울 하단 여백. 홈은 시트 높이만큼 비운다. */
  controlsBottom?: number;
  /** 지도 빈 곳(핀 밖)을 탭했을 때. 홈은 시트를 접어 지도만 크게 보여 준다. */
  onPressBackground?: () => void;
  /** 사진 핀 썸네일을 만들 서버 주소(예: `https://pinmap-api.onrender.com`). */
  photoBaseUrl?: string;
  /**
   * 값이 바뀌면 보이는 핀이 모두 들어오게 지도를 맞춘다(카테고리 필터 전환).
   * 필터 문자열을 그대로 넘기면 된다 — 같은 값이면 다시 움직이지 않는다.
   */
  autoFitKey?: string;
}

/**
 * 커스텀 마커 한 개.
 *
 * `tracksViewChanges` 는 처음 한 번만 켜 두고(마커 뷰를 그리고 크기를 재는 동안) 곧 끈다.
 * 처음부터 끄면 iOS 에서 빈 마커로 남는 경우가 있고, 계속 켜 두면 스크롤할 때마다
 * 뷰를 다시 그려 지도가 버벅인다. 선택이 바뀌면 `key` 가 달라져 새로 그린다.
 */
function PinMarker<T extends MapPinPlace>({
  place,
  active,
  dimmed,
  showLabel,
  photoUriValue,
  onSelect,
}: {
  place: T;
  active: boolean;
  dimmed: boolean;
  showLabel: boolean;
  photoUriValue: string | null;
  onSelect: (place: T) => void;
}) {
  const [tracks, setTracks] = useState(true);
  useEffect(() => {
    // 사진은 네트워크에서 늦게 도착하므로 조금 더 기다렸다가 스냅숏을 고정한다.
    const timer = setTimeout(() => setTracks(false), photoUriValue ? 700 : 400);
    return () => clearTimeout(timer);
  }, [photoUriValue]);

  return (
    <Marker
      coordinate={{ latitude: place.lat as number, longitude: place.lng as number }}
      anchor={{ x: 0.5, y: 1 }}
      tracksViewChanges={tracks}
      opacity={dimmed ? 0.72 : 1}
      accessibilityLabel={place.name}
      onPress={() => onSelect(place)}
    >
      <MapPin
        label={place.name}
        status={place.visited ? 'visited' : (place.status ?? 'before')}
        category={place.category}
        active={active}
        showLabel={showLabel}
        photoUri={photoUriValue}
      />
    </Marker>
  );
}

/** 가까이 모인 핀을 대신하는 숫자 배지(`+3`). 누르면 그 일대로 당겨 본다. */
function ClusterMarker({ cluster, onPress }: { cluster: PinCluster; onPress: () => void }) {
  const [tracks, setTracks] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setTracks(false), 400);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Marker
      coordinate={{ latitude: cluster.latitude, longitude: cluster.longitude }}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={tracks}
      accessibilityLabel={`${cluster.count}곳 모여 있음, 눌러서 펼치기`}
      onPress={onPress}
    >
      <View style={styles.cluster}>
        <Text style={styles.clusterText}>{clusterLabel(cluster.count)}</Text>
      </View>
    </Marker>
  );
}

/**
 * iOS 는 Apple Maps(키 불필요), Android 는 Google Maps 키가 있을 때만 네이티브 지도를 쓴다.
 * 키가 없는 Android 빌드(개발 빌드 기본값)에서는 도식 지도로 대체해 화면이 비지 않게 한다.
 *
 * 핀맵 스타일: 기본 POI·나침반·건물 외곽선을 꺼서 내가 저장한 카테고리 핀만 돋보이게 하고,
 * 오른쪽 아래에 '내 위치'·'전체 핀 보기' 버튼을 둔다.
 *
 * - 사진이 있는 곳은 핀 원 안에 썸네일을 넣고 카테고리 색 테두리로 업종을 구분한다.
 * - 멀리서 보면 가까운 핀을 `+N` 배지로 묶고, 누르면 그 일대로 부드럽게 줌인한다.
 * - 핀을 누르면 그 위치로 지도가 부드럽게 이동한다(선택 핀은 배지에 숨기지 않는다).
 */
export function PlaceMap<T extends MapPinPlace>({
  places,
  onSelect,
  selectedId = null,
  controlsBottom = 180,
  onPressBackground,
  photoBaseUrl = '',
  autoFitKey,
}: PlaceMapProps<T>) {
  const mapRef = useRef<MapView | null>(null);
  // 동작 줄이기·사용자 토글이 켜져 있으면 지도 이동은 애니메이션 없이 즉시 끝낸다.
  const { animated: motionOn } = useMotionSettings();
  const duration = useCallback((ms: number) => (motionOn ? ms : 0), [motionOn]);
  const pinned = useMemo(() => places.filter(hasUsableCoordinates), [places]);
  const useNativeMap = canUseNativeMap(Platform.OS, googleMapsKey());
  const showLabels = pinned.length <= LABEL_LIMIT;
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewport, setViewport] = useState({ latitudeDelta: SEOUL.latitudeDelta, longitudeDelta: SEOUL.longitudeDelta });

  const points = useMemo<PinPoint[]>(
    () => pinned.map((place) => ({ id: place.id, latitude: place.lat as number, longitude: place.lng as number })),
    [pinned],
  );

  const region = useMemo<Region>(() => {
    return fitRegionToPoints(points, { padding: 1.6, minDelta: 0.02 }) ?? SEOUL;
  }, [points]);

  const clustered = useMemo(
    () => clusterPins(points, { latitudeDelta: viewport.latitudeDelta, focusId: selectedId }),
    [points, selectedId, viewport.latitudeDelta],
  );
  const byId = useMemo(() => new Map(pinned.map((place) => [place.id, place])), [pinned]);

  const fitAll = useCallback(() => {
    if (!mapRef.current) return;
    mapRef.current.animateToRegion(fitRegionToPoints(points, { padding: 1.6, minDelta: 0.02 }) ?? SEOUL, duration(320));
  }, [duration, points]);

  // 카테고리·상태 필터가 바뀌면 보이는 핀이 화면에 쏙 들어오게 맞춘다.
  const lastFitKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (autoFitKey === undefined) return;
    if (lastFitKey.current === autoFitKey) return;
    lastFitKey.current = autoFitKey;
    const fit = fitRegionToPoints(points, { padding: 1.6, minDelta: 0.02, singleDelta: 0.008 });
    if (fit && mapRef.current) mapRef.current.animateToRegion(fit, duration(380));
  }, [autoFitKey, duration, points]);

  /** 핀을 누르면 그 자리로 부드럽게 이동하고, 선택 핀은 배지보다 위에 남긴다. */
  const selectPlace = useCallback(
    (place: T) => {
      onSelect(place);
      const delta = Math.min(FOCUS_MAX_DELTA, Math.max(FOCUS_MIN_DELTA, viewport.latitudeDelta * 0.5));
      mapRef.current?.animateToRegion(
        {
          latitude: place.lat as number,
          longitude: place.lng as number,
          latitudeDelta: delta,
          longitudeDelta: Math.min(FOCUS_MAX_DELTA, Math.max(FOCUS_MIN_DELTA, viewport.longitudeDelta * 0.5)),
        },
        duration(320),
      );
    },
    [duration, onSelect, viewport.latitudeDelta, viewport.longitudeDelta],
  );

  const openCluster = useCallback((cluster: PinCluster) => {
    mapRef.current?.animateToRegion(clusterZoomRegion(cluster, viewport), duration(360));
  }, [duration, viewport]);

  /** 내 위치로 이동. 권한이 없으면 조용히 한 줄 안내만 남긴다(지도는 그대로). */
  const goToMe = useCallback(async () => {
    if (locating) return;
    setLocating(true);
    setNotice(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setNotice('위치 권한을 허용하면 내 위치로 이동할 수 있어요.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      mapRef.current?.animateToRegion(
        {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          latitudeDelta: MY_LOCATION_DELTA,
          longitudeDelta: MY_LOCATION_DELTA,
        },
        duration(420),
      );
    } catch {
      setNotice('현재 위치를 확인하지 못했어요.');
    } finally {
      setLocating(false);
    }
  }, [duration, locating]);

  if (!useNativeMap) {
    return (
      <View style={styles.wrapper}>
        <View style={[styles.mapSetupNotice, { bottom: controlsBottom + spacing.md }]} accessibilityRole="alert">
          <Ionicons name="information-circle-outline" size={18} color={colors.inkSoft} />
          <Text style={styles.mapSetupText}>{MAP_SETUP_NOTICE}</Text>
        </View>
        <SchematicMap
          places={places}
          onSelect={onSelect}
          selectedId={selectedId}
          onPressBackground={onPressBackground}
        />
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={region}
        showsUserLocation={false}
        toolbarEnabled={false}
        showsPointsOfInterests={false}
        showsCompass={false}
        showsBuildings={false}
        showsTraffic={false}
        pitchEnabled={false}
        onPress={() => onPressBackground?.()}
        onRegionChangeComplete={(next) => {
          setViewport((current) =>
            Math.abs(current.latitudeDelta - next.latitudeDelta) > 1e-6 ||
            Math.abs(current.longitudeDelta - next.longitudeDelta) > 1e-6
              ? { latitudeDelta: next.latitudeDelta, longitudeDelta: next.longitudeDelta }
              : current,
          );
        }}
      >
        {clustered.singles.map((point) => {
          const place = byId.get(point.id);
          if (!place) return null;
          const active = selectedId === place.id;
          const photo = primaryPhoto(place.photos);
          return (
            <PinMarker
              // 선택이 바뀌면 마커를 새로 그린다(스냅숏을 다시 뜨게 하는 가장 확실한 방법).
              key={`${place.id}:${active ? 'on' : 'off'}:${place.visited ? 'visited' : (place.status ?? 'before')}`}
              place={place}
              active={active}
              dimmed={Boolean(selectedId) && !active}
              showLabel={showLabels || active}
              photoUriValue={photo && photoBaseUrl ? photoUri(photoBaseUrl, photo) : null}
              onSelect={selectPlace}
            />
          );
        })}
        {clustered.clusters.map((cluster) => (
          <ClusterMarker key={cluster.id} cluster={cluster} onPress={() => openCluster(cluster)} />
        ))}
      </MapView>

      <View style={[styles.controls, { bottom: controlsBottom }]} pointerEvents="box-none">
        {notice ? (
          <View style={styles.notice}>
            <Text style={styles.noticeText} numberOfLines={2}>
              {notice}
            </Text>
          </View>
        ) : null}
        <PressableScale hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="전체 핀 보기"
          onPress={fitAll}
          style={styles.control}
        >
          <Ionicons name="scan-outline" size={19} color={colors.ink} />
        </PressableScale>
        <PressableScale hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="내 위치로 이동"
          accessibilityState={{ busy: locating }}
          onPress={() => void goToMe()}
          style={styles.control}
        >
          {locating ? (
            <ActivityIndicator size="small" color={colors.ink} />
          ) : (
            <Ionicons name="locate-outline" size={19} color={colors.ink} />
          )}
        </PressableScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1, borderRadius: radius.lg, overflow: 'hidden' },
  map: { flex: 1 },
  mapSetupNotice: { position: 'absolute', zIndex: 2, left: spacing.md, right: spacing.md, flexDirection: 'row', gap: 6, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, ...shadow.card },
  mapSetupText: { ...typography.small, color: colors.inkSoft, flex: 1, lineHeight: 20 },
  controls: { position: 'absolute', right: spacing.screen, alignItems: 'flex-end', gap: spacing.sm },
  control: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.floating,
  },
  notice: {
    maxWidth: 220,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    ...shadow.card,
  },
  noticeText: { ...typography.micro, color: colors.inkSoft, fontWeight: '400', lineHeight: 16 },
  cluster: {
    minWidth: 38,
    height: 38,
    paddingHorizontal: 9,
    borderRadius: 19,
    backgroundColor: colors.ink,
    borderWidth: 2.5,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.floating,
  },
  clusterText: { ...typography.small, color: colors.white, fontWeight: '800', fontSize: 12 },
});
