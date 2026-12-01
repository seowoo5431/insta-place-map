import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { PressableScale } from './PressableScale';
import { colors, radius, spacing, typography } from '../theme';
import { formatPrice } from '../utils/shareInput';

/** 카테고리는 이모지 대신 얇은 선 아이콘 한 개로 표시한다. */
export const CATEGORY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  식당: 'restaurant-outline',
  카페: 'cafe-outline',
  디저트: 'ice-cream-outline',
  바: 'wine-outline',
  기타: 'location-outline',
};

export function categoryIcon(category: string | null | undefined): keyof typeof Ionicons.glyphMap {
  return (category ? CATEGORY_ICON[category] : undefined) ?? 'location-outline';
}

export interface PlaceCardProps {
  place: Place;
  onPress: () => void;
}

export function PlaceCard({ place, onPress }: PlaceCardProps) {
  const menus = place.menus.slice(0, 2);
  const priceLead = menus.find((menu) => menu.price !== null)?.price ?? null;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${place.name} ${place.region ?? ''}`}
      onPress={onPress}
      style={styles.card}
    >
      <View style={styles.head}>
        <View style={styles.categoryMark}>
          <Ionicons name={categoryIcon(place.category)} size={16} color={colors.inkSoft} />
        </View>
        <View style={styles.headText}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {place.name}
            </Text>
            {place.is_sample ? <Text style={styles.sampleBadge}>샘플</Text> : null}
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {[place.region, place.station, priceLead !== null ? `${formatPrice(priceLead)}~` : null]
              .filter(Boolean)
              .join(' · ') || '위치 정보 없음'}
          </Text>
        </View>
        {place.rating > 0 ? (
          <View style={styles.rating}>
            <Ionicons name="star" size={12} color={colors.warn} />
            <Text style={styles.ratingText}>{place.rating}</Text>
          </View>
        ) : null}
      </View>

      {place.summary ? (
        <Text style={styles.summary} numberOfLines={2}>
          {place.summary}
        </Text>
      ) : null}

      <View style={styles.footer}>
        <View style={styles.tags}>
          {place.tags.slice(0, 3).map((tag) => (
            <Text key={tag} style={styles.tag}>
              {tag}
            </Text>
          ))}
        </View>
        <View style={[styles.status, place.status === 'visited' ? styles.statusVisited : null]}>
          <Text style={[styles.statusText, place.status === 'visited' ? styles.statusTextVisited : null]}>
            {place.status === 'visited' ? '다녀온 곳' : '가고 싶은 곳'}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // 테두리 없이 라이트그레이 면 하나. 그림자도 쓰지 않는다.
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.screen,
    gap: spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  categoryMark: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  sampleBadge: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  meta: { ...typography.small, color: colors.inkFaint },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  ratingText: { ...typography.micro, color: colors.inkSoft },
  summary: { ...typography.small, color: colors.inkSoft, lineHeight: 20 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, flex: 1 },
  tag: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
    fontWeight: '500',
  },
  status: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  statusVisited: { backgroundColor: colors.mintSoft },
  statusText: { ...typography.micro, color: colors.inkSoft },
  statusTextVisited: { color: colors.mintDeep },
});
