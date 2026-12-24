import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { PressableScale } from './PressableScale';
import type { MapPinPlace } from './PlaceMap';
import { folderColorValue, radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { MapPin, MAP_PIN_MAX_WIDTH, PIN_WITH_LABEL_HEIGHT } from './MapPin';
import { hasUsableCoordinates } from '../utils/mapAvailability';
import { fitRegionToPoints } from '../utils/mapCluster';
import { PHOTO_PIN_WIDTH, photoUri, primaryPhoto } from '../utils/photos';
import { AppText as Text } from './AppText';

export interface SchematicMapProps<T extends MapPinPlace> {
  places: T[];
  onSelect: (place: T) => void;
  selectedId?: string | null;
  photoBaseUrl?: string;
  /** 지도 빈 곳(핀 밖)을 탭했을 때 — 핀 미리보기 카드를 닫는 데 쓴다. */
  onPressBackground?: () => void;
}

/**
 * 좌표만으로 그리는 오프라인 지도.
 * 네이버 지도 SDK나 인증 설정이 없어도 핀 위치를 볼 수 있게 한다.
 * (웹 MVP 가 타일이 막혔을 때 쓰는 도식 지도와 같은 역할)
 *
 * 바탕·격자선은 화이트 미니멀 토큰(#F6F7F9 / #ECEEF2)을 쓰고,
 * 핀은 네이티브 지도와 같은 `MapPin` 을 쓴다(핀의 아래 끝이 좌표를 가리킨다).
 */
export function SchematicMap<T extends MapPinPlace>({ places, onSelect, selectedId = null, onPressBackground, photoBaseUrl }: SchematicMapProps<T>) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const pinned = places.filter(hasUsableCoordinates);
  if (pinned.length === 0) {
    return (
      <View style={styles.empty}>
        <Text kind="tight" style={styles.emptyText}>위치를 정한 장소가 아직 없어요.</Text>
      </View>
    );
  }

  // 최소 범위를 실제 좌표 중심에 맞춘다. 한 핀이 왼쪽 아래 시트 뒤로 밀리지 않게 한다.
  const focused = pinned.find((place) => place.id === selectedId);
  const region = fitRegionToPoints((focused ? [focused] : pinned).map((place) => ({
    id: place.id, latitude: place.lat as number, longitude: place.lng as number,
  })))!;

  return (
    <View style={styles.canvas}>
      <View style={styles.gridLineH} />
      <View style={styles.gridLineV} />
      {/* 핀 아래 깔리는 빈 곳 터치판 — 핀을 누르면 핀의 Pressable 이 먼저 받는다. */}
      {onPressBackground ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="지도 빈 곳"
          onPress={onPressBackground}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {pinned.map((place) => {
        const left = 0.5 + ((place.lng as number) - region.longitude) / region.longitudeDelta;
        const top = 0.5 - ((place.lat as number) - region.latitude) / region.latitudeDelta;
        const active = place.id === selectedId;
        const photo = primaryPhoto(place.photos);
        const mode = photo && photoBaseUrl ? 'photo' : 'icon';
        return (
          <PressableScale
            key={place.id}
            accessibilityRole="button"
            accessibilityLabel={place.name}
            accessibilityState={{ selected: active }}
            hitSlop={8}
            hapticKind="select"
            intensity="chip"
            onPress={() => onSelect(place)}
            style={[
              styles.pin,
              { left: `${12 + left * 74}%`, top: `${10 + top * 74}%`, transform: [{ translateX: -MAP_PIN_MAX_WIDTH / 2 }, { translateY: -PIN_WITH_LABEL_HEIGHT }] },
            ]}
          >
            <MapPin label={place.name} status={place.visited ? 'visited' : (place.status ?? 'before')}
              category={place.category} color={folderColorValue(place.folder_color)} active={active}
              mode={mode} photoUri={photo && photoBaseUrl ? photoUri(photoBaseUrl, photo, { width: PHOTO_PIN_WIDTH }) : null} />
          </PressableScale>
        );
      })}
      <Text kind="tight" style={styles.note}>오프라인 도식 지도 · 핀 {pinned.length}곳</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  canvas: {
    flex: 1,
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.card,
    overflow: 'hidden',
  },
  gridLineH: { position: 'absolute', top: '50%', left: 0, right: 0, height: 1, backgroundColor: colors.line },
  gridLineV: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, backgroundColor: colors.line },
  pin: {
    position: 'absolute',
    width: MAP_PIN_MAX_WIDTH,
    height: PIN_WITH_LABEL_HEIGHT,
    alignItems: 'center',
    // 핀(동그라미)의 아래 끝이 좌표에 오도록 왼쪽 절반·전체 높이만큼 당긴다.
    // 높이를 고정해 두어 이름표 유무·핀 단계(점·아이콘·사진)와 상관없이 아래 끝이 같다.
    justifyContent: 'flex-end',
  },
  note: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.md,
    ...typography.caption,
    color: colors.inkFaint,
    fontFamily: fontFamily.regular,
  },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderRadius: radius.card, borderCurve: 'continuous' },
  emptyText: { ...typography.small, color: colors.inkSoft },
});
