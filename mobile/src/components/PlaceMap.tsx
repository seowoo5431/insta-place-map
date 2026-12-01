import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import Constants from 'expo-constants';

import type { Place } from '../api/types';
import { radius } from '../theme';
import { MapPin } from './MapPin';
import { SchematicMap } from './SchematicMap';

const SEOUL: Region = {
  latitude: 37.5563,
  longitude: 126.97,
  latitudeDelta: 0.06,
  longitudeDelta: 0.06,
};

/** 이보다 핀이 많으면 이름표가 겹쳐 지저분해져서 선택된 핀에만 이름을 붙인다. */
const LABEL_LIMIT = 12;

function googleMapsKey(): string | null {
  const extra = Constants.expoConfig?.extra as { googleMapsApiKey?: string } | undefined;
  return extra?.googleMapsApiKey?.trim() || null;
}

export interface PlaceMapProps {
  places: Place[];
  onSelect: (place: Place) => void;
  selectedId?: string | null;
}

/**
 * 커스텀 마커 한 개.
 *
 * `tracksViewChanges` 는 처음 한 번만 켜 두고(마커 뷰를 그리고 크기를 재는 동안) 곧 끈다.
 * 처음부터 끄면 iOS 에서 빈 마커로 남는 경우가 있고, 계속 켜 두면 스크롤할 때마다
 * 뷰를 다시 그려 지도가 버벅인다. 선택이 바뀌면 `key` 가 달라져 새로 그린다.
 */
function PinMarker({
  place,
  active,
  dimmed,
  showLabel,
  onSelect,
}: {
  place: Place;
  active: boolean;
  dimmed: boolean;
  showLabel: boolean;
  onSelect: (place: Place) => void;
}) {
  const [tracks, setTracks] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setTracks(false), 400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Marker
      coordinate={{ latitude: place.lat as number, longitude: place.lng as number }}
      anchor={{ x: 0.5, y: 1 }}
      tracksViewChanges={tracks}
      opacity={dimmed ? 0.72 : 1}
      accessibilityLabel={place.name}
      onPress={() => onSelect(place)}
    >
      <MapPin label={place.name} status={place.status} active={active} showLabel={showLabel} />
    </Marker>
  );
}

/**
 * iOS 는 Apple Maps(키 불필요), Android 는 Google Maps 키가 있을 때만 네이티브 지도를 쓴다.
 * 키가 없는 Android 빌드(개발 빌드 기본값)에서는 도식 지도로 대체해 화면이 비지 않게 한다.
 */
export function PlaceMap({ places, onSelect, selectedId = null }: PlaceMapProps) {
  const pinned = useMemo(() => places.filter((place) => place.lat !== null && place.lng !== null), [places]);
  const useNativeMap = Platform.OS === 'ios' || Boolean(googleMapsKey());
  const showLabels = pinned.length <= LABEL_LIMIT;

  const region = useMemo<Region>(() => {
    if (pinned.length === 0) return SEOUL;
    const lats = pinned.map((place) => place.lat as number);
    const lngs = pinned.map((place) => place.lng as number);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLng + maxLng) / 2,
      latitudeDelta: Math.max((maxLat - minLat) * 1.6, 0.02),
      longitudeDelta: Math.max((maxLng - minLng) * 1.6, 0.02),
    };
  }, [pinned]);

  if (!useNativeMap) {
    return (
      <View style={styles.wrapper}>
        <SchematicMap places={places} onSelect={onSelect} selectedId={selectedId} />
      </View>
    );
  }

  return (
    <View style={styles.wrapper}>
      <MapView style={styles.map} initialRegion={region} showsUserLocation={false} toolbarEnabled={false}>
        {pinned.map((place) => {
          const active = selectedId === place.id;
          return (
            <PinMarker
              // 선택이 바뀌면 마커를 새로 그린다(스냅숏을 다시 뜨게 하는 가장 확실한 방법).
              key={`${place.id}:${active ? 'on' : 'off'}`}
              place={place}
              active={active}
              dimmed={Boolean(selectedId) && !active}
              showLabel={showLabels || active}
              onSelect={onSelect}
            />
          );
        })}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1, borderRadius: radius.lg, overflow: 'hidden' },
  map: { flex: 1 },
});
