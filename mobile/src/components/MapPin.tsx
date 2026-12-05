import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { PlaceStatus } from '../api/types';
import { colors, radius, shadow, typography } from '../theme';

/**
 * 지도 핀 — iOS 기본 풍선 핀(`MKPinAnnotationView`) 대신 쓰는 작은 커스텀 마커.
 *
 * 핀맵(PindMap)처럼 **카테고리 색 + 작은 아이콘**으로 한눈에 업종을 구분한다.
 * - 맛집 레드오렌지 · 카페 라떼 브라운 · 술집 퍼플 · 쇼핑 민트 · 숙소 블루 · 기타 슬레이트
 * - 다녀온 곳은 오른쪽 위에 작은 초록 체크 배지를 붙인다(색은 카테고리를 유지).
 * - 선택된 핀은 땅콩의 진한 호박색으로 강조한다(아이콘은 흰색).
 * - 이름표: 11px 볼드 한 줄, 최대 너비 96 — 지도 위에서 글자가 넘치지 않게 자른다.
 * - 꼬리(삼각형) 끝이 좌표를 가리키므로 지도에서는 `anchor={{ x: 0.5, y: 1 }}` 로 붙인다.
 *
 * 도식 지도(`SchematicMap`)도 같은 부품을 써서 두 지도의 핀이 똑같이 보이게 한다.
 */
export const PIN_SELECTED = colors.accentDark;
export const PIN_VISITED = '#10B981';

/** 카테고리별 핀 색(핀맵 팔레트). 모르는 카테고리는 슬레이트. */
export const PIN_CATEGORY_COLORS: Record<string, string> = {
  맛집: '#F26444',
  카페: '#8B5E3C',
  술집: '#7C3AED',
  쇼핑: '#10B981',
  숙소: '#3B82F6',
  기타: '#64748B',
};

/** 카테고리 핀 안에 넣는 작은 아이콘. */
export const PIN_CATEGORY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  맛집: 'restaurant',
  카페: 'cafe',
  술집: 'wine',
  쇼핑: 'bag-handle',
  숙소: 'bed',
  기타: 'location',
};

export function pinColorFor(category: string | null | undefined): string {
  return (category ? PIN_CATEGORY_COLORS[category] : undefined) ?? '#64748B';
}

export function pinIconFor(category: string | null | undefined): keyof typeof Ionicons.glyphMap {
  return (category ? PIN_CATEGORY_ICONS[category] : undefined) ?? 'location';
}

/** 이름표 + 머리 + 꼬리 높이(도식 지도에서 좌표에 꼬리 끝을 맞출 때 쓴다). */
export const MAP_PIN_TIP_OFFSET_Y = 48;
export const MAP_PIN_MAX_WIDTH = 96;

export interface MapPinProps {
  label?: string | null;
  status: PlaceStatus;
  /** 핀 색·아이콘을 정하는 업종(핀맵 보완). 없으면 기타. */
  category?: string | null;
  /** 폴더 대표 색(있으면 업종 색 대신 쓴다). 아이콘은 업종을 유지한다. */
  color?: string | null;
  active?: boolean;
  /** 이름표를 붙일지. 핀이 많은 지도에서는 끄고 선택된 핀만 이름을 보여 준다. */
  showLabel?: boolean;
  /** 장소 사진(첫 장)의 절대 주소. 있으면 아이콘 대신 사진 썸네일을 넣는다. */
  photoUri?: string | null;
  style?: StyleProp<ViewStyle>;
}

export function MapPin({
  label,
  status,
  category = null,
  color = null,
  active = false,
  showLabel = true,
  photoUri = null,
  style,
}: MapPinProps) {
  const fill = active ? PIN_SELECTED : (color || pinColorFor(category));
  const name = (label ?? '').trim();
  const withLabel = showLabel && name.length > 0;
  const hasPhoto = Boolean(photoUri);

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      {withLabel ? (
        <View style={[styles.capsule, active ? styles.capsuleActive : null]}>
          <Text
            style={[styles.capsuleText, active ? styles.capsuleTextActive : null]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {name}
          </Text>
        </View>
      ) : null}
      <View style={styles.headWrap}>
        <View
          style={[
            styles.head,
            active ? styles.headActive : null,
            hasPhoto ? { borderColor: fill } : { backgroundColor: fill },
            hasPhoto ? styles.headPhoto : null,
          ]}
        >
          {hasPhoto ? (
            <Image
              source={{ uri: photoUri as string }}
              style={styles.photo}
              accessibilityLabel={`${name || '장소'} 사진`}
            />
          ) : (
            <Ionicons name={pinIconFor(category)} size={active ? 12 : 10} color={colors.white} />
          )}
        </View>
        {status === 'visited' ? (
          <View style={styles.visitedBadge} accessibilityLabel="다녀온 곳">
            <Ionicons name="checkmark" size={7} color={colors.white} />
          </View>
        ) : null}
      </View>
      <View style={[styles.tail, { borderTopColor: fill }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  capsule: {
    maxWidth: MAP_PIN_MAX_WIDTH,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    marginBottom: 3,
    ...shadow.card,
  },
  capsuleActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  capsuleText: { ...typography.micro, fontSize: 11, lineHeight: 14, color: colors.ink, fontWeight: '700' },
  capsuleTextActive: { color: colors.white },
  headWrap: { position: 'relative' },
  head: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
  headActive: { width: 27, height: 27, borderRadius: 14 },
  // 사진 핀： 카테고리 색 테두리 안에 사진을 꽉 채운다(테두리 색만으로 업종을 구분).
  headPhoto: { padding: 0, overflow: 'hidden', borderWidth: 2.5, backgroundColor: colors.white },
  photo: { width: '100%', height: '100%', borderRadius: 9, backgroundColor: colors.surfaceMuted },
  visitedBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: PIN_VISITED,
    borderWidth: 1,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tail: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
