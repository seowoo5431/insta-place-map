import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 하단 탭 아이콘의 활성 반응.
 *
 * - 탭이 켜지는 순간 아이콘이 살짝 작아졌다가 한 곡선의 짧은 타이밍(`motion.pop`)으로 돌아온다.
 *   화면이 바뀌는 것과 동시에 아이콘이 '톡' 하고 반응해 눌렀다는 것을 손끝 다음으로 알린다.
 * - 뒤에 깔리는 알약(선택 표시)은 `pillColor` 를 넘길 때만 `motion.transition` 동안 부드럽게 나타났다 사라진다(2026-12-22 2차부터 탭 바는 알약 없이 잉크 아이콘·라벨만).
 *   모션을 꺼 두면 알약만 즉시 켜지고 아이콘은 움직이지 않는다.
 * - `style` 은 알약과 아이콘이 함께 쓰는 칸 크기다(예: 56×32 알약).
 */
export interface TabIconBounceProps {
  active: boolean;
  children: React.ReactNode;
  /** 아이콘 뒤 알약 색. 없으면 알약을 그리지 않는다. */
  pillColor?: string;
  /** 칸 크기·모서리. 알약과 아이콘 중심이 이 칸을 함께 쓴다. */
  style?: StyleProp<ViewStyle>;
}

export function TabIconBounce({ active, children, pillColor, style }: TabIconBounceProps) {
  const { animated } = useMotionSettings();
  const bounce = useRef(new Animated.Value(1)).current;
  const pill = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    if (!animated) {
      bounce.setValue(1);
      pill.setValue(active ? 1 : 0);
      return undefined;
    }
    const fade = Animated.timing(pill, {
      toValue: active ? 1 : 0,
      duration: motion.transition,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    fade.start();
    if (!active) {
      bounce.setValue(1);
      return () => fade.stop();
    }
    bounce.setValue(0.84);
    const pop = Animated.timing(bounce, { toValue: 1, duration: motion.pop, easing: STANDARD_EASING, useNativeDriver: true });
    pop.start();
    return () => {
      fade.stop();
      pop.stop();
    };
  }, [active, animated, bounce, pill]);

  return (
    <Animated.View style={[styles.slot, style]}>
      {pillColor ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.pill, { backgroundColor: pillColor, opacity: pill }]}
        />
      ) : null}
      <Animated.View style={{ transform: [{ scale: bounce }] }}>{children}</Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  slot: { alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: 16, borderCurve: 'continuous' },
});
