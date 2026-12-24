import { useMemo } from 'react';
import { ActivityIndicator, Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSheetAnimation } from '../hooks/useSheetAnimation';
import { SORT_OPTIONS, SORT_LABELS, type PlaceSort } from '../utils/nearSort';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';
import { AppDialogLayer } from './AppDialog';
import { AppText as Text } from './AppText';

export interface SortSheetProps {
  visible: boolean;
  sort: PlaceSort;
  /** 위치를 받는 중(가까운 순을 누르면 켜진다). */
  locating?: boolean;
  /** 위치를 못 받았을 때의 한 줄 안내(가까운 순은 지도 중심으로 계산한다). */
  locationNote?: string | null;
  onSelect: (sort: PlaceSort) => void;
  onClose: () => void;
}

/**
 * 정렬 선택 시트(#46).
 *
 * 최신순·가까운 순만 있던 정렬을 저장일·이름·별점·거리 네 가지로 넓힌다.
 * 서버(`GET /api/places?sort=`)가 모두 지원하므로 목록·지도가 같은 순서로 보인다.
 */
export function SortSheet({ visible, sort, locating = false, locationNote, onSelect, onClose }: SortSheetProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { bottom } = useSafeAreaInsets();
  const { rendered, backdropStyle, sheetStyle, panHandlers } = useSheetAnimation(visible, { onClose });

  return (
    <Modal visible={rendered} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[styles.backdrop, backdropStyle]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
      </Animated.View>
      <Animated.View style={[styles.sheet, shadow.md, { paddingBottom: bottom + spacing.lg }, sheetStyle]}>
        <View style={styles.handle} {...panHandlers} />
        <Text kind="display" accessibilityRole="header" style={styles.title}>정렬</Text>
        {SORT_OPTIONS.map((option) => {
          const on = option.key === sort;
          return (
            <PressableScale
              key={option.key}
              accessibilityRole="button"
              accessibilityState={{ selected: on, busy: locating && option.key === 'near' }}
              accessibilityLabel={`${option.label}${on ? ', 선택됨' : ''}`}
              onPress={() => onSelect(option.key)}
              style={[styles.row, on ? styles.rowOn : null]}
            >
              <Ionicons name={option.icon} size={20} color={on ? colors.accent : colors.inkSoft} />
              <Text style={[styles.rowText, on ? styles.rowTextOn : null]}>{SORT_LABELS[option.key]}</Text>
              {locating && option.key === 'near' ? <ActivityIndicator size="small" color={colors.accent} /> : null}
              {on ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </PressableScale>
          );
        })}
        {locationNote ? <Text kind="tight" style={styles.note}>{locationNote}</Text> : null}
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
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, borderCurve: 'continuous', backgroundColor: colors.lineStrong, marginBottom: spacing.sm },
  title: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52,
    paddingHorizontal: spacing.md, borderRadius: radius.control, borderCurve: 'continuous', backgroundColor: colors.surfaceMuted,
  },
  rowOn: { backgroundColor: colors.peanutSoft },
  rowText: { ...typography.body, color: colors.ink, flex: 1 },
  rowTextOn: { color: colors.accentDark, fontFamily: fontFamily.bold },
  note: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular, paddingTop: spacing.xs },
});
