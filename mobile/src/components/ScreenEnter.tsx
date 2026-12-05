import { useEffect, useRef } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';

/**
 * 화면·탭이 바뀔 때의 짧은 진입 모션(150~250ms).
 *
 * - `fade`: 불투명도만.
 * - `rise`: 첫 프레임부터 내용을 보여 주며 아래 10px에서 올라온다(탭 콘텐츠).
 * - `push`: 첫 프레임부터 내용을 보여 주며 오른쪽 14px에서 들어온다(상세·시트형 화면).
 * - 기기 '동작 줄이기'나 사용자가 끈 경우: 첫 프레임부터 완전히 보인다(모션 없음).
 * - 이 모션은 장식이라 입력을 막지 않는다. `pointerEvents="box-none"` 으로 자식만 누른다.
 */
export interface ScreenEnterProps {
  children: React.ReactNode;
  variant?: 'fade' | 'rise' | 'push';
  /** 직접 계산한 값이 있으면 넘긴다(없으면 설정을 읽는다). */
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  /** 같은 variant 라도 값이 바뀌면 다시 재생한다(예: 탭 키). */
  replayKey?: string | number;
}

export function ScreenEnter({ children, variant = 'fade', animated, style, replayKey }: ScreenEnterProps) {
  const motionPreference = useMotionSettings();
  const enabled = animated ?? motionPreference.animated;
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
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enabled, progress, replayKey]);

  const translate =
    variant === 'rise'
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] })
      : variant === 'push'
        ? progress.interpolate({ inputRange: [0, 1], outputRange: [14, 0] })
        : undefined;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        { flex: 1 },
        {
          opacity: enabled && variant === 'fade' ? progress : 1,
          transform: enabled && translate ? [{ translateX: variant === 'push' ? translate : 0 }, { translateY: variant === 'rise' ? translate : 0 }] : [],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}
