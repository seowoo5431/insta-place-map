import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Place } from '../api/types';
import { colors, radius, spacing, typography } from '../styles/theme';

export interface SchematicMapProps {
  places: Place[];
  onSelect: (place: Place) => void;
  selectedId?: string | null;
}

/**
 * 좌표만으로 그리는 오프라인 지도.
 * Android 에 Google Maps 키를 넣지 않은 빌드에서도 핀 위치를 볼 수 있게 한다.
 * (웹 MVP 가 타일이 막혔을 때 쓰는 도식 지도와 같은 역할)
 */
export function SchematicMap({ places, onSelect, selectedId = null }: SchematicMapProps) {
  const pinned = places.filter((place) => place.lat !== null && place.lng !== null);
  if (pinned.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>좌표가 있는 장소가 아직 없어요.</Text>
      </View>
    );
  }

  const lats = pinned.map((place) => place.lat as number);
  const lngs = pinned.map((place) => place.lng as number);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const spanLat = Math.max(maxLat - minLat, 0.01);
  const spanLng = Math.max(maxLng - minLng, 0.01);

  return (
    <View style={styles.canvas}>
      <View style={styles.gridLineH} />
      <View style={styles.gridLineV} />
      {pinned.map((place) => {
        const left = ((place.lng as number) - minLng) / spanLng;
        const top = 1 - ((place.lat as number) - minLat) / spanLat;
        const active = place.id === selectedId;
        return (
          <Pressable
            key={place.id}
            accessibilityRole="button"
            accessibilityLabel={place.name}
            onPress={() => onSelect(place)}
            style={[styles.pin, { left: `${16 + left * 68}%`, top: `${12 + top * 68}%` }, active ? styles.pinActive : null]}
          >
            <Text style={styles.pinLabel} numberOfLines={1}>
              {place.name}
            </Text>
          </Pressable>
        );
      })}
      <Text style={styles.note}>오프라인 도식 지도 · 핀 {pinned.length}곳</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    borderRadius: radius.lg,
    backgroundColor: '#EDE9E1',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
  },
  gridLineH: { position: 'absolute', top: '50%', left: 0, right: 0, height: 1, backgroundColor: '#DFD9CD' },
  gridLineV: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, backgroundColor: '#DFD9CD' },
  pin: {
    position: 'absolute',
    maxWidth: 120,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  pinActive: { backgroundColor: colors.accent },
  pinLabel: { ...typography.micro, color: colors.ink, fontWeight: '700' },
  note: { position: 'absolute', bottom: spacing.sm, right: spacing.md, ...typography.micro, color: colors.inkFaint },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EDE9E1', borderRadius: radius.lg },
  emptyText: { ...typography.small, color: colors.inkSoft },
});
