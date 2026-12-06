import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';
import { radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { visitDateLabel } from '../utils/visitRecord';
import { formatPrice } from '../utils/shareInput';
import { PHOTO_THUMB_WIDTH, cardMemo, photoUri, primaryPhoto } from '../utils/photos';
import { distanceBadge } from '../utils/nearSort';
import { formatMenuPrice } from '../utils/menuSearch';

/** 카테고리는 이모지 대신 얇은 선 아이콘 한 개로 표시한다. */
export const CATEGORY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  맛집: 'restaurant-outline',
  카페: 'cafe-outline',
  술집: 'wine-outline',
  쇼핑: 'bag-handle-outline',
  숙소: 'bed-outline',
  기타: 'location-outline',
};

export function categoryIcon(category: string | null | undefined): keyof typeof Ionicons.glyphMap {
  return (category ? CATEGORY_ICON[category] : undefined) ?? 'location-outline';
}

export interface PlaceCardProps {
  place: Place;
  onPress: () => void;
  /** 사진 상대 주소(`/api/photos/…`)를 절대 주소로 만들 때 쓰는 서버 주소. */
  baseUrl?: string;
}

export function PlaceCard({ place, onPress, baseUrl = '' }: PlaceCardProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const menus = place.menus.slice(0, 2);
  const priceLead = menus.find((menu) => menu.price !== null)?.price ?? null;
  const photo = primaryPhoto(place.photos);
  // 메모 > AI 요약 한 줄 > 소개 순으로 카드에 보여 준다(왜 저장했는지가 먼저).
  const memo = cardMemo(place.note, place.ai_summary?.headline ?? place.summary);
  const distance = distanceBadge(place);

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${place.name} ${place.region ?? ''}`}
      onPress={onPress}
      style={styles.card}
    >
      <View style={styles.head}>
        {photo && baseUrl ? (
          <AppImage
            uri={photoUri(baseUrl, photo, { width: PHOTO_THUMB_WIDTH })}
            style={styles.thumb}
            tintSeed={photo.id ?? place.id}
            accessibilityLabel={photo.caption || `${place.name} 사진`}
          />
        ) : (
          <View style={styles.categoryMark}>
            <Ionicons name={categoryIcon(place.category)} size={16} color={colors.inkSoft} />
          </View>
        )}
        <View style={styles.headText}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {place.name}
            </Text>
            {place.is_sample ? <Text kind="tight" style={styles.sampleBadge}>샘플</Text> : null}
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {[place.region, place.sub_category ?? place.station, priceLead !== null ? `${formatPrice(priceLead)}~` : null]
              .filter(Boolean)
              .join(' · ') || '위치 정보 없음'}
          </Text>
        </View>
        {distance ? (
          <View style={styles.distance} accessibilityLabel={`거리 ${distance}`}>
            <Ionicons name="navigate" size={11} color={colors.peanutDeep} />
            <Text kind="tight" style={styles.distanceText}>{distance}</Text>
          </View>
        ) : null}
        {place.rating > 0 ? (
          <View style={styles.rating}>
            <Ionicons name="star" size={12} color={colors.warn} />
            <Text kind="tight" style={styles.ratingText}>{place.rating}</Text>
          </View>
        ) : null}
      </View>

      {place.menu_matches?.length ? (
        <Text style={styles.menuMatch} numberOfLines={1}>
          메뉴 · {place.menu_matches
            .map((menu) => [menu.name, formatMenuPrice(menu.price)].filter(Boolean).join(' '))
            .join(' · ')}
        </Text>
      ) : null}
      {memo ? (
        <Text style={place.note ? styles.memo : styles.summary} numberOfLines={2}>
          {memo}
        </Text>
      ) : null}

      <View style={styles.footer}>
        <View style={styles.tags}>
          {place.tags.slice(0, 3).map((tag) => (
            <Text kind="tight" key={tag} style={styles.tag}>
              {tag}
            </Text>
          ))}
        </View>
        <View style={[styles.status, place.status === 'visited' ? styles.statusVisited : null]}>
          <Text kind="tight" style={[styles.statusText, place.status === 'visited' ? styles.statusTextVisited : null]}>
            {place.status === 'visited' ? ['다녀온 곳', visitDateLabel(place.visited_at)].filter(Boolean).join(' · ') : '가고 싶은 곳'}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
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
  thumb: { width: 44, height: 44, borderRadius: 12, backgroundColor: colors.surfaceMuted },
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
  distance: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.peanutSoft,
  },
  menuMatch: {
    ...typography.micro, color: colors.peanutDeep, fontWeight: '800',
    backgroundColor: colors.peanutSoft, borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 4,
    alignSelf: 'flex-start', overflow: 'hidden',
  },
  distanceText: { ...typography.micro, color: colors.peanutDeep, fontWeight: '700' },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  ratingText: { ...typography.micro, color: colors.inkSoft },
  summary: { ...typography.small, color: colors.inkSoft, lineHeight: 20 },
  memo: { ...typography.small, color: colors.ink, lineHeight: 20, fontWeight: '600' },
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
