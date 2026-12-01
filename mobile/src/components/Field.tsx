import { StyleSheet, Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';

import { colors, radius, spacing, typography } from '../theme';
import { EvidenceBadge } from './EvidenceBadge';
import type { EvidenceState } from '../utils/evidence';

export interface FieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  /** 추출기가 확신하지 못한 필드 — 노란 테두리로 "확인해 주세요"를 표시한다. */
  needsReview?: boolean;
  /** 서버 근거 유무를 색+글자 배지로 함께 보여 준다(확인됨/확인 필요/입력 없음). */
  evidence?: EvidenceState | null;
  error?: string | null;
  hint?: string | null;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
  maxLength?: number;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  editable?: boolean;
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  needsReview = false,
  evidence = null,
  error = null,
  hint = null,
  multiline = false,
  keyboardType = 'default',
  maxLength,
  autoCapitalize = 'sentences',
  editable = true,
}: FieldProps) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {evidence ? (
          <EvidenceBadge state={evidence} compact />
        ) : needsReview ? (
          <Text style={styles.reviewBadge}>확인 필요</Text>
        ) : null}
      </View>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.inkFaint}
        multiline={multiline}
        keyboardType={keyboardType}
        maxLength={maxLength}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        editable={editable}
        style={[
          styles.input,
          multiline ? styles.inputMultiline : null,
          needsReview ? styles.inputReview : null,
          error ? styles.inputError : null,
          !editable ? styles.inputDisabled : null,
        ]}
      />
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { ...typography.small, color: colors.inkSoft, fontWeight: '600', flexShrink: 1 },
  reviewBadge: {
    ...typography.micro,
    color: colors.warn,
    backgroundColor: colors.warnSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  input: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 13,
    fontSize: 15,
    color: colors.ink,
  },
  inputMultiline: { minHeight: 76, textAlignVertical: 'top', paddingTop: 11 },
  inputReview: { borderColor: colors.peanut, backgroundColor: colors.peanutSoft },
  inputError: { borderColor: colors.danger },
  inputDisabled: { backgroundColor: colors.surfaceMuted, color: colors.inkSoft },
  error: { ...typography.micro, color: colors.danger },
  hint: { ...typography.micro, color: colors.inkFaint, fontWeight: '400' },
});
