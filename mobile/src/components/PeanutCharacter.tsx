import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '../styles/theme';

/**
 * 땅콩 캐릭터.
 *
 * - 상태 4가지: `idle`(작은 눈 깜빡임) · `searching`(장소 찾는 동작) ·
 *   `planting`(핀을 심고 기뻐함) · `calm_error`(차분한 표정).
 * - 지금은 이미지·Lottie 에셋이 없어 `View` 도형으로 그린다. 나중에 에셋이 오면
 *   `renderState`에 상태별 렌더러만 넘기면 되고, 화면 코드는 바뀌지 않는다.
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
  /** 높이 기준 크기(px). 기본 96. */
  size?: number;
  /** 실제로 움직일지. 기기 동작 줄이기 + 사용자 토글을 합친 값. */
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  /** 나중에 Lottie/이미지 에셋으로 교체할 때 쓰는 상태별 렌더러. */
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

const TAN = '#EFD3A6';
const TAN_EDGE = '#D8B57E';
const TAN_DARK = '#C79A5B';

export function PeanutCharacter({
  state,
  size = 96,
  animated = true,
  style,
  renderState,
  accessibilityLabel,
}: PeanutCharacterProps) {
  const pulse = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(1)).current;
  const pinDrop = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    pulse.setValue(0);
    blink.setValue(1);
    pinDrop.setValue(0);
    if (!animated) return;

    const loops: Animated.CompositeAnimation[] = [];

    if (state === 'idle') {
      loops.push(
        Animated.loop(
          Animated.timing(pulse, {
            toValue: 1,
            duration: 2200,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ),
        Animated.loop(
          Animated.sequence([
            Animated.delay(2400),
            Animated.timing(blink, { toValue: 0.12, duration: 90, useNativeDriver: true }),
            Animated.timing(blink, { toValue: 1, duration: 130, useNativeDriver: true }),
            Animated.delay(1600),
          ]),
        ),
      );
    } else if (state === 'searching') {
      loops.push(
        Animated.loop(
          Animated.sequence([
            Animated.timing(pulse, { toValue: 1, duration: 620, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
            Animated.timing(pulse, { toValue: 0, duration: 620, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          ]),
        ),
        Animated.loop(
          Animated.sequence([
            Animated.delay(1500),
            Animated.timing(blink, { toValue: 0.2, duration: 100, useNativeDriver: true }),
            Animated.timing(blink, { toValue: 1, duration: 140, useNativeDriver: true }),
          ]),
        ),
      );
    } else if (state === 'planting') {
      loops.push(
        Animated.loop(
          Animated.sequence([
            Animated.timing(pulse, { toValue: 1, duration: 300, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            Animated.timing(pulse, { toValue: 0, duration: 420, easing: Easing.in(Easing.quad), useNativeDriver: true }),
          ]),
        ),
      );
      Animated.sequence([
        Animated.timing(pinDrop, { toValue: 1, duration: 260, easing: Easing.out(Easing.back(2)), useNativeDriver: true }),
      ]).start();
    }

    for (const loop of loops) loop.start();

    return () => {
      for (const loop of loops) loop.stop();
      pulse.stopAnimation();
      blink.stopAnimation();
      pinDrop.stopAnimation();
    };
  }, [animated, state, pulse, blink, pinDrop]);

  const custom = renderState?.[state];
  if (custom) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel ?? PEANUT_STATE_LABELS[state]}
        style={style}
      >
        {custom({ state, size, animated })}
      </View>
    );
  }

  const geometry = useMemo(() => {
    const height = size;
    const width = size * 0.86;
    return {
      width,
      height,
      lobeBottom: { width: width * 0.92, height: height * 0.62, left: width * 0.04, top: height * 0.36 },
      lobeTop: { width: width * 0.72, height: height * 0.5, left: width * 0.14, top: height * 0.02 },
      eyeSize: Math.max(4, size * 0.075),
      mouthWidth: size * 0.12,
      cheekSize: Math.max(5, size * 0.1),
      pinSize: Math.max(12, size * 0.3),
    };
  }, [size]);

  const bodyMotion = useMemo<Animated.WithAnimatedValue<ViewStyle>>(() => {
    if (!animated) return {};
    switch (state) {
      case 'searching':
        return {
          transform: [
            { translateY: pulse.interpolate({ inputRange: [0, 1], outputRange: [2, -5] }) },
            { rotate: pulse.interpolate({ inputRange: [0, 1], outputRange: ['-2deg', '2deg'] }) },
          ],
        };
      case 'planting':
        return {
          transform: [
            { translateY: pulse.interpolate({ inputRange: [0, 1], outputRange: [0, -9] }) },
            { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) },
          ],
        };
      case 'calm_error':
        return { transform: [{ rotate: '-3deg' }] };
      default:
        return { transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.025] }) }] };
    }
  }, [animated, pulse, state]);

  const eyeMotion = useMemo<Animated.WithAnimatedValue<ViewStyle>>(() => {
    const scaleY = animated ? blink : 1;
    if (!animated) return { transform: [{ scaleY: 1 }] };
    if (state === 'searching') {
      return {
        transform: [
          { scaleY },
          { translateX: pulse.interpolate({ inputRange: [0, 1], outputRange: [-2.5, 2.5] }) },
        ],
      };
    }
    return { transform: [{ scaleY }] };
  }, [animated, blink, pulse, state]);

  const pinMotion = useMemo<Animated.WithAnimatedValue<ViewStyle>>(() => {
    if (!animated) return { opacity: 1, transform: [{ translateY: 0 }] };
    return {
      opacity: pinDrop.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
      transform: [{ translateY: pinDrop.interpolate({ inputRange: [0, 1], outputRange: [-size * 0.55, 0] }) }],
    };
  }, [animated, pinDrop, size]);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? PEANUT_STATE_LABELS[state]}
      style={[{ width: geometry.width, height: geometry.height }, style]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, bodyMotion]}>
        <View
          style={[
            styles.lobe,
            {
              backgroundColor: TAN,
              borderColor: TAN_EDGE,
              width: geometry.lobeBottom.width,
              height: geometry.lobeBottom.height,
              left: geometry.lobeBottom.left,
              top: geometry.lobeBottom.top,
            },
          ]}
        />
        <View
          style={[
            styles.lobe,
            {
              backgroundColor: TAN,
              borderColor: TAN_EDGE,
              width: geometry.lobeTop.width,
              height: geometry.lobeTop.height,
              left: geometry.lobeTop.left,
              top: geometry.lobeTop.top,
            },
          ]}
        />
        {/* 땅콩 껍질의 가운데 홈 */}
        <View
          style={[
            styles.seam,
            {
              width: geometry.width * 0.5,
              left: geometry.width * 0.25,
              top: geometry.height * 0.47,
              backgroundColor: TAN_DARK,
            },
          ]}
        />

        {/* 눈 */}
        <View style={[styles.eyeRow, { top: geometry.height * 0.2, left: 0, right: 0 }]}>
          <Animated.View
            style={[
              styles.eye,
              eyeMotion,
              {
                width: geometry.eyeSize,
                height: geometry.eyeSize,
                borderRadius: geometry.eyeSize / 2,
                marginRight: geometry.width * 0.16,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.eye,
              eyeMotion,
              { width: geometry.eyeSize, height: geometry.eyeSize, borderRadius: geometry.eyeSize / 2 },
            ]}
          />
        </View>

        {/* 볼 */}
        <View
          style={[
            styles.cheek,
            {
              width: geometry.cheekSize,
              height: geometry.cheekSize * 0.6,
              borderRadius: geometry.cheekSize,
              top: geometry.height * 0.3,
              left: geometry.width * 0.13,
            },
          ]}
        />
        <View
          style={[
            styles.cheek,
            {
              width: geometry.cheekSize,
              height: geometry.cheekSize * 0.6,
              borderRadius: geometry.cheekSize,
              top: geometry.height * 0.3,
              right: geometry.width * 0.13,
            },
          ]}
        />

        {/* 입: 기쁨은 곡선, 실패는 차분한 일자 */}
        <View
          style={[
            state === 'calm_error' ? styles.mouthFlat : styles.mouthSmile,
            {
              width: geometry.mouthWidth,
              left: (geometry.width - geometry.mouthWidth) / 2,
              top: geometry.height * (state === 'calm_error' ? 0.33 : 0.32),
              borderColor: colors.ink,
            },
          ]}
        />

        {state === 'planting' ? (
          <View style={[styles.pin, { left: geometry.width * 0.78, top: geometry.height * 0.02 }]}>
            <Animated.View style={pinMotion}>
              <Ionicons name="location" size={geometry.pinSize} color={colors.coral} />
            </Animated.View>
          </View>
        ) : null}

        {state === 'searching' ? (
          <View style={[styles.magnifier, { right: -geometry.width * 0.06, top: geometry.height * 0.02 }]}>
            <Ionicons name="search" size={geometry.pinSize} color={colors.accentDark} />
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  lobe: { position: 'absolute', borderWidth: 1.5, borderRadius: 999 },
  seam: { position: 'absolute', height: 2, borderRadius: 2, opacity: 0.5 },
  eyeRow: { position: 'absolute', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  eye: { backgroundColor: colors.ink },
  cheek: { position: 'absolute', backgroundColor: colors.coralSoft, opacity: 0.9 },
  mouthSmile: {
    position: 'absolute',
    height: 6,
    borderBottomWidth: 2,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
  },
  mouthFlat: { position: 'absolute', height: 2, borderBottomWidth: 2, borderRadius: 2 },
  pin: { position: 'absolute' },
  magnifier: { position: 'absolute' },
});
