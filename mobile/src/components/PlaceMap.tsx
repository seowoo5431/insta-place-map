import { useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import Constants from 'expo-constants';

import type { Place } from '../api/types';
import { colors, radius } from '../styles/theme';
import { SchematicMap } from './SchematicMap';

const SEOUL: Region = {
  latitude: 37.5563,
  longitude: 126.97,
  latitudeDelta: 0.06,
  longitudeDelta: 0.06,
};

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
 * iOS 는 Apple Maps(키 불필요), Android 는 Google Maps 키가 있을 때만 네이티브 지도를 쓴다.
 * 키가 없는 Android 빌드(개발 빌드 기본값)에서는 도식 지도로 대체해 화면이 비지 않게 한다.
 */
export function PlaceMap({ places, onSelect, selectedId = null }: PlaceMapProps) {
  const pinned = useMemo(() => places.filter((place) => place.lat !== null && place.lng !== null), [places]);
  const useNativeMap = Platform.OS === 'ios' || Boolean(googleMapsKey());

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
        {pinned.map((place) => (
          <Marker
            key={place.id}
            coordinate={{ latitude: place.lat as number, longitude: place.lng as number }}
            title={place.name}
            description={[place.region, place.summary].filter(Boolean).join(' · ') || undefined}
            pinColor={place.status === 'visited' ? colors.mint : colors.accent}
            opacity={selectedId && selectedId !== place.id ? 0.7 : 1}
            onPress={() => onSelect(place)}
          />
        ))}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1, borderRadius: radius.lg, overflow: 'hidden' },
  map: { flex: 1 },
});
