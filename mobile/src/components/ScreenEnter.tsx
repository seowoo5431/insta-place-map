import { useEffect, useRef } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { SCREEN_ENTER_DURATION, screenEnterValues, type ScreenEnterVariant } from '../utils/transition';

/**
 * 화면·탭이 바뀔 때의 짧은 진입 모션(150~250ms, #37).
 *
 * - `fade`: 불투명도만.
 * - `rise`: 첫 프레임부터 내용을 보여 주며 아래에서 살짝 올라온다(탭 콘텐츠).
 * - `push`: 첫 프레임부터 내용을 보여 주며 오른쪽에서 들어온다(상세·시트형 화면).
 * - 모든 변형은 0.992 → 1 로 아주 조금 커지며 자리 잡는다(떠오르는 느낌).
 * - 기기 '동작 줄이기'나 사용자가 끈 경우: 첫 프레임부터 완전히 보인다(모션 없음).
 * - 이 모션은 장식이라 입력을 막지 않는다. `pointerEvents="box-none"` 으로 자식만 누른다.
 */
export interface ScreenEnterProps {
  children: React.ReactNode;
  variant?: ScreenEnterVariant;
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
  const values = screenEnterValues(variant);

  useEffect(() => {
    if (!enabled) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: SCREEN_ENTER_DURATION,
      // 빠르게 출발해 부드럽게 멈춘다(기본 iOS 전환과 같은 결).
      easing: Easing.bezier(0.22, 0.9, 0.24, 1),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enabled, progress, replayKey]);

  const translateX = values.translateXFrom
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [values.translateXFrom, 0] })
    : 0;
  const translateY = values.translateYFrom
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [values.translateYFrom, 0] })
    : 0;
  const scale = values.scaleFrom !== 1
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [values.scaleFrom, 1] })
    : 1;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        { flex: 1 },
        {
          opacity: enabled && values.opacityFrom === 0 ? progress : 1,
          transform: enabled ? [{ translateX }, { translateY }, { scale }] : [],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** 다른 모듈이 같은 길이를 참고할 수 있게 다시 내보낸다. */
export const SCREEN_ENTER_MS = Math.max(motion.transition, SCREEN_ENTER_DURATION);
