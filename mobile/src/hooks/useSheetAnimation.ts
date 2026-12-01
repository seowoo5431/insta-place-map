import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';

/**
 * 시트(모달) 진입 모션.
 *
 * - Modal 은 `animationType="none"` 으로 두고, 시트·배경만 직접 움직인다(220ms).
 * - 배경은 투명도만, 시트는 살짝 아래에서 올라오며 나타난다.
 * - 동작 줄이기·사용자 토글이 켜져 있으면 처음부터 제자리에 있다.
 * - 닫을 때는 즉시 사라진다(입력 지연 없음).
 */
export function useSheetAnimation(visible: boolean) {
  const preference = useMotionSettings();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    if (!preference.ready || !preference.animated) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: motion.sheet,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [preference.animated, preference.ready, progress, visible]);

  return {
    backdropStyle: { opacity: progress },
    sheetStyle: {
      opacity: progress,
      transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
    },
  };
}
