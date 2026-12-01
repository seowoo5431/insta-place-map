import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { colors, radius, shadow, spacing, typography } from '../styles/theme';
import { formatPrice } from '../utils/shareInput';

export const CATEGORY_EMOJI: Record<string, string> = {
  식당: '🍽️',
  카페: '☕',
  디저트: '🍰',
  바: '🍷',
  기타: '📍',
};

export interface PlaceCardProps {
  place: Place;
  onPress: () => void;
}

export function PlaceCard({ place, onPress }: PlaceCardProps) {
  const menus = place.menus.slice(0, 2);
  const priceLead = menus.find((menu) => menu.price !== null)?.price ?? null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${place.name} ${place.region ?? ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, shadow.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.head}>
        <Text style={styles.emoji}>{CATEGORY_EMOJI[place.category] ?? '📍'}</Text>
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  pressed: { opacity: 0.9 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  emoji: { fontSize: 22, lineHeight: 26 },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { ...typography.subtitle, color: colors.ink, flexShrink: 1 },
  sampleBadge: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.sm,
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
    color: colors.accentDark,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.sm,
    overflow: 'hidden',
    fontWeight: '600',
  },
  status: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
  },
  statusVisited: { backgroundColor: colors.mintSoft },
  statusText: { ...typography.micro, color: colors.inkSoft },
  statusTextVisited: { color: colors.mint },
});
