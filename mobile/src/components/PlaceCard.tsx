import { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import type { Place, PlacePhoto } from '../api/types';
import { AppImage } from './AppImage';
import { PressableScale } from './PressableScale';
import { folderColorValue, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { formatPrice } from '../utils/shareInput';
import { PHOTO_LIST_WIDTH, cardMemo, photoUri, primaryPhoto } from '../utils/photos';
import { venuePhotoUri } from '../utils/venuePhotoGallery';
import { cachedVenuePhotos } from '../services/venueInfo';
import { subscribeVenueInfo } from '../services/venueInfoCache';
import type { ApiClient } from '../api/client';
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
  /**
   * 가게 대표 사진(네이버 플레이스)을 함께 그릴 클라이언트.
   *
   * 2026-12-17 실기기: 내가 올린 사진이 없는 가게는 목록이 전부 기본 아이콘이었다. 상세·동선과
   * 같은 경로(`useVenuePhotos`)로 가게 사진을 받아 카드에도 그린다(없으면 지금처럼 아이콘).
   */
  api?: ApiClient | null;
}

/**
 * 목록·지도 하단 시트의 장소 카드(쏙핀식, 2026-12-12 개편).
 *
 * 쏙핀의 목록처럼 **회색 카드 상자를 걷어 내고 흰 바탕 위의 줄**로 그린다.
 * [폴더 색 세로 막대] [둥근 사각형 사진] [이름 / 카테고리·지역 / 주소] [거리] 를 한 줄에 두고,
 * 줄 사이는 1px 헤어라인으로만 나눈다(카드가 많아도 화면이 답답해지지 않는다).
 * 사진이 없으면 같은 자리에 카테고리 아이콘 타일을 둬서 목록이 흔들리거나 깨지지 않는다.
 * 한줄 메모와 메뉴 검색 강조는 줄을 키우지 않도록 주소 아래 한 줄로만 남긴다.
 */
export const PlaceCard = memo(function PlaceCard({ place, onPress, baseUrl = '', api = null }: PlaceCardProps) {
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
      intensity="card"
      hapticKind="soft"
      style={styles.card}
    >
      <View style={[styles.folderBar, { backgroundColor: folderColor }]} accessibilityElementsHidden importantForAccessibility="no" />
      <PlaceCardThumb place={place} photo={photo} baseUrl={baseUrl} api={api} styles={styles} />
      <View style={styles.body}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>{place.name}</Text>
          {place.is_sample ? <Text kind="tight" style={styles.sampleBadge}>샘플</Text> : null}
          {visited ? <Ionicons name="checkmark-circle" size={16} color={colors.mint} accessibilityLabel="다녀온 곳" /> : null}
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
            <Ionicons name="navigate" size={16} color={colors.accent} />
            <Text kind="tight" style={styles.distanceText}>{distance}</Text>
          </View>
        </View>
      ) : place.rating > 0 ? (
        <View style={styles.trailing} accessibilityLabel={`별점 ${place.rating}`}>
          <Ionicons name="star" size={16} color={colors.accent} />
          <Text kind="tight" style={styles.ratingText}>{place.rating}</Text>
        </View>
      ) : null}
    </PressableScale>
  );
});

/**
 * 카드 왼쪽 사진 한 칸: 내 사진 → 가게 대표 사진(네이버) → 카테고리 아이콘 순.
 * 사진이 늦게 와도 카드 높이가 흔들리지 않게 자리(62px)는 늘 같다.
 */
function PlaceCardThumb({ place, photo, baseUrl, api, styles }: {
  place: Place;
  photo: Pick<PlacePhoto, 'id' | 'url' | 'caption'> | null;
  baseUrl: string;
  api?: ApiClient | null;
  styles: ReturnType<typeof makeStyles>;
}) {
  const colors = useThemeColors();
  const own = photo && baseUrl ? photoUri(baseUrl, photo, { width: PHOTO_LIST_WIDTH }) : null;
  // 목록은 수십 줄이라 줄마다 요청을 내면 네이버 한도(분당 30회)에 걸린다. **이미 받아 둔 사진만**
  // 쓰고, 홈이 백그라운드에서 받아 캐시에 담으면(venueWarmup) 그때 다시 그린다.
  const [venueUri, setVenueUri] = useState<string | null>(() => venuePhotoUri(cachedVenuePhotos(place.id)?.urls[0], baseUrl, 240));
  useEffect(() => {
    if (own || !api) return undefined;
    const sync = () => setVenueUri(venuePhotoUri(cachedVenuePhotos(place.id)?.urls[0], baseUrl, 240));
    sync();
    return subscribeVenueInfo(sync);
  }, [api, baseUrl, own, place.id]);
  const uri = own ?? venueUri;
  if (uri) {
    return (
      <AppImage
        uri={uri}
        style={styles.thumb}
        tintSeed={photo?.id ?? place.id}
        accessibilityLabel={photo?.caption || `${place.name} 사진`}
        fallback={<View style={styles.thumbFill}><Ionicons name={categoryIcon(place.category)} size={24} color={colors.inkFaint} /></View>}
      />
    );
  }
  return (
    <View style={[styles.thumb, styles.thumbMark]}>
      <Ionicons name={categoryIcon(place.category)} size={24} color={colors.inkSoft} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  // 쏙핀식 목록 줄: 흰 바탕 + 아래 헤어라인 하나. 그림자·상자 없음.
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 72,
    backgroundColor: colors.surface,
    paddingRight: spacing.sm,
    paddingVertical: 4,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  // 폴더 색 세로 막대: 카드 왼쪽 끝에서 위아래로 꽉 찬다(어느 폴더에 담았는지 한눈에).
  folderBar: { width: 4, alignSelf: 'stretch' },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 16, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
    marginLeft: 2,
  },
  thumbMark: { alignItems: 'center', justifyContent: 'center' },
  thumbFill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  sampleBadge: {
    ...typography.caption,
    color: colors.inkSoft,
    backgroundColor: colors.surface,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 8, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  meta: { ...typography.small, color: colors.inkSoft },
  address: { ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkFaint, fontFamily: fontFamily.regular },
  menuMatch: { ...typography.caption, color: colors.accent, fontFamily: fontFamily.bold },
  memo: { ...typography.small, fontSize: 12, lineHeight: 17, color: colors.inkSoft, fontFamily: fontFamily.regular },
  trailing: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  // 거리: 쏙핀처럼 오른쪽 끝에 회색 글자만(색 알약을 두지 않아 이름이 먼저 읽힌다).
  distance: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  distanceText: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium, fontVariant: ['tabular-nums'] },
  ratingText: { ...typography.caption, color: colors.inkSoft, fontVariant: ['tabular-nums'] },
});
