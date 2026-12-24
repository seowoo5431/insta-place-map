import { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { motion, pressScale, type PressIntensity } from '../theme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight, type HapticKind } from '../services/haptics';

import { STANDARD_EASING } from '../theme/easing';

/**
 * 누르는 순간 살짝 줄어들었다가, 손을 떼면 스프링으로 '쫀득하게' 돌아오는 Pressable.
 *
 * - 눌리는 반응은 `motion.press`(70ms) 안에 끝난다 — 손끝에 닿는 즉답.
 * - 손을 떼면 `motion.press` 길이의 timing 으로 같은 곡선을 따라 제자리로 돌아온다(오버슈트 없음).
 *   같은 프레임에 다시 눌러도 이전 애니메이션을 끊고 새로 시작해 눌림이 겹치지 않는다.
 * - 줄어드는 비율은 요소 크기에 따라 `intensity` 로 고른다(`chip` 0.97 · `button` 0.975 · `card` 0.98).
 *   작은 칩은 또렷하게, 큰 카드는 은은하게 — 카드를 많이 줄이면 흔들려 보인다.
 * - 바깥 `Pressable` 이 터치 영역이라, 줄어드는 동안에도 누를 수 있는 범위는 그대로다.
 *   폭(`flex:1`)은 반드시 `containerStyle` 로 준다(안쪽 `style` 에 주면 내용이 찌그러진다).
 * - `animated=false`(동작 줄이기·사용자 토글)면 크기 변화 없이 눌린 색만 남는다.
 *   눌림 자체는 계속 동작한다(모션은 장식).
 * - 손끝 피드백(`haptic`, 기본 on): 누르는 순간 아주 짧은 진동. 화면 모션을 꺼 둔
 *   사용자에게는 울리지 않는다(진동도 손맛이라 같은 설정을 따른다). 끄고 싶으면 `haptic={false}`.
 */
/** 손가락이 살짝 밀려도 누름이 풀리지 않는 기본 여유(iOS HIG 44pt 감각을 지킨다). */
const DEFAULT_PRESS_RETENTION = { top: 12, bottom: 12, left: 12, right: 12 } as const;

export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  /** 보이는 스타일. 안쪽 Animated.View 에 들어간다. */
  style?: StyleProp<ViewStyle>;
  /** 터치 영역 쪽 스타일(flex:1 등 배치용). */
  containerStyle?: StyleProp<ViewStyle>;
  /** 눌렀을 때 크기 비율. `intensity` 값보다 우선한다. */
  scaleTo?: number;
  /** 요소 크기에 맞춘 눌림 세기. 기본 `button`. */
  intensity?: PressIntensity;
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
  scaleTo,
  intensity = 'button',
  animated,
  haptic,
  hapticKind = 'tap',
  onPressIn,
  onPressOut,
  pressRetentionOffset,
  disabled,
  children,
  ...rest
}: PressableScaleProps) {
  const { animated: motionOn } = useMotionSettings();
  // 모션은 장식: 설정이 꺼져 있으면 크기 변화 없이 눌림 상태만 남는다.
  const enabled = animated ?? motionOn;
  // 진동도 같은 설정을 따른다 — 화면 모션을 꺼 둔 사람에게 손끝만 울리면 어긋난다.
  const hapticOn = haptic ?? motionOn;
  // 0 = 눌리지 않음, 1 = 눌림. 스케일과 살짝 가라앉는 정도를 함께 움직인다.
  const press = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!enabled) press.setValue(0);
    return () => press.stopAnimation();
  }, [enabled, press]);

  const target = scaleTo ?? pressScale[intensity] ?? pressScale.button;

  const pressIn = () => {
    press.stopAnimation();
    Animated.timing(press, {
      toValue: 1,
      duration: motion.press,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start();
  };

  /** 손을 뗄 때는 같은 곡선의 짧은 timing 으로 제자리로 — 오버슈트 없는 반듯한 복귀. */
  const springBack = () => {
    press.stopAnimation();
    Animated.timing(press, {
      toValue: 0,
      duration: motion.press,
      easing: STANDARD_EASING,
      useNativeDriver: true,
    }).start();
  };

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, target] });
  const opacity = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.92] });

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      // 손가락이 몇 px 미끄러져도 탭이 취소되지 않게 기본 여유를 둔다(화면이 준 값이 있으면 그대로 쓴다).
      pressRetentionOffset={pressRetentionOffset ?? DEFAULT_PRESS_RETENTION}
      style={({ pressed }) => [containerStyle, !enabled && pressed ? { opacity: 0.9 } : null]}
      onPressIn={(event) => {
        if (!disabled && hapticOn) hapticLight(hapticKind, hapticOn);
        if (enabled) pressIn();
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
