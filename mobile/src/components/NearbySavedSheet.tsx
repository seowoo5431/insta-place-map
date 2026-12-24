import { useMemo } from 'react';
import { Animated, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Place } from '../api/types';
import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { distanceBadge } from '../utils/nearSort';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface NearbySavedSheetProps {
  visible: boolean;
  loading: boolean;
  error: string | null;
  /** 반경 안에서 찾은 전체 개수(limit 전). */
  matched: number;
  radiusM: number;
  items: (Place & { distance_m?: number | null; distance_label?: string | null })[];
  onSelect: (place: Place) => void;
  onRetry: () => void;
  onClose: () => void;
}

/**
 * '이 주변 저장' 결과(#47).
 *
 * 이미 있던 `/api/places/nearby` 를 지도 컨트롤에 붙인다. 현재 위치 반경 500m 안의
 * 내 저장 장소만 가까운 순으로 보여 준다. 좌표는 조회에만 쓰고 서버에 저장하지 않는다.
 */
export function NearbySavedSheet({
  visible, loading, error, matched, radiusM, items, onSelect, onRetry, onClose,
}: NearbySavedSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });
  const radiusLabel = radiusM >= 1000 ? `${(radiusM / 1000).toFixed(1)}km` : `${radiusM}m`;

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
      </Animated.View>
      <Animated.View style={[styles.sheet, shadow.md, { paddingBottom: bottom + spacing.lg }, sheetStyle]}>
        <View style={styles.handle} {...panHandlers} />
        <View style={styles.head}>
          <View style={styles.headText}>
            <Text kind="display" accessibilityRole="header" style={styles.title}>이 주변 저장</Text>
            <Text kind="tight" style={styles.subtitle}>
              {error
                ? '주변 저장 장소를 불러오지 못했어요.'
                : loading && items.length === 0
                  ? '내 위치 주변을 살펴보는 중이에요.'
                  : `${radiusLabel} 안에 ${matched}곳${items.length < matched ? ` · 가까운 ${items.length}곳` : ''}`}
            </Text>
          </View>
          <PressableScale accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose} style={styles.close}>
            <Ionicons name="close" size={20} color={colors.inkSoft} />
          </PressableScale>
        </View>

        {error ? (
          <PressableScale accessibilityRole="button" onPress={onRetry} style={styles.retry}>
            <Ionicons name="refresh" size={16} color={colors.accent} />
            <Text kind="tight" style={styles.retryText}>다시 찾기</Text>
          </PressableScale>
        ) : null}

        <ScrollView
          style={styles.list}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={loading && items.length > 0} onRefresh={onRetry} />}
        >
          {items.map((place) => (
            <PressableScale
              key={place.id}
              accessibilityRole="button"
              accessibilityLabel={`${place.name}, ${distanceBadge(place) ?? ''}`}
              onPress={() => onSelect(place)}
              style={styles.row}
            >
              <View style={styles.mark}>
                <Ionicons name="location-outline" size={20} color={colors.accent} />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowName} numberOfLines={1}>{place.name}</Text>
                <Text kind="tight" style={styles.rowMeta} numberOfLines={1}>
                  {[place.region, place.category, place.address].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {distanceBadge(place) ? <Text kind="tight" style={styles.distance}>{distanceBadge(place)}</Text> : null}
              <Ionicons name="chevron-forward" size={16} color={colors.inkSoft} />
            </PressableScale>
          ))}
          {!loading && !error && items.length === 0 ? (
            <Text style={styles.empty}>반경 {radiusLabel} 안에 저장한 장소가 없어요.</Text>
          ) : null}
        </ScrollView>
      </Animated.View>
      {/* 모달 안 오버레이 호스트: 이 창이 떠 있는 동안 확인 카드·한 줄 안내를 여기서 그린다(2026-12-15). */}
      {rendered ? <AppDialogLayer /> : null}
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    backgroundColor: colors.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm, maxHeight: '68%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headText: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.heading, color: colors.ink },
  subtitle: { ...typography.small, color: colors.inkSoft },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  retry: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 44, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.accentSoft,
  },
  retryText: { ...typography.small, color: colors.accentDark, fontFamily: fontFamily.bold },
  list: { marginTop: spacing.xs },
  listContent: { gap: spacing.xs, paddingBottom: spacing.sm },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56,
    paddingHorizontal: spacing.sm, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
  },
  mark: {
    width: 36, height: 36, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { ...typography.body, color: colors.ink, fontFamily: fontFamily.medium },
  rowMeta: { ...typography.caption, color: colors.inkSoft, fontFamily: fontFamily.regular },
  distance: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.medium, fontVariant: ['tabular-nums'] },
  empty: { ...typography.small, color: colors.inkSoft, textAlign: 'center', paddingVertical: spacing.xl },
});
