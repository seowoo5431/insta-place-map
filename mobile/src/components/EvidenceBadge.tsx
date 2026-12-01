import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing, typography } from '../styles/theme';
import { evidenceLabel, type EvidenceState } from '../utils/evidence';

const TONE: Record<EvidenceState, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  verified: { bg: colors.mintSoft, fg: colors.mint, icon: 'checkmark-circle' },
  review: { bg: colors.warnSoft, fg: colors.warn, icon: 'help-circle' },
  unknown: { bg: colors.surfaceMuted, fg: colors.inkFaint, icon: 'remove-circle-outline' },
};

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
  const tone = TONE[state];
  return (
    <View style={[styles.badge, compact ? styles.compact : null, { backgroundColor: tone.bg }]}>
      <Ionicons name={tone.icon} size={compact ? 10 : 12} color={tone.fg} />
      <Text style={[styles.text, { color: tone.fg }]}>{label ?? evidenceLabel(state)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
  },
  compact: { paddingHorizontal: 6, paddingVertical: 2 },
  text: { ...typography.micro, fontWeight: '700', fontSize: 11 },
});
