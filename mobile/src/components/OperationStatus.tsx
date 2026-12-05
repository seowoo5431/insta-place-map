import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { colors, radius, spacing, typography } from '../theme';
import { operationCopy, OPERATION_CHARACTER_SIZES, type OperationKind, type OperationPhase } from '../utils/operationStatus';
import { PeanutCharacter } from './PeanutCharacter';
import { PeanutSavedMotion } from './PeanutSavedMotion';

export interface OperationStatusProps {
  kind: OperationKind;
  phase: OperationPhase;
  detail?: string;
  compact?: boolean;
}

/** 링크·캡처·직접 검색의 짧은 진행 상태. 저장 완료는 호출부가 API 성공 뒤에만 넘긴다. */
export function OperationStatus({ kind, phase, detail, compact = false }: OperationStatusProps) {
  const motion = useMotionSettings();
  const copy = operationCopy(kind, phase);
  const busy = phase === 'working' || phase === 'saving';

  return (
    <View
      style={[styles.card, compact ? styles.compact : null, phase === 'error' ? styles.error : null]}
      accessibilityLiveRegion="polite"
      accessibilityRole="text"
      accessibilityLabel={`${copy.title}. ${detail ?? copy.detail}`}
    >
      {phase === 'saved' ? <PeanutSavedMotion size={compact ? 48 : 58} /> : (
        <PeanutCharacter state={copy.characterState}
          size={compact ? OPERATION_CHARACTER_SIZES.compact : OPERATION_CHARACTER_SIZES.regular}
          animated={motion.animated && !busy} decorative />
      )}
      <View style={styles.copy}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, compact ? styles.titleCompact : null]}>{copy.title}</Text>
          {busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        </View>
        <Text style={[styles.detail, compact ? styles.detailCompact : null]}>{detail ?? copy.detail}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  compact: { padding: spacing.md, borderRadius: radius.md },
  error: { backgroundColor: colors.dangerSoft },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { ...typography.subtitle, flexShrink: 1, color: colors.ink },
  titleCompact: { ...typography.small, fontWeight: '700' },
  detail: { ...typography.small, color: colors.inkSoft },
  detailCompact: { ...typography.micro, color: colors.inkSoft },
});
