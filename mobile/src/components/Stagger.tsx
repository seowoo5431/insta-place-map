import { useEffect, useRef } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 목록·코스 카드의 순차 등장(staggered fade-up).
 *
 * `index`에 따라 24ms씩 늦게 시작해 위에서 아래로 물결처럼 나타난다.
 * - 첫 8개까지만 지연을 늘린다(긴 목록의 아래쪽이 늦게 뜨는 답답함을 막는다).
 * - `animated=false`(동작 줄이기·사용자 토글)면 첫 프레임부터 완전히 보인다.
 */
export interface StaggerProps {
  children: React.ReactNode;
  /** 목록에서의 순서(0부터). */
  index: number;
  /** 카드 사이 간격(ms). 기본 24. */
  step?: number;
  /** 지연을 늘릴 최대 순서. 기본 8. */
  maxIndex?: number;
  /** 아래에서 올라오는 거리(px). */
  rise?: number;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
}

export const STAGGER_STEP = motion.stagger;

export function Stagger({ children, index, step = STAGGER_STEP, maxIndex = 8, rise = 10, animated, style }: StaggerProps) {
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
      duration: motion.transition,
      delay: Math.min(Math.max(0, index), maxIndex) * step,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enabled, index, maxIndex, progress, step]);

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
