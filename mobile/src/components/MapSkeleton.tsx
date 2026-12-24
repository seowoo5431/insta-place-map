import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';

import { useThemeColors } from '../hooks/useTheme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { motion, radius, spacing, typography, fontFamily } from '../theme';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 지도 첫 로딩 스켈레톤(#40).
 *
 * 네이버 지도가 `onInitialized` 를 주기 전까지 흰 화면이 번쩍이던 자리에, 지도와 같은 결의
 * 옅은 격자·도로를 깔고 가운데에 "내 지도를 준비하고 있어요" 한 줄을 둔다.
 * - 캐릭터는 쓰지 않는다(캐릭터는 첫 스플래시에만 — 브랜드 원칙).
 * - 지도가 준비되면 200ms 로 사라진다(뚝 끊기지 않게). 동작 줄이기면 바로 사라진다.
 * - 화면 읽기 프로그램에는 "지도 불러오는 중"으로 읽힌다.
 */
export function MapSkeleton({ visible }: { visible: boolean }) {
  const colors = useThemeColors();
  const { animated } = useMotionSettings();
  const [rendered, setRendered] = useState(visible);
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sweep = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setRendered(true);
      if (animated) {
        Animated.timing(opacity, { toValue: 1, duration: motion.transition, easing: STANDARD_EASING, useNativeDriver: true }).start();
      } else {
        opacity.setValue(1);
      }
      return undefined;
    }
    if (!rendered) return undefined;
    if (!animated) {
      opacity.setValue(0);
      setRendered(false);
      return undefined;
    }
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: motion.transition,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) setRendered(false);
    });
    return () => animation.stop();
  }, [animated, opacity, rendered, visible]);

  useEffect(() => {
    if (!animated || !visible) return undefined;
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: 1400,
        easing: STANDARD_EASING,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [animated, sweep, visible]);

  if (!rendered) return null;

  const streets = [
    { left: '12%', top: 0, bottom: 0, width: 8 },
    { left: '38%', top: 0, bottom: 0, width: 4 },
    { left: '64%', top: 0, bottom: 0, width: 16 },
    { left: '86%', top: 0, bottom: 0, width: 4 },
    { top: '22%', left: 0, right: 0, height: 8 },
    { top: '46%', left: 0, right: 0, height: 4 },
    { top: '70%', left: 0, right: 0, height: 12 },
  ] as const;

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.wrap, { backgroundColor: colors.surfaceMuted, opacity }]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
    >
      <View style={StyleSheet.absoluteFill}>
        {streets.map((street, index) => (
          <View
            key={index}
            style={[
              styles.street,
              { backgroundColor: index % 3 === 0 ? colors.line : colors.card },
              street,
            ]}
          />
        ))}
        {/* 도시 블록: 도로 사이를 아주 옅게 채워 지도처럼 보이게. */}
        <View style={[styles.block, { left: '16%', top: '26%', backgroundColor: colors.card }]} />
        <View style={[styles.block, { left: '43%', top: '50%', width: '18%', height: '16%', backgroundColor: colors.card }]} />
        <View style={[styles.block, { left: '70%', top: '12%', width: '12%', height: '8%', backgroundColor: colors.card }]} />
      </View>

      {animated ? (
        <Animated.View
          style={[
            styles.sweep,
            {
              backgroundColor: colors.surface,
              transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-160, 420] }) }],
            },
          ]}
        />
      ) : null}

      <View
        style={[styles.badge, { backgroundColor: colors.surface, borderColor: colors.line }]}
        accessibilityRole="progressbar"
        accessibilityLabel="지도 불러오는 중"
      >
        <ActivityIndicator size="small" color={colors.accentDark} />
        <Text style={[styles.title, { color: colors.ink }]}>내 지도를 준비하고 있어요</Text>
        <Text style={[styles.hint, { color: colors.inkFaint }]}>저장한 곳을 지도 위에 올리는 중이에요</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  street: { position: 'absolute' },
  block: { position: 'absolute', width: '20%', height: '10%', borderRadius: 3, borderCurve: 'continuous', opacity: 0.9 },
  sweep: { position: 'absolute', top: 0, bottom: 0, width: 128, opacity: 0.5 },
  badge: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderRadius: radius.card, borderCurve: 'continuous',
    borderWidth: 1,
    maxWidth: 260,
  },
  title: { ...typography.heading, textAlign: 'center' },
  hint: { ...typography.caption, fontFamily: fontFamily.regular, textAlign: 'center' },
});
