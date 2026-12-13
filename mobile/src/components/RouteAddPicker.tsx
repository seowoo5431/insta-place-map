import { useMemo } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import type { RoutePlace } from '../utils/routePlanner';
import { ROUTE_MAX_STOPS } from '../utils/routePlanner';
import { distanceMeters } from '../utils/nearSort';
import { primaryPhoto, photoUri } from '../utils/photos';
import { AppImage } from './AppImage';
import { AppText as Text } from './AppText';
import { categoryIcon } from './PlaceCard';
import { PressableScale } from './PressableScale';
import { radius, shadow, spacing, typography } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export interface RouteAddCandidate {
  place: RoutePlace;
  /** 이미 동선에 담겨 있는가. */
  added: boolean;
}

export interface RouteAddPickerProps {
  /** 위 목록의 이름(예: `이 폴더`·`지금 목록`). */
  title: string;
  primary: RouteAddCandidate[];
  /** 저장한 다른 곳(뒤에서 한 번 불러온다). */
  others: RouteAddCandidate[];
  loading: boolean;
  /** 동선의 마지막 장소 — 각 후보까지의 거리를 보여 준다. */
  lastStop: RoutePlace | null;
  /** 동선에 담긴 수(머리말 `3/6`). */
  count: number;
  notice: string | null;
  baseUrl: string;
  onAdd: (place: RoutePlace) => void;
  onClose: () => void;
}

/**
 * 동선에 가게 끼워 넣기(2026-12-15).
 *
 * 지금 보고 있던 목록(폴더·지도)의 남은 장소를 **바로** 보여 주고, 누르면 그 자리에서
 * 동선에 끼어든다(이동이 가장 짧아지는 자리, 외부 요청 없음). 저장한 다른 곳은 뒤에서
 * 한 번만 더 불러와 아래에 붙인다.
 */
export function RouteAddPicker({
  title,
  primary,
  others,
  loading,
  lastStop,
  count,
  notice,
  baseUrl,
  onAdd,
  onClose,
}: RouteAddPickerProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const distanceOf = (place: RoutePlace): string | null => {
    if (!lastStop) return null;
    const meters = Math.round(distanceMeters(lastStop, place));
    if (meters < 1000) return `+${meters}m`;
    return `+${(meters / 1000).toFixed(1)}km`;
  };

  const row = (candidate: RouteAddCandidate) => {
    const { place, added } = candidate;
    const photo = primaryPhoto(place.photos);
    const distance = distanceOf(place);
    return (
      <PressableScale
        key={place.id}
        accessibilityRole="button"
        accessibilityLabel={added ? `${place.name}, 이미 동선에 있음` : `${place.name} 동선에 담기`}
        accessibilityState={{ selected: added }}
        disabled={added}
        onPress={() => onAdd(place)}
        style={styles.row}
      >
        <View style={styles.thumb}>
          {photo ? (
            <AppImage uri={photoUri(baseUrl, photo, { width: 96 })} tintSeed={place.id} style={styles.thumbImage} />
          ) : (
            <Ionicons name={categoryIcon(place.category)} size={17} color={colors.inkFaint} />
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowName} numberOfLines={1}>{place.name}</Text>
          <Text style={styles.rowMeta} numberOfLines={1}>
            {[[place.category, place.region].filter(Boolean).join(' · '), distance].filter(Boolean).join('  ·  ')}
          </Text>
        </View>
        <View style={[styles.addIcon, added ? styles.addIconOn : null]}>
          <Ionicons name={added ? 'checkmark' : 'add'} size={17} color={added ? colors.accentDark : colors.onPrimary} />
        </View>
      </PressableScale>
    );
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <PressableScale scaleTo={1} haptic={false} accessibilityRole="button" accessibilityLabel="가게 추가 닫기"
        onPress={onClose} containerStyle={styles.scrim} />
      <View accessibilityViewIsModal style={[styles.sheet, { maxHeight: Math.min(520, height * 0.66), paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>가게 추가</Text>
          <Text kind="tight" style={styles.count}>{count}/{ROUTE_MAX_STOPS}</Text>
          <View style={styles.spacer} />
          <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} hitSlop={6} style={styles.close}>
            <Ionicons name="close" size={18} color={colors.inkSoft} />
          </PressableScale>
        </View>
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
          <Text style={styles.section}>{title}</Text>
          {primary.length ? primary.map(row) : (
            <Text style={styles.empty}>{loading ? '목록을 준비하고 있어요…' : '담을 수 있는 다른 장소가 없어요.'}</Text>
          )}
          <Text style={styles.section}>저장한 다른 곳</Text>
          {others.length ? others.map(row) : (
            <Text style={styles.empty}>{loading ? '불러오는 중…' : '다른 곳이 없어요.'}</Text>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.screen,
    paddingTop: spacing.md,
    ...shadow.floating,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.sm },
  title: { ...typography.heading, fontWeight: '700', color: colors.ink },
  count: {
    ...typography.micro,
    color: colors.inkSoft,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  spacer: { flex: 1 },
  close: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  notice: { ...typography.small, color: colors.accentDark, paddingBottom: spacing.xs },
  list: { paddingBottom: spacing.md, gap: 2, flexShrink: 1 },
  section: { ...typography.micro, fontWeight: '700', color: colors.inkFaint, paddingTop: spacing.sm, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: 40, height: 40 },
  rowText: { flex: 1, gap: 2 },
  rowName: { ...typography.body, fontSize: 15, fontWeight: '600', color: colors.ink, lineHeight: 20 },
  rowMeta: { ...typography.micro, fontWeight: '400', color: colors.inkFaint, lineHeight: 15 },
  addIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  addIconOn: { backgroundColor: colors.accentSoft },
  empty: { ...typography.small, color: colors.inkFaint, paddingVertical: spacing.xs },
});
