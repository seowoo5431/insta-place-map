import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import type { Place } from '../api/types';
import { AppText as Text } from './AppText';
import { PressableScale } from './PressableScale';
import { categoryIcon } from './PlaceCard';
import { folderColorValue, radius, spacing, typography, withAlpha, fontFamily } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/**
 * 쏙핀식 사진 카드(2026-12-08).
 *
 * 큰 사진 위에 아래에서 위로 짙어지는 다크 그라데이션을 깔고, 그 안에 가게 이름·카테고리 칩·
 * 주소를 얹는다. 사진(내 사진·게시물 썸네일·구글 매장 사진)이 없거나 아직 오는 중이면
 * 깨진 회색 상자 대신 폴더 색을 옅게 깐 바탕 + 카테고리 아이콘으로 같은 카드를 그린다.
 *
 * 그라데이션은 네이티브 모듈 없이 얇은 띠를 겹쳐 만든다(새 의존성·재빌드 없이 어디서나 동작).
 */
export const PLACE_HERO_HEIGHT = 232;
/** 지도 시트 카드처럼 좁은 자리의 사진 높이. */
export const PLACE_HERO_COMPACT_HEIGHT = 188;

/** 사진 아래쪽에 까는 다크 그라데이션. 아래로 갈수록 짙어진다. */
export function PhotoScrim({ maxOpacity = 0.78, heightRatio = 0.68, style }: {
  maxOpacity?: number;
  /** 사진 높이에서 그라데이션이 차지하는 비율(0~1). */
  heightRatio?: number;
  style?: StyleProp<ViewStyle>;
}) {
  // 띠를 촘촘히(36개) 겹쳐 줄무늬가 보이지 않게 한다(2026-12-11 C-4).
  const bands = 36;
  return (
    <View pointerEvents="none"
      style={[scrimStyle.container, { height: `${Math.round(heightRatio * 100)}%` }, style]}>
      {Array.from({ length: bands }, (_, index) => {
        const t = (index + 1) / bands;
        // 아래로 갈수록 급해지는 곡선 — 사진 위쪽은 그대로 보이고 글자 자리만 어두워진다.
        const opacity = maxOpacity * Math.pow(t, 1.7);
        return (
          <View key={index} style={{ flex: 1, backgroundColor: `rgba(10,14,20,${opacity.toFixed(3)})` }} />
        );
      })}
    </View>
  );
}

/**
 * 사진이 없는 카드(PlaceCover) 아래쪽에 까는 워시.
 *
 * 낮에는 흰색, 밤에는 바탕색으로 아래를 덮어, 그 위에 놓는 **잉크 글자**가 두 테마 모두에서
 * 읽히게 한다. 사진 위에 쓰는 `PhotoScrim`(검정)과 달리 테마를 따른다(2026-12-11 B-1).
 */
export function CoverWash({ maxOpacity = 0.5, heightRatio = 0.82 }: {
  maxOpacity?: number;
  heightRatio?: number;
}) {
  const { colors } = useTheme();
  const bands = 28;
  return (
    <View pointerEvents="none" style={[scrimStyle.container, { height: `${Math.round(heightRatio * 100)}%` }]}>
      {Array.from({ length: bands }, (_, index) => {
        const t = (index + 1) / bands;
        const opacity = maxOpacity * Math.pow(t, 1.3);
        return (
          <View key={index} style={{ flex: 1, backgroundColor: withAlpha(colors.bg, Number(opacity.toFixed(3))) }} />
        );
      })}
    </View>
  );
}

/** 오버레이가 얹힌 바탕: 사진(흰 글자) 또는 사진 없는 카드(잉크 글자). */
type HeroOverlayTone = 'photo' | 'wash';
const HeroOverlayToneContext = createContext<HeroOverlayTone>('photo');

export interface PlaceHeroOverlayProps {
  name: string;
  category?: string | null;
  address?: string | null;
  /** 이미 내 지도에 담은 장소(북마크 표시). */
  saved?: boolean;
  /** 있으면 카테고리 칩을 눌러 바꿀 수 있다(상세 화면). */
  onPressCategory?: () => void;
  categoryExpanded?: boolean;
  categoryBusy?: boolean;
  /** 지도 시트처럼 좁은 카드용 크기. */
  compact?: boolean;
  /** 사진 위에서는 white, 사진 없는 카드에서는 잉크 글자. 보통은 PlaceCover 가 정한다. */
  tone?: HeroOverlayTone;
  style?: StyleProp<ViewStyle>;
}

