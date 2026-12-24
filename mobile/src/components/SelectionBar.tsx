import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { opacity, radius, shadow, spacing, touchSize, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { PressableScale } from './PressableScale';
import { AppText as Text } from './AppText';

export interface SelectionBarProps {
  count: number;
  busy?: boolean;
  onMoveToFolder: () => void;
  onDelete: () => void;
  onCancel: () => void;
}

/**
 * 여러 곳을 고른 뒤의 하단 동작 줄(#11).
 *
 * 저장 목록에서 한 곳을 길게 누르면 다중 선택이 켜지고, 여기서 폴더로 한 번에 옮기거나
 * 지운다. 한 곳씩 고치던 흐름을 100곳 넘는 목록에서도 쓸 수 있게 한다.
 */
export function SelectionBar({ count, busy = false, onMoveToFolder, onDelete, onCancel }: SelectionBarProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.wrap} accessibilityRole="toolbar" accessibilityLabel={`${count}곳 선택`}>
      <View style={styles.head}>
        <PressableScale accessibilityRole="button" accessibilityLabel="선택 취소" onPress={onCancel} intensity="chip" style={styles.cancel}>
          <Ionicons name="close" size={20} color={colors.inkSoft} />
        </PressableScale>
        <Text kind="tight" style={styles.count}>{count}곳 선택</Text>
        <View style={styles.spacer} />
      </View>
      <View style={styles.actions}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="선택한 곳 폴더에 담기"
          accessibilityState={{ disabled: busy || count === 0 }}
          disabled={busy || count === 0}
          onPress={onMoveToFolder}
          containerStyle={styles.actionSlot}
          style={[styles.action, busy || count === 0 ? styles.disabled : null]}
        >
          <Ionicons name="folder-outline" size={20} color={colors.ink} />
          <Text kind="tight" style={styles.actionText}>폴더 담기</Text>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="선택한 곳 지우기"
          accessibilityState={{ disabled: busy || count === 0 }}
          disabled={busy || count === 0}
          onPress={onDelete}
          containerStyle={styles.actionSlot}
          style={[styles.action, styles.deleteAction, busy || count === 0 ? styles.disabled : null]}
        >
          <Ionicons name="trash-outline" size={20} color={colors.danger} />
          <Text kind="tight" style={[styles.actionText, styles.deleteText]}>지우기</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: 76,
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.surface,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
    ...shadow.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cancel: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  count: { ...typography.heading, color: colors.ink, fontFamily: fontFamily.bold, fontVariant: ['tabular-nums'] },
  spacer: { flex: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  /** 폭은 바깥 Pressable(containerStyle)이 정한다 — style 에만 flex 를 주면 글자 폭만큼 줄어든다. */
  actionSlot: { flex: 1 },
  action: {
    flex: 1,
    minHeight: touchSize,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.control, borderCurve: 'continuous',
    backgroundColor: colors.surfaceMuted,
  },
  deleteAction: { backgroundColor: colors.dangerSoft },
  actionText: { ...typography.small, color: colors.ink, fontFamily: fontFamily.bold },
  deleteText: { color: colors.danger },
  disabled: { opacity: opacity.disabled },
});
