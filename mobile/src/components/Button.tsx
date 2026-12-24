import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import { AppText as Text } from './AppText';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { opacity, radius, spacing, typography, fontFamily } from '../theme';
import type { ThemeColors } from '../theme/dark';
import { useThemeColors } from '../hooks/useTheme';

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
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const inactive = disabled || loading;
  const palette = paletteFor(variant, colors);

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
          <Ionicons name={icon} size={size === 'sm' ? 16 : 20} color={palette.fg} />
        ) : null}
        <Text kind="tight" style={[styles.label, { color: palette.fg }, size === 'sm' ? styles.labelSmall : null, labelStyle]}>{label}</Text>
      </View>
    </PressableScale>
  );
}

function paletteFor(variant: Variant, colors: ThemeColors): { bg: string; fg: string; border: string } {
  if (variant === 'honey') return { bg: colors.accentSoft, fg: colors.ink, border: colors.accentSoft };
  if (variant === 'secondary') return { bg: colors.surfaceWarm, fg: colors.ink, border: colors.surfaceWarm };
  if (variant === 'ghost') return { bg: 'transparent', fg: colors.inkSoft, border: 'transparent' };
  if (variant === 'danger') return { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerSoft };
  return { bg: colors.primary, fg: colors.onPrimary, border: colors.primary };
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  base: {
    minHeight: 44,
    borderRadius: radius.control, borderCurve: 'continuous',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medium: { minHeight: 48, paddingVertical: 12, paddingHorizontal: spacing.xl },
  small: { minHeight: 44, paddingVertical: 8, paddingHorizontal: spacing.lg },
  fullWidth: { alignSelf: 'stretch' },
  content: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { ...typography.heading, fontFamily: fontFamily.bold },
  labelSmall: { fontSize: 13, fontFamily: fontFamily.bold },
  inactive: { opacity: opacity.disabled },
});
