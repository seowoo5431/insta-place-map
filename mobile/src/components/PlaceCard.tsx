import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';
import { folderColorValue, radius, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { formatPrice } from '../utils/shareInput';
import { PHOTO_LIST_WIDTH, cardMemo, photoUri, primaryPhoto } from '../utils/photos';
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

/**
 * 목록·지도 하단 시트의 장소 카드(쏙핀식, 2026-12-08).
 *
 * [폴더 색 세로 막대] [둥근 사각형 사진] [이름 / 카테고리 / 주소] 한 줄 가로 카드.
 * 사진이 없으면 같은 자리에 카테고리 아이콘 타일을 둬서 목록이 흔들리거나 깨지지 않는다.
 * 한줄 메모와 메뉴 검색 강조는 카드를 키우지 않도록 주소 아래 한 줄로만 남긴다.
 */
export function PlaceCard({ place, onPress, baseUrl = '' }: PlaceCardProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const photo = primaryPhoto(place.photos);
  const distance = distanceBadge(place);
  const visited = place.status === 'visited';
  const meta = [place.category, place.sub_category ?? place.station, place.region].filter(Boolean).join(' · ');
  const address = place.address || '위치 정보 없음';
  // 메모 > 메뉴 검색 강조 > AI 요약 한 줄 순. 둘째 줄까지만 쓴다(카드 높이 고정).
  const memo = cardMemo(place.note, place.ai_summary?.headline ?? place.summary);
  const menuMatch = place.menu_matches?.length
    ? place.menu_matches.map((menu) => [menu.name, formatMenuPrice(menu.price)].filter(Boolean).join(' ')).join(' · ')
    : null;
  const menuPrice = place.menus.find((menu) => menu.price !== null)?.price ?? null;
  const folderColor = folderColorValue(place.folder_color) ?? colors.lineStrong;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[place.name, place.category, place.address || place.region, visited ? '다녀온 곳' : null]
        .filter(Boolean).join(', ')}
      onPress={onPress}
      style={styles.card}
    >
      <View style={[styles.folderBar, { backgroundColor: folderColor }]} accessibilityElementsHidden importantForAccessibility="no" />
      {photo && baseUrl ? (
        <AppImage
          uri={photoUri(baseUrl, photo, { width: PHOTO_LIST_WIDTH })}
          style={styles.thumb}
          tintSeed={photo.id ?? place.id}
          accessibilityLabel={photo.caption || `${place.name} 사진`}
          fallback={<View style={styles.thumbFill}><Ionicons name={categoryIcon(place.category)} size={22} color={colors.inkFaint} /></View>}
        />
      ) : (
        <View style={[styles.thumb, styles.thumbMark]}>
          <Ionicons name={categoryIcon(place.category)} size={22} color={colors.inkSoft} />
        </View>
      )}
      <View style={styles.body}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>{place.name}</Text>
          {place.is_sample ? <Text kind="tight" style={styles.sampleBadge}>샘플</Text> : null}
          {visited ? <Ionicons name="checkmark-circle" size={14} color={colors.mint} accessibilityLabel="다녀온 곳" /> : null}
        </View>
        <Text style={styles.meta} numberOfLines={1}>{meta || '카테고리 없음'}</Text>
        <Text style={styles.address} numberOfLines={1}>{address}</Text>
        {menuMatch ? (
          <Text kind="tight" style={styles.menuMatch} numberOfLines={1}>메뉴 · {menuMatch}</Text>
        ) : memo ? (
          <Text style={styles.memo} numberOfLines={1}>{memo}</Text>
        ) : menuPrice !== null ? (
          <Text kind="tight" style={styles.menuMatch} numberOfLines={1}>메뉴 {formatPrice(menuPrice)}~</Text>
        ) : null}
      </View>
      {distance ? (
        <View style={styles.trailing} accessibilityLabel={`거리 ${distance}`}>
          <View style={styles.distance}>
            <Ionicons name="navigate" size={10} color={colors.peanutDeep} />
            <Text kind="tight" style={styles.distanceText}>{distance}</Text>
          </View>
        </View>
      ) : place.rating > 0 ? (
        <View style={styles.trailing} accessibilityLabel={`별점 ${place.rating}`}>
          <Ionicons name="star" size={12} color={colors.warn} />
          <Text kind="tight" style={styles.ratingText}>{place.rating}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // 테두리 없는 라이트그레이 면 한 장. 그림자도 쓰지 않는다.
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.md,
    overflow: 'hidden',
    paddingRight: spacing.md,
    paddingVertical: 10,
    gap: 10,
  },
  // 폴더 색 세로 막대: 카드 왼쪽 끝에서 위아래로 꽉 찬다(어느 폴더에 담았는지 한눈에).
  folderBar: { width: 3, alignSelf: 'stretch' },
  thumb: {
    width: 62,
    height: 62,
    borderRadius: 16,
    backgroundColor: colors.surfaceMuted,
    marginLeft: 2,
  },
  thumbMark: { alignItems: 'center', justifyContent: 'center' },
  thumbFill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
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
  meta: { ...typography.small, color: colors.inkSoft },
  address: { ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkFaint, fontWeight: '400' },
  menuMatch: { ...typography.micro, color: colors.peanutDeep, fontWeight: '800' },
  memo: { ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkSoft, fontWeight: '400' },
  trailing: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  distance: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.peanutSoft,
  },
  distanceText: { ...typography.micro, color: colors.peanutDeep, fontWeight: '700' },
  ratingText: { ...typography.micro, color: colors.inkSoft },
});
