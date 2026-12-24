import { useMemo } from 'react';
import { StyleSheet, TextInput, View, type KeyboardTypeOptions } from 'react-native';
import { AppText as Text } from './AppText';

import { radius, spacing, typography, fontFamily } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';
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
  /** multiline 입력칸의 보이는 줄 수(주소는 두 줄). */
  numberOfLines?: number;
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
  numberOfLines,
  keyboardType = 'default',
  maxLength,
  autoCapitalize = 'sentences',
  editable = true,
}: FieldProps) {
  const colors = useThemeColors();
  const { scheme } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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
        keyboardAppearance={scheme}
        multiline={multiline}
        numberOfLines={numberOfLines}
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

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  wrapper: { gap: 8 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { ...typography.small, color: colors.inkSoft, fontFamily: fontFamily.medium, flexShrink: 1 },
  reviewBadge: {
    ...typography.caption,
    color: colors.accent,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.chip, borderCurve: 'continuous',
    overflow: 'hidden',
  },
  /**
   * 입력칸은 **바탕보다 한 단계 가라앉은 면 + 헤어라인 테두리**로 그린다(2026-12-17).
   * 예전에는 `surface`(흰색) 위에 `surface`(흰색)이라, 흰 시트·흰 카드 안에서는 입력칸이
   * 아예 보이지 않았다(`폴더 이름` 아래가 빈 자리처럼 보이던 제보 IMG_9843). 밤 팔레트에서도
   * 같은 역할 이름이 어두운 면·옅은 테두리로 바뀌어 그대로 읽힌다.
   */
  input: {
    minHeight: 48,
    backgroundColor: colors.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.lineStrong,
    borderRadius: radius.control, borderCurve: 'continuous',
    paddingHorizontal: spacing.lg,
    paddingVertical: 16,
    fontSize: 15,
    color: colors.ink,
  },
  inputMultiline: { minHeight: 76, textAlignVertical: 'top', paddingTop: 12 },
  inputReview: { backgroundColor: colors.peanutSoft },
  inputError: { borderWidth: 1, borderColor: colors.danger },
  inputDisabled: { backgroundColor: colors.surfaceMuted, color: colors.inkSoft },
  error: { ...typography.caption, color: colors.danger },
  hint: { ...typography.caption, color: colors.inkFaint, fontFamily: fontFamily.regular },
});
