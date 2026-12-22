import { useEffect, useRef } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 나타날 때 한 번만 부드럽게 떠오르는 컨테이너(접히는 영역·상태 카드).
 * 화면 진입 모션과 달리 `flex:1` 을 잡지 않아, 일반 블록 안에 그대로 넣을 수 있다.
 */
export interface FadeViewProps {
  children: React.ReactNode;
  /** 값이 바뀌면 다시 재생한다(예: 안내 문구 교체). */
  replayKey?: string | number;
  /** 아래에서 올라오는 거리(px). 0이면 투명도만. */
  rise?: number;
  delay?: number;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function FadeView({ children, replayKey, rise = 6, delay = 0, animated, style }: FadeViewProps) {
  const { animated: motionOn } = useMotionSettings();
  const enabled = animated ?? motionOn;
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      delay,
      duration: motion.transition,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, enabled, progress, replayKey]);

  return (
    <Animated.View
      style={[
        enabled ? {
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }],
        } : null,
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** 값이 바뀔 때 살짝 커졌다 제자리로 오는 배지(체크 표시·완료 표시). */
export function Pop({
  children,
  trigger,
  animated,
  style,
}: {
  children: React.ReactNode;
  trigger: string | number;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { animated: motionOn } = useMotionSettings();
  const enabled = animated ?? motionOn;
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!enabled) {
      scale.setValue(1);
      return;
    }
    scale.setValue(0.72);
    const animation = Animated.timing(scale, {
      toValue: 1,
      duration: motion.pop,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enabled, scale, trigger]);

  return <Animated.View style={[style, enabled ? { transform: [{ scale }] } : null]}>{children}</Animated.View>;
}