/** 사진 위 하단 오버레이: 이름 · 카테고리 칩 · 주소. */
export function PlaceHeroOverlay({
  name,
  category,
  address,
  saved,
  onPressCategory,
  categoryExpanded,
  categoryBusy,
  compact,
  tone,
  style,
}: PlaceHeroOverlayProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const inheritedTone = useContext(HeroOverlayToneContext);
  const wash = (tone ?? inheritedTone) === 'wash';
  const inkSoft = wash ? colors.inkSoft : 'rgba(255,255,255,0.86)';
  const chip = (
    <>
      <Ionicons name={categoryIcon(category)} size={16} color={wash ? colors.inkSoft : colors.white} />
      <Text kind="tight" style={[styles.chipText, wash ? styles.chipTextOnWash : null]}>{category}</Text>
      {categoryBusy ? (
        <Ionicons name="ellipsis-horizontal" size={16} color={wash ? colors.inkSoft : colors.white} />
      ) : onPressCategory ? (
        <Ionicons name={categoryExpanded ? 'chevron-up' : 'chevron-down'} size={16}
          color={wash ? colors.inkSoft : 'rgba(255,255,255,0.8)'} />
      ) : null}
    </>
  );
  return (
    <View pointerEvents="box-none" style={[styles.overlay, style]}>
      <View style={styles.nameRow}>
        <Text kind="display" numberOfLines={2}
          style={[styles.name, wash ? styles.nameOnWash : null, compact ? styles.nameCompact : null]}>{name}</Text>
        {saved ? <Ionicons name="bookmark" size={16} color={inkSoft} /> : null}
      </View>
      {category ? (
        onPressCategory ? (
          <PressableScale accessibilityRole="button"
            accessibilityLabel={`카테고리 ${category}, 눌러서 바꾸기`}
            accessibilityState={{ expanded: Boolean(categoryExpanded), busy: Boolean(categoryBusy) }}
            onPress={onPressCategory}
            /* 9차 B: 칩 높이 22px + hitSlop 8 = 38pt — 위아래 11pt 로 44pt 를 채운다. */
            hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }}
            style={styles.chipRow}>
            <View style={[styles.chip, wash ? styles.chipOnWash : null]}>{chip}</View>
          </PressableScale>
        ) : (
          <View style={styles.chipRow}>
            <View style={[styles.chip, wash ? styles.chipOnWash : null]}>{chip}</View>
          </View>
        )
      ) : null}
      {address ? (
        <View style={styles.addressRow}>
          <Ionicons name="location" size={16} color={inkSoft} />
          <Text kind="tight" numberOfLines={1} style={[styles.address, wash ? styles.addressOnWash : null]}>{address}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** 사진이 없을 때의 카드 바탕. 폴더 색을 옅게 깔고 카테고리 아이콘 하나만 둔다. */
export function PlaceCover({ place, height, overlay, style }: {
  place: Pick<Place, 'category'> & { folder_color?: Place['folder_color'] };
  height?: number;
  overlay?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const folder = folderColorValue(place.folder_color);
  // 2026-12-17 IMG_9841/9842: 사진이 없는 가게는 카드 면이 바탕과 같은 색이라 경계가 사라져
  // 이름·주소만 허공에 떠 보였다. 한 단계 다른 면(`card`)과 헤어라인으로 카드임을 남긴다.
  return (
    <View style={[styles.cover, { height, backgroundColor: folder ? withAlpha(folder, 0.15) : colors.card }, style]}>
      {/* 12차 E: 큰 글씨에서 아이콘 받침선이 이름 바로 위에 붙어 밑줄처럼 보이던 문제 —
          사진 없는 카드에서는 아이콘을 조금 작게, 카드 위쪽에 붙여 이름과 간격을 둔다. */}
      <View style={styles.coverMark}>
        <Ionicons name={categoryIcon(place.category)} size={24} color={colors.inkFaint} />
      </View>
      {/* 검정 스크림 대신 테마 워시: 연한 바탕 위에서도 잉크 글자가 읽힌다(B-1). */}
      <CoverWash />
      <HeroOverlayToneContext.Provider value="wash">{overlay}</HeroOverlayToneContext.Provider>
    </View>
  );
}

const scrimStyle = StyleSheet.create({
  container: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
});

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: 8,
  },
  nameRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs },
  name: {
    ...typography.display,
    color: colors.white,
    flexShrink: 1,
    textShadowColor: 'rgba(0,0,0,0.35)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  nameCompact: { ...typography.title },
  // 사진 없는 카드: 잉크 글자 + 아래 워시로 밝은 바탕에서도 읽힌다(대비 1.4:1 → 12:1 이상).
  nameOnWash: { color: colors.ink, textShadowColor: 'transparent', textShadowRadius: 0 },
  chipRow: { flexDirection: 'row', minHeight: 24 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.38)',
    alignSelf: 'flex-start',
  },
  /** 워시 바탕 위 칩: 반투명 흰 면 + 헤어라인. 밤에는 surface 가 어두워 그대로 읽힌다. */
  chipOnWash: {
    backgroundColor: withAlpha(colors.surface, 0.82),
    borderColor: colors.lineStrong,
  },
  chipText: { ...typography.caption, color: colors.white, fontFamily: fontFamily.bold },
  chipTextOnWash: { color: colors.ink },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  address: { ...typography.small, color: 'rgba(255,255,255,0.9)', fontFamily: fontFamily.medium, flexShrink: 1 },
  addressOnWash: { color: colors.inkSoft },
  cover: {
    borderRadius: radius.card, borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  // 10차 E3(구름이): 큰 글씨에서 사진 없는 카드의 가운데 아이콘이 아래 이름 글자와 겹쳐
  // 밑줄·회색 상자처럼 보였다(편집 표시가 아니라 이 아이콘이다). 아이콘을 카드 위쪽 절반에만
  // 두어 아래 오버레이(이름·카테고리·주소)가 커져도 겹치지 않게 한다.
  coverMark: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 8,
    bottom: '58%',
    alignItems: 'center',
    justifyContent: 'flex-start',
    opacity: 0.55,
  },
});
