import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';

/**
 * 땅콩 캐릭터.
 *
 * - 상태 4가지: `idle`(가만히 숨쉬기) · `searching`(좌우로 기웃거리며 찾기) ·
 *   `planting`(핀을 꽂고 통통 튀며 기뻐함) · `calm_error`(차분히 기울어 알려 줌).
 * - 그림은 `assets/peanut-*.png` 3D 클레이 렌더 이미지를 그대로 쓴다(도형 조립 없음). 투명 PNG 라
 *   흰 바탕·라이트그레이 카드 어디에 놓아도 배경이 남지 않는다.
 * - 움직임은 `scale`·`rotate`·`opacity` 만 쓴다(네이티브 드라이버). 도형이 아니라 그림 한 장이라
 *   프레임마다 다시 그리지 않아도 된다.
 * - `animated=false`면 같은 그림을 정지 상태로 그린다(동작 줄이기·사용자 설정).
 * - 애니메이션은 장식이라, 재생이 끝나기를 기다리게 만들지 않는다(호출부가 기다리지 않음).
 */
export type PeanutState = 'idle' | 'searching' | 'planting' | 'calm_error';

export interface PeanutRenderContext {
  state: PeanutState;
  size: number;
  animated: boolean;
}

export interface PeanutCharacterProps {
  state: PeanutState;
  /** 그림 한 변의 크기(px). 기본 96. */
  size?: number;
  /** 실제로 움직일지. 기기 동작 줄이기 + 사용자 토글을 합친 값. */
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  /** 다른 그림·Lottie 로 바꿀 때 쓰는 상태별 렌더러. */
  renderState?: Partial<Record<PeanutState, (context: PeanutRenderContext) => React.ReactNode>>;
  /** 화면 낭독기 설명. 없으면 상태별 기본 문구. */
  accessibilityLabel?: string;
}

export const PEANUT_STATE_LABELS: Record<PeanutState, string> = {
  idle: '땅콩 캐릭터가 쉬고 있어요.',
  searching: '땅콩 캐릭터가 장소를 찾고 있어요.',
  planting: '땅콩 캐릭터가 핀을 심고 기뻐해요.',
  calm_error: '땅콩 캐릭터가 차분히 알려 주고 있어요. 실패 원인은 옆 안내 글을 참고하세요.',
};

/** 상태별 그림. 같은 캐릭터를 같은 크기·같은 여백으로 잘라 두었다. */
export const PEANUT_STATE_IMAGES: Record<PeanutState, ImageSourcePropType> = {
  idle: require('../../assets/peanut-idle.png'),
  searching: require('../../assets/peanut-searching.png'),
  planting: require('../../assets/peanut-planting.png'),
  calm_error: require('../../assets/peanut-error.png'),
};

export function PeanutCharacter({
  state,
  size = 96,
  animated = true,
  style,
  renderState,
  accessibilityLabel,
}: PeanutCharacterProps) {
  const enter = useRef(new Animated.Value(0)).current;
  const clock = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    enter.setValue(animated ? 0 : 1);
    clock.setValue(0);
    if (!animated) return;

    // 상태가 바뀔 때: 살짝 작게 시작해 제자리로(그림이 툭 바뀌지 않게).
    Animated.timing(enter, {
      toValue: 1,
      duration: motion.success,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();

    let loop: Animated.CompositeAnimation | null = null;
    if (state === 'idle') {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(clock, {
            toValue: 1,
            duration: 2600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(clock, {
            toValue: 0,
            duration: 2600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
    } else if (state === 'searching') {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(clock, {
            toValue: 1,
            duration: 900,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(clock, {
            toValue: 0,
            duration: 900,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
    } else if (state === 'planting') {
      // 한 번은 크게 들썩이고, 그 뒤에는 잔잔하게 오르내린다.
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(clock, {
            toValue: 1,
            duration: 420,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(clock, {
            toValue: 0,
            duration: 620,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.delay(900),
        ]),
      );
    }
    // calm_error 는 움직이지 않는다(차분한 표정 + 살짝 기운 자세).

    loop?.start();
    return () => {
      loop?.stop();
      clock.stopAnimation();
      enter.stopAnimation();
    };
  }, [animated, enter, clock, state]);

  const bodyStyle = useMemo<Animated.WithAnimatedValue<ViewStyle>>(() => {
    if (!animated) {
      return { opacity: 1, transform: state === 'calm_error' ? [{ rotate: '-2deg' }] : [{ scale: 1 }] };
    }
    const breathe = clock.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] });
    const rise = clock.interpolate({ inputRange: [0, 1], outputRange: [0, -3] });
    const sway = clock.interpolate({ inputRange: [0, 1], outputRange: ['-3.5deg', '3.5deg'] });
    const swing = clock.interpolate({ inputRange: [0, 1], outputRange: [1, -5] });

    switch (state) {
      case 'searching':
        return { opacity: enter, transform: [{ rotate: sway }, { translateY: swing }] };
      case 'planting':
        return {
          opacity: enter,
          transform: [
            {
              scale: clock.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }),
            },
            { translateY: clock.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }) },
          ],
        };
      case 'calm_error':
        return {
          opacity: enter,
          transform: [
            { rotate: '-2.5deg' },
            { translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) },
          ],
        };
      default:
        return { opacity: enter, transform: [{ scale: breathe }, { translateY: rise }] };
    }
  }, [animated, clock, enter, state]);

  const custom = renderState?.[state];

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? PEANUT_STATE_LABELS[state]}
      style={[{ width: size, height: size }, style]}
    >
      {custom ? (
        custom({ state, size, animated })
      ) : (
        <Animated.View style={[StyleSheet.absoluteFill, styles.body, bodyStyle]}>
          <Image
            source={PEANUT_STATE_IMAGES[state]}
            style={styles.image}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
});
