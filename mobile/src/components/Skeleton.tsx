import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useMotionSettings } from '../hooks/useMotionSettings';
import { radius, spacing } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 불러오는 동안 자리를 지키는 회색 블록(스켈레톤).
 *
 * - 화면이 갑자기 비었다가 목록으로 튀는 느낌을 줄인다. 스피너 하나보다 "곧 여기에
 *   내용이 온다"가 잘 읽힌다.
 * - 빛이 왼쪽에서 오른쪽으로 한 번씩 지나간다(shimmer, 1.1초). 네이티브 드라이버만 쓴다.
 * - 화면 모션을 꺼 두면 움직이지 않는 회색 면만 남는다(정보는 그대로).
 * - 스크린 리더에는 한 번만 "불러오는 중"으로 읽히고, 블록 자체는 숨긴다.
 */
export interface SkeletonProps {
  width?: number | `${number}%`;
  height?: number;
  /** 모서리 반경. 기본 10. */
  corner?: number;
  style?: StyleProp<ViewStyle>;
}

export function Skeleton({ width = '100%', height = 14, corner = radius.chip, style }: SkeletonProps) {
  const { animated } = useMotionSettings();
  const colors = useThemeColors();
  const { scheme } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [measured, setMeasured] = useState(0);
  const sweep = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animated || measured <= 0) {
      sweep.setValue(0);
      return;
    }
    sweep.setValue(0);
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: 1100,
        easing: STANDARD_EASING,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [animated, measured, sweep]);

  const shineWidth = Math.max(48, measured * 0.45);
  const translateX = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [-shineWidth, measured + shineWidth],
  });

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.width);
        if (next !== measured) setMeasured(next);
      }}
      style={[styles.block, { width, height, borderRadius: corner, borderCurve: 'continuous' }, style]}
    >
      {animated ? (
        <Animated.View
          style={[styles.shine, scheme === 'dark' ? styles.shineDark : null, { width: shineWidth, transform: [{ translateX }, { rotate: '12deg' }] }]}
        />
      ) : null}
    </View>
  );
}

/** 장소 목록 한 줄 자리(썸네일 + 제목 + 보조 줄). */
export function PlaceSkeletonRow({ compact = false }: { compact?: boolean }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[styles.row, compact ? styles.rowCompact : null]}>
      <Skeleton width={compact ? 44 : 56} height={compact ? 44 : 56} corner={compact ? radius.chip : radius.control} />
      <View style={styles.rowText}>
        <Skeleton width="62%" height={15} />
        <Skeleton width="86%" height={12} corner={6} />
      </View>
    </View>
  );
}

/** 목록 자리를 여러 줄로. 스크린 리더에는 묶어서 한 번만 알린다. */
export function SkeletonList({ rows = 3, compact = false, label = '불러오는 중' }: { rows?: number; compact?: boolean; label?: string }) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={styles.list}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={index > 0 ? styles.rowGap : null}>
          <PlaceSkeletonRow compact={compact} />
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  block: { backgroundColor: colors.surfaceWarm, overflow: 'hidden' },
  shineDark: { backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  shine: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    width: 60,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  list: { gap: spacing.md, paddingVertical: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  rowCompact: { paddingVertical: spacing.xs },
  rowText: { flex: 1, gap: 8 },
  rowGap: { marginTop: 0 },
});
