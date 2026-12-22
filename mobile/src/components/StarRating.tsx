import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PressableScale } from './PressableScale';
import { AppText } from './AppText';
import { motion, spacing, typography, fontFamily } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import { useMotionSettings } from '../hooks/useMotionSettings';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 별점(1~5). 별 하나를 누르면 그 별만 살짝 튀며 채워지고, 손끝에 선택 진동이 온다.
 *
 * - 다시 같은 별을 누르면 0(평가 안 함)으로 돌아간다 — 화면이 그 규칙을 그대로 쓴다.
 * - 채워지는 별은 `motion.pop` 길이의 timing 으로 0.86 → 1 로 작게 돌아온다(오버슈트 없음).
 * - 모션을 꺼 두면 크기 변화 없이 채움만 바뀐다.
 */
export interface StarRatingProps {
  value: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  /** 별 크기(px). 기본 26. */
  size?: number;
  /** 오른쪽에 붙는 힌트 문구를 직접 그린다(기본 `N점` / `아직 평가 전`). */
  showHint?: boolean;
}

export function StarRating({ value, onChange, disabled = false, size = 26, showHint = true }: StarRatingProps) {
  const colors = useThemeColors();
  return (
    <View style={styles.row}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          filled={star <= value}
          size={size}
          disabled={disabled}
          label={`별점 ${star}`}
          onPress={() => onChange(value === star ? 0 : star)}
          filledColor={colors.accent}
          emptyColor={colors.inkFaint}
        />
      ))}
      {showHint ? (
        <AppText kind="tight" style={[styles.hint, { color: colors.inkFaint }]}>
          {value > 0 ? `${value}점` : '아직 평가 전'}
        </AppText>
      ) : null}
    </View>
  );
}

function Star({
  filled,
  size,
  disabled,
  label,
  onPress,
  filledColor,
  emptyColor,
}: {
  filled: boolean;
  size: number;
  disabled: boolean;
  label: string;
  onPress: () => void;
  filledColor: string;
  emptyColor: string;
}) {
  const { animated } = useMotionSettings();
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!animated || !filled) {
      scale.setValue(1);
      return undefined;
    }
    scale.setValue(0.86);
    const animation = Animated.timing(scale, { toValue: 1, duration: motion.pop, easing: STANDARD_EASING, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [animated, filled, scale]);

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: filled, disabled }}
      disabled={disabled}
      intensity="chip"
      hapticKind="select"
      onPress={onPress}
      hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={filled ? 'star' : 'star-outline'} size={size} color={filled ? filledColor : emptyColor} />
      </Animated.View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hint: { ...typography.caption, marginLeft: spacing.xs, fontFamily: fontFamily.regular },
});
