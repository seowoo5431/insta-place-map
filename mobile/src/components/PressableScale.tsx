import { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { motion } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight, type HapticKind } from '../services/haptics';

/**
 * 누르는 순간 살짝 줄어드는 Pressable.
 *
 * - 반응은 `motion.tap`(90ms) 안에 끝난다. 손을 떼면 천천히 돌아온다.
 * - 바깥 `Pressable` 이 터치 영역이라, 줄어드는 동안에도 누를 수 있는 범위는 그대로다.
 * - `animated=false`(동작 줄이기·사용자 토글)면 크기 변화 없이 눌린 색만 남는다.
 *   눌림 자체는 계속 동작한다(모션은 장식).
 * - 손끝 피드백(`haptic`, 기본 on): 누르는 순간 아주 짧은 진동을 준다. 화면 모션을 꺼 둔
 *   사용자에게는 울리지 않는다(진동도 손맛이라 같은 설정을 따른다). 끄고 싶으면 `haptic={false}`.
 */
export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  /** 보이는 스타일. 안쪽 Animated.View 에 들어간다. */
  style?: StyleProp<ViewStyle>;
  /** 터치 영역 쪽 스타일(flex:1 등 배치용). */
  containerStyle?: StyleProp<ViewStyle>;
  /** 눌렀을 때 크기 비율. */
  scaleTo?: number;
  /** 넘기지 않으면 앱의 모션 설정을 따른다. */
  animated?: boolean;
  /** 누를 때 손끝 진동. 넘기지 않으면 앱의 모션 설정을 따른다. */
  haptic?: boolean;
  /** 진동 종류. 기본은 가장 가벼운 탭. */
  hapticKind?: HapticKind;
  children?: React.ReactNode;
}

export function PressableScale({
  style,
  containerStyle,
  scaleTo = 0.97,
  animated,
  haptic,
  hapticKind = 'tap',
  onPressIn,
  onPressOut,
  disabled,
  children,
  ...rest
}: PressableScaleProps) {
  const { animated: motionOn } = useMotionSettings();
  // 모션은 장식: 설정이 꺼져 있으면 크기 변화 없이 눌림 상태만 남는다.
  const enabled = animated ?? motionOn;
  // 진동도 같은 설정을 따른다 — 화면 모션을 꺼 둔 사람에게 손끝만 울리면 어긋난다.
  const hapticOn = haptic ?? motionOn;
  // 0 = 눌리지 않음, 1 = 눌림. 스케일과 살짝 어두워지는 정도를 함께 움직인다.
  const press = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!enabled) press.setValue(0);
    return () => press.stopAnimation();
  }, [enabled, press]);

  const animateTo = (value: number, duration: number) => {
    Animated.timing(press, {
      toValue: value,
      duration,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  };

  /** 손을 뗄 때는 스프링으로 살짝 튀며 제자리로 — "쫀득한" 리듬. */
  const springBack = () => {
    Animated.spring(press, {
      toValue: 0,
      friction: 6,
      tension: 220,
      useNativeDriver: true,
    }).start();
  };

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] });
  const opacity = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] });

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      style={({ pressed }) => [containerStyle, !enabled && pressed ? { opacity: 0.9 } : null]}
      onPressIn={(event) => {
        if (!disabled && hapticOn) hapticLight(hapticKind, hapticOn);
        if (enabled) animateTo(1, motion.tap);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        if (enabled) springBack();
        onPressOut?.(event);
      }}
    >
      {/* style 을 뒤에 두어 비활성(opacity 0.45) 같은 화면 지정 값을 덮지 않는다. */}
      <Animated.View style={[enabled ? { opacity, transform: [{ scale }] } : null, style]}>{children}</Animated.View>
    </Pressable>
  );
}
