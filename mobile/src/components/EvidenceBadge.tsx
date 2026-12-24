import { useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';

import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { evidenceLabel, type EvidenceState } from '../utils/evidence';
import { AppText as Text } from './AppText';

function toneFor(state: EvidenceState, colors: ThemeColors): { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap } {
  if (state === 'verified') return { bg: colors.mintSoft, fg: colors.mint, icon: 'checkmark-circle' };
  if (state === 'review') return { bg: colors.accentSoft, fg: colors.accent, icon: 'help-circle' };
  return { bg: colors.surfaceMuted, fg: colors.inkFaint, icon: 'remove-circle-outline' };
}

/** 서버 근거 유무를 색 + 아이콘 + 글자로 함께 알려 주는 배지. */
export function EvidenceBadge({
  state,
  label,
  compact = false,
}: {
  state: EvidenceState;
  label?: string | null;
  compact?: boolean;
}) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tone = toneFor(state, colors);
  return (
    <View style={[styles.badge, compact ? styles.compact : null, { backgroundColor: tone.bg }]}>
      <Ionicons name={tone.icon} size={compact ? 10 : 12} color={tone.fg} />
      <Text kind="tight" style={[styles.text, { color: tone.fg }]}>{label ?? evidenceLabel(state)}</Text>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.chip, borderCurve: 'continuous',
    alignSelf: 'flex-start',
  },
  compact: { paddingHorizontal: 8, paddingVertical: 2 },
  text: { ...typography.caption, fontFamily: fontFamily.bold, fontSize: 12 },
});
