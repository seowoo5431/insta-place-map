import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { PlaceStatus } from '../api/types';
import { AppImage } from './AppImage';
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
 * 표시 단계(`mode`) 세 가지 — 지도 줌에 따라 자연스럽게 바뀐다.
 * - `dot`: 멀리서 보는 **폴더 색 점**. 핀이 많아도 지도가 깔끔하다(이름표는 선택 핀만).
 * - `icon`: 기본 아이콘 핀.
 * - `photo`: 대표 사진이 있으면 **폴더 색 테두리 안의 둥근 사진 썸네일**(포토 핀).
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

/** 핀 표시 단계. */
export type MapPinMode = 'dot' | 'icon' | 'photo';

/** 이름표 + 머리 + 꼬리 높이(도식 지도에서 좌표에 꼬리 끝을 맞출 때 쓴다). */
export const MAP_PIN_TIP_OFFSET_Y = 48;
/** 단계별 꼬리 끝 높이. 도식 지도는 사진 핀을 쓰므로 56을 쓴다. */
export const PIN_TIP_OFFSETS: Record<MapPinMode, number> = { dot: 44, icon: MAP_PIN_TIP_OFFSET_Y, photo: 56 };
export const MAP_PIN_MAX_WIDTH = 96;

/** 머리(동그라미) 크기 — 단계·선택 여부에 따라. */
export function pinHeadSize(mode: MapPinMode, active: boolean): number {
  if (mode === 'photo') return active ? 34 : 30;
  if (mode === 'dot') return active ? 22 : 18;
  return active ? 27 : 22;
}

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
  /** 색 점 · 아이콘 · 사진 중 무엇으로 그릴지. 생략하면 사진 유무로 정한다. */
  mode?: MapPinMode;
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
  mode,
  style,
}: MapPinProps) {
  const fill = active ? PIN_SELECTED : (color || pinColorFor(category));
  const name = (label ?? '').trim();
  const withLabel = showLabel && name.length > 0;
  const requested: MapPinMode = mode ?? (photoUri ? 'photo' : 'icon');
  // 사진 주소가 없으면(서버 주소 미설정 등) 사진 핀 대신 아이콘 핀으로 그린다.
  const display: MapPinMode = requested === 'photo' && !photoUri ? 'icon' : requested;
  const withPhoto = display === 'photo';
  const head = pinHeadSize(display, active);
  const icon = pinIconFor(category);

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      {withLabel ? (
        <View style={[styles.capsule, active ? styles.capsuleActive : null]}>
          <Text
            style={[styles.capsuleText, active ? styles.capsuleTextActive : null]}
            maxFontSizeMultiplier={1.2}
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
            { width: head, height: head, borderRadius: head / 2 },
            active ? styles.headActive : null,
            // 사진은 폴더 색 테두리 안에 꽉 채우고, 점/아이콘은 색을 채운다.
            withPhoto ? [styles.headPhoto, { borderColor: fill }] : { backgroundColor: fill },
          ]}
        >
          {withPhoto ? (
            <AppImage
              uri={photoUri as string}
              style={styles.photo}
              tintSeed={photoUri}
              accessibilityLabel={`${name || '장소'} 사진`}
            />
          ) : display === 'dot' ? (
            active ? <Ionicons name={icon} size={10} color={colors.white} /> : null
          ) : (
            <Ionicons name={icon} size={active ? 12 : 10} color={colors.white} />
          )}
        </View>
        {status === 'visited' ? (
          <View style={[styles.visitedBadge, display === 'dot' ? styles.visitedBadgeSmall : null]} accessibilityLabel="다녀온 곳">
            <Ionicons name="checkmark" size={display === 'dot' ? 6 : 7} color={colors.white} />
          </View>
        ) : null}
      </View>
      <View style={[styles.tail, display === 'dot' ? styles.tailDot : null, { borderTopColor: fill }]} />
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
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.card,
  },
  headActive: { borderColor: colors.white },
  // 사진 핀: 카테고리·폴더 색 테두리 안에 사진을 꽉 채운다(테두리 색만으로 업종·폴더를 구분).
  headPhoto: { padding: 0, overflow: 'hidden', borderWidth: 3, backgroundColor: colors.white },
  photo: { width: '100%', height: '100%', backgroundColor: colors.surfaceMuted },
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
  visitedBadgeSmall: { width: 10, height: 10, borderRadius: 5, top: -2, right: -2 },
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
  tailDot: { borderLeftWidth: 3, borderRightWidth: 3, borderTopWidth: 4 },
});
