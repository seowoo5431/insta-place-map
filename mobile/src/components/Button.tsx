import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { colors, radius, spacing, typography } from '../theme';

type Variant = 'primary' | 'honey' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: Variant;
  size?: 'md' | 'sm';
  loading?: boolean;
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap | null;
  fullWidth?: boolean;
  labelStyle?: StyleProp<TextStyle>;
}

/**
 * 버튼. 화면마다 강조는 하나만 — `primary`(딥 차콜 채움)는 각 화면에 하나만 둔다.
 * 나머지는 `secondary`(라이트그레이 면, 테두리 없음)와 `ghost`(글자만)로 둔다.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  icon = null,
  fullWidth = false,
  labelStyle,
}: ButtonProps) {
  const inactive = disabled || loading;
  const palette = PALETTE[variant];

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      onPress={onPress}
      disabled={inactive}
      containerStyle={fullWidth ? styles.fullWidth : undefined}
      style={[
        styles.base,
        size === 'sm' ? styles.small : styles.medium,
        { backgroundColor: palette.bg, borderColor: palette.border },
        fullWidth ? styles.fullWidth : null,
        inactive ? styles.inactive : null,
      ]}
    >
      <View style={styles.content}>
        {loading ? (
          <ActivityIndicator size="small" color={palette.fg} />
        ) : icon ? (
          <Ionicons name={icon} size={size === 'sm' ? 15 : 17} color={palette.fg} />
        ) : null}
        <Text style={[styles.label, { color: palette.fg }, size === 'sm' ? styles.labelSmall : null, labelStyle]}>{label}</Text>
      </View>
    </PressableScale>
  );
}

const PALETTE: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary },
  honey: { bg: colors.accentSoft, fg: colors.ink, border: colors.accentSoft },
  secondary: { bg: colors.card, fg: colors.ink, border: colors.card },
  ghost: { bg: 'transparent', fg: colors.inkSoft, border: 'transparent' },
  danger: { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerSoft },
};

const styles = StyleSheet.create({
  base: {
    minHeight: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medium: { paddingVertical: 14, paddingHorizontal: spacing.xl },
  small: { paddingVertical: 9, paddingHorizontal: spacing.lg },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { ...typography.subtitle, fontWeight: '700' },
  labelSmall: { fontSize: 13, fontWeight: '700' },
  inactive: { opacity: 0.45 },
});
