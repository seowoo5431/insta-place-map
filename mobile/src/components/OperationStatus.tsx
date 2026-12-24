import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { radius, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
import { operationCopy, type OperationKind, type OperationPhase } from '../utils/operationStatus';
import { AppText as Text } from './AppText';

export interface OperationStatusProps {
  kind: OperationKind;
  phase: OperationPhase;
  detail?: string;
  compact?: boolean;
}

/**
 * 링크·캡처·직접 검색의 짧은 진행 상태. 저장 완료는 호출부가 API 성공 뒤에만 넘긴다.
 *
 * 캐릭터 대신 작은 표식(스피너 또는 아이콘)만 둔다 — 화면은 조용하게, 상태는 한 줄로 읽힌다.
 * 진행 중에는 표식이 **계속 움직인다**(스피너). 표식과 제목 옆에 스피너를 두 번 두지 않는다.
 */
function phaseIcon(phase: Exclude<OperationPhase, 'working' | 'saving'>, colors: ThemeColors): { name: keyof typeof Ionicons.glyphMap; color: string } {
  if (phase === 'ready') return { name: 'eye-outline', color: colors.accent };
  if (phase === 'saved') return { name: 'checkmark', color: colors.mintDeep };
  if (phase === 'error') return { name: 'alert-circle-outline', color: colors.danger };
  return { name: 'link-outline', color: colors.inkSoft };
}

export function OperationStatus({ kind, phase, detail, compact = false }: OperationStatusProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const copy = operationCopy(kind, phase);
  const busy = phase === 'working' || phase === 'saving';
  const mark = busy ? null : phaseIcon(phase as Exclude<OperationPhase, 'working' | 'saving'>, colors);

  return (
    <View
      style={[styles.card, compact ? styles.compact : null, phase === 'error' ? styles.error : null]}
      accessibilityLiveRegion="polite"
      accessibilityRole="text"
      accessibilityLabel={`${copy.title}. ${detail ?? copy.detail}`}
    >
      <View style={[styles.mark, compact ? styles.markCompact : null, busy ? styles.markBusy : null]}>
        {busy ? (
          <ActivityIndicator size="small" color={colors.accent} />
        ) : (
          <Ionicons
            name={mark?.name ?? 'link-outline'}
            size={compact ? 16 : 18}
            color={mark?.color ?? colors.inkSoft}
            accessible={false}
          />
        )}
      </View>
      <View style={styles.copy}>
        <Text kind="tight" style={[styles.title, compact ? styles.titleCompact : null]}>{copy.title}</Text>
        <Text kind="tight" style={[styles.detail, compact ? styles.detailCompact : null]}>{detail ?? copy.detail}</Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.card, borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  compact: { padding: spacing.md, borderRadius: radius.control, borderCurve: 'continuous' },
  error: { backgroundColor: colors.dangerSoft },
  mark: {
    width: 40,
    height: 40,
    borderRadius: radius.control, borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  markCompact: { width: 32, height: 32, borderRadius: radius.chip, borderCurve: 'continuous' },
  markBusy: { backgroundColor: colors.peanutSoft },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  title: { ...typography.heading, flexShrink: 1, color: colors.ink },
  titleCompact: { ...typography.small, fontFamily: fontFamily.bold },
  detail: { ...typography.small, color: colors.inkSoft },
  detailCompact: { ...typography.caption, color: colors.inkSoft },
});
