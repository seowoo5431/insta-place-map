import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { PlaceStatus } from '../api/types';
import { AppImage } from './AppImage';
import { colors, radius, typography, fontFamily } from '../theme';
import {
  PIN_LABEL_GAP,
  pinDiameter,
  pinGlyphSize,
  pinRing,
  pinVisitedBadge,
  type PinShape,
} from '../utils/pinGeometry';
import { AppText as Text } from './AppText';

/**
 * 지도 핀 — iOS 기본 풍선 핀(`MKPinAnnotationView`) 대신 쓰는 작은 커스텀 마커.
 *
 * 2026-12-12 "핀 모양도 깔끔하게" 개편: 따로 놀던 삼각형 꼬리를 없애고 **동그라미 하나**로
 * 정리했다. 흰 테두리는 머리에 딱 붙어 있고, 그림자는 머리 아래로 얕게 깔린다.
 * - `dot`(줌 아웃): 꼬리·아이콘·배지 없이 14px 색 점만. 핀이 많아도 지도가 조용하다.
 * - `icon`(기본): 28px(선택 34px) 카테고리 색 원 + 흰 아이콘.
 * - `photo`(포토 핀): 34px(선택 40px) 둥근 사진 썸네일 + 흰 테두리.
 * - 선택된 핀은 진한 잉크로 반전한다(아이콘·글자는 흰색). 이름표도 잉크 바탕.
 * - 다녀온 곳은 오른쪽 위로 튀어나오던 배지를 없애고, 핀 오른쪽 아래에 핀 크기에 맞춘
 *   작은 체크 칩으로 붙였다(점 모드에서는 생략). 배지는 핀 밖으로 나가지 않는다.
 * - 이름표: 테두리 없는 흰 캡슐 + 얇은 그림자, 11px 볼드 한 줄(최대 96px, 말줄임).
 *
 * 좌표는 **머리의 아래 끝**이 가리킨다 — 지도 SDK 마커는 `PIN_ANCHOR`(0.5, 1),
 * 도식 지도는 `PIN_WITH_LABEL_HEIGHT` 만큼 위로 당긴다. 두 지도가 같은 숫자를 쓴다.
 */
export const PIN_SELECTED = colors.ink;
export const PIN_VISITED = colors.ink;

/** 카테고리별 핀 색(핀맵 팔레트). 모르는 카테고리는 슬레이트. */
export const PIN_CATEGORY_COLORS: Record<string, string> = {
  맛집: '#C75B39',
  카페: '#7A5B3E',
  술집: '#6B5478',
  쇼핑: '#5C7A3F',
  숙소: '#3F6E8C',
  기타: '#6E6559',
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
  return (category ? PIN_CATEGORY_COLORS[category] : undefined) ?? '#6E6559';
}

export function pinIconFor(category: string | null | undefined): keyof typeof Ionicons.glyphMap {
  return (category ? PIN_CATEGORY_ICONS[category] : undefined) ?? 'location';
}

/** 핀 표시 단계. */
export type MapPinMode = PinShape;

/** 이름표까지 붙인 핀 전체 높이(px) — 도식 지도가 좌표에 핀을 맞출 때 쓴다. */
export { PIN_MARKER_BOX, PIN_WITH_LABEL_HEIGHT, PIN_ANCHOR } from '../utils/pinGeometry';
export const MAP_PIN_MAX_WIDTH = 96;

/** 머리 지름(px) — 단계·선택 여부에 따라(수치는 `pinGeometry`). */
export const pinHeadSize = pinDiameter;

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
  const head = pinDiameter(display, active);
  const glyph = pinGlyphSize(display, active);
  const badge = pinVisitedBadge(display, active);
  const icon = pinIconFor(category);

  return (
    <View style={[styles.wrap, style]} pointerEvents="none">
      {withLabel ? (
        <View style={[styles.capsule, active ? styles.capsuleActive : null]}>
          <Text kind="tight"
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
            {
              width: head,
              height: head,
              borderRadius: head / 2, borderCurve: 'continuous',
              borderWidth: pinRing(display, active),
            },
            // 사진은 흰 테두리 안에 꽉 채우고, 점/아이콘은 색을 채운다.
            withPhoto ? styles.headPhoto : { backgroundColor: fill },
          ]}
        >
          {withPhoto ? (
            <AppImage
              uri={photoUri as string}
              style={styles.photo}
              tintSeed={photoUri}
              accessibilityLabel={`${name || '장소'} 사진`}
            />
          ) : glyph > 0 ? (
            <Ionicons name={icon} size={glyph} color={colors.white} />
          ) : null}
        </View>
        {badge > 0 && status === 'visited' ? (
          <View
            style={[styles.visited, { width: badge, height: badge, borderRadius: badge / 2, borderCurve: 'continuous' }]}
            accessibilityLabel="다녀온 곳"
          >
            <Ionicons name="checkmark" size={Math.round(badge * 0.62)} color={colors.white} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  // 흰 캡슐 하나 — 테두리 없이 얇은 그림자로만 지도에서 띄운다.
  capsule: {
    maxWidth: MAP_PIN_MAX_WIDTH,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: colors.white,
    marginBottom: PIN_LABEL_GAP,
    shadowColor: '#1F1B16',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  capsuleActive: { backgroundColor: colors.ink },
  capsuleText: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 14,
    color: colors.ink,
    fontFamily: fontFamily.bold,
  },
  capsuleTextActive: { color: colors.white },
  // 그림자는 머리를 감싸는 판에 얹는다(사진 핀은 머리가 overflow:hidden 이라 자기 그림자를 자른다).
  headWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1F1B16',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
  head: {
    borderWidth: 2.5,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 포토 핀: 흰 테두리 안에 사진을 꽉 채운다(업종은 사진이 대신한다).
  headPhoto: { padding: 0, overflow: 'hidden', borderColor: colors.white, backgroundColor: colors.white },
  photo: { width: '100%', height: '100%', backgroundColor: colors.surfaceMuted },
  // 다녀온 곳 체크 — 핀 오른쪽 아래에 붙어 핀 밖으로 나가지 않는다.
  visited: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    backgroundColor: PIN_VISITED,
    borderWidth: 1.5,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
