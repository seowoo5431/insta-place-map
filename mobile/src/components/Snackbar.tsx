import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FadeView } from './FadeView';
import { PressableScale } from './PressableScale';
import { radius, shadow, spacing, typography, fontFamily } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

export type SnackbarTone = 'info' | 'success' | 'error';

export interface SnackbarProps {
  /** 한 줄 안내. 길면 두 줄까지. */
  message: string;
  /** 오른쪽 동작(예: 되돌리기). */
  actionLabel?: string | null;
  onAction?: (() => void) | null;
  tone?: SnackbarTone;
  /** 탭 바·홈 인디케이터 위로 띄우는 거리. */
  bottomOffset?: number;
  /** 같은 문구가 다시 뜰 때 애니메이션을 다시 재생하는 키. */
  replayKey?: string | number;
}

const ICON: Record<SnackbarTone, keyof typeof Ionicons.glyphMap> = {
  info: 'information-circle-outline',
  success: 'checkmark-circle',
  error: 'alert-circle-outline',
};

function iconColor(tone: SnackbarTone, colors: ThemeColors): string {
  if (tone === 'success') return colors.mintDeep;
  if (tone === 'error') return colors.danger;
  return colors.accent;
}

/**
 * 화면 아래 한 줄 안내(성공·실패·되돌리기).
 *
 * - 시스템 알림창(`Alert.alert`) 대신 같은 앱 톤으로 짧게 알린다(#39).
 * - `actionLabel` 이 있으면 한 번의 탭으로 되돌릴 수 있다(장소 삭제 5초 되돌리기, #10).
 * - 스크린 리더에는 `polite` 로 읽어 주고, 떠 있는 동안 아래 화면 터치는 막지 않는다.
 */
export function Snackbar({
  message,
  actionLabel = null,
  onAction = null,
  tone = 'info',
  bottomOffset = 0,
  replayKey,
}: SnackbarProps) {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { scheme } = useTheme();
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { paddingBottom: insets.bottom + spacing.md + bottomOffset }]}>
      <FadeView replayKey={replayKey ?? message} rise={10}
        style={[styles.bar, scheme === 'dark' ? { backgroundColor: colors.surfaceWarm, borderWidth: 1, borderColor: colors.line } : null]}>
        <Ionicons name={ICON[tone]} size={16} color={iconColor(tone, colors)} />
        <Text style={[styles.text, scheme === 'dark' ? { color: colors.ink } : null]} numberOfLines={2} accessibilityLiveRegion="polite">
          {message}
        </Text>
        {actionLabel && onAction ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            onPress={onAction}
            hitSlop={8}
            style={styles.action}
          >
            <Text style={[styles.actionText, scheme === 'dark' ? { color: colors.accent } : null]}>{actionLabel}</Text>
          </PressableScale>
        ) : null}
      </FadeView>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    maxWidth: 560,
    width: '100%',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.ink,
    ...shadow.md,
  },
  // 반전 바탕(ink)은 야간 팔레트에서 밝아지므로 글자는 onPrimary 를 쓴다(QA 2026-12-06).
  text: { ...typography.small, color: colors.onPrimary, flex: 1 },
  action: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.chip, borderCurve: 'continuous' },
  actionText: { ...typography.small, color: colors.peanut, fontFamily: fontFamily.bold },
});
