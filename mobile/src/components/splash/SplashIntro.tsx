import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMotionSettings } from '../../hooks/useMotionSettings';
import { hideNativeSplash } from '../../services/splashScreen';
import { PeanutImage } from '../PeanutImage';
import {
  LOGIN_PEANUT_HEIGHT,
  SPLASH_BACKGROUND,
  SPLASH_CIRCLE_COLOR,
  SPLASH_CIRCLE_SIZE,
  SPLASH_PEANUT_HEIGHT,
  heroPeanutCenterY,
} from './peanutSplashArt';
import { SPLASH_TIMING, splashMinimumDuration } from './splashTiming';

/**
 * 앱이 켜질 때의 첫 화면(브랜드 인트로).
 *
 * **따뜻한 노란 바탕(#FFCF48) 가운데의 옅은 크림 원 위에서 1안 땅콩이가 톡 나타난다.**
 * 세션 확인이 끝나면 두 갈래로 갈린다.
 *
 * - `login`: 땅콩이가 로그인 화면 맨 위 자리로 작아지며 내려앉고, 그동안 노란 바탕이
 *   순백으로 바뀐다. 로그인 화면은 이 순간(`onMorph`)부터 배지·제목·버튼을 시차를 두고
 *   띄운다. 두 화면이 같은 치수(`peanutSplashArt`)를 보므로 내려앉은 자리와 로그인
 *   히어로의 자리가 정확히 겹친다 — 인트로를 벗길 때 그림이 튀지 않는다.
 * - `home`: 이미 로그인된 사람은 로그인 화면을 거치지 않는다. 땅콩이가 한 번 톡 튄 뒤
 *   화면 전체가 부드럽게 사라지며 지도 위로 넘어간다.
 *
 * 모든 움직임은 `Animated` + `useNativeDriver`(opacity·transform)로만 만들었다. JS 가
 * 바쁜 첫 순간에도 60fps 로 흐르고, Lottie 같은 별도 렌더러를 쓰지 않는다.
 * 화면 모션을 꺼 둔 사용자에게는 인사 없이 같은 그림만 보여 주고 바로 넘긴다.
 */
export type SplashDestination = 'login' | 'home';

export interface SplashIntroProps {
  /** 세션 확인이 끝나 넘어갈 준비가 되었는가. */
  leaving: boolean;
  /** 어디로 이어지는 인트로인가. */
  destination: SplashDestination;
  /** 땅콩이가 로그인 히어로 자리로 내려앉기 시작하는 순간. */
  onMorph?: () => void;
  /** 인트로가 완전히 끝나 화면에서 벗길 수 있는 순간. */
  onFinish: () => void;
}

export function SplashIntro({ leaving, destination, onMorph, onFinish }: SplashIntroProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { animated } = useMotionSettings();

  const pop = useRef(new Animated.Value(0)).current;
  const travel = useRef(new Animated.Value(0)).current;
  const circleOut = useRef(new Animated.Value(0)).current;
  const background = useRef(new Animated.Value(0)).current;
  const hop = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;

  const startedAt = useRef(Date.now());
  const finished = useRef(false);
  const morphFired = useRef(false);
  const onFinishRef = useRef(onFinish);
  const onMorphRef = useRef(onMorph);
  onFinishRef.current = onFinish;
  onMorphRef.current = onMorph;

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onFinishRef.current();
  };

  // 네이티브 스플래시(같은 그림·같은 노란 바탕)를 걷고, 같은 프레임에서 인사를 시작한다.
  useEffect(() => {
    hideNativeSplash();
    if (!animated) {
      pop.setValue(1);
      return undefined;
    }
    const intro = Animated.timing(pop, {
      toValue: 1,
      duration: SPLASH_TIMING.pop,
      easing: Easing.out(Easing.back(1.4)),
      useNativeDriver: true,
    });
    intro.start();
    return () => intro.stop();
  }, [animated, pop]);

  // 준비가 끝나면 최소 인사 시간을 채운 뒤, 갈 곳에 맞는 몸짓으로 넘긴다.
  useEffect(() => {
    if (!leaving) return undefined;
    const elapsed = Date.now() - startedAt.current;
    const wait = Math.max(0, splashMinimumDuration() - elapsed);

    const timer = setTimeout(() => {
      if (finished.current) return;
      if (!animated) {
        finish();
        return;
      }

      if (destination === 'home') {
        // 한 번 톡 튄 뒤 화면 전체가 사라진다.
        const greeting = Animated.sequence([
          Animated.timing(hop, {
            toValue: 1,
            duration: SPLASH_TIMING.hop / 2,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(hop, {
            toValue: 0,
            duration: SPLASH_TIMING.hop / 2,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
        ]);
        greeting.start(({ finished: played }) => {
          if (!played || finished.current) return;
          Animated.timing(exit, {
            toValue: 1,
            duration: SPLASH_TIMING.exit,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }).start(() => finish());
        });
        return;
      }

      // 로그인 화면으로: 땅콩이가 히어로 자리로 내려앉는다.
      if (!morphFired.current) {
        morphFired.current = true;
        onMorphRef.current?.();
      }
      Animated.parallel([
        Animated.timing(travel, {
          toValue: 1,
          duration: SPLASH_TIMING.morph,
          easing: Easing.bezier(0.22, 0.72, 0.2, 1),
          useNativeDriver: true,
        }),
        Animated.timing(circleOut, {
          toValue: 1,
          duration: SPLASH_TIMING.circle,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(SPLASH_TIMING.backgroundDelay),
          Animated.timing(background, {
            toValue: 1,
            duration: SPLASH_TIMING.background,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
      ]).start(({ finished: played }) => {
        if (played) finish();
      });
    }, wait);

    return () => clearTimeout(timer);
  }, [animated, background, circleOut, destination, hop, leaving, travel, exit]);

  const popScale = pop.interpolate({ inputRange: [0, 0.72, 1], outputRange: [0.9, 1.03, 1] });
  const hopScale = hop.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] });
  const hopLift = hop.interpolate({ inputRange: [0, 1], outputRange: [0, -14] });
  // 스플래시 중심 → 로그인 히어로 자리까지의 거리.
  const travelDistance = heroPeanutCenterY(insets.top) - height / 2;
  const travelY = travel.interpolate({ inputRange: [0, 1], outputRange: [0, travelDistance] });
  const travelScale = travel.interpolate({
    inputRange: [0, 1],
    outputRange: [1, LOGIN_PEANUT_HEIGHT / SPLASH_PEANUT_HEIGHT],
  });
  const exitOpacity = exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.screen, { opacity: exitOpacity }]}
    >
      <Animated.View style={[styles.background, { opacity: background.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]} />
      <Animated.View
        style={[
          styles.circle,
          {
            left: (width - SPLASH_CIRCLE_SIZE) / 2,
            top: (height - SPLASH_CIRCLE_SIZE) / 2,
            opacity: circleOut.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
            transform: [
              { scale: Animated.multiply(popScale, circleOut.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] })) },
            ],
          },
        ]}
      />
      <Animated.View
        style={[
          styles.peanut,
          {
            left: (width - Math.round(SPLASH_PEANUT_HEIGHT * 0.586)) / 2,
            top: (height - SPLASH_PEANUT_HEIGHT) / 2,
            transform: [
              { translateY: Animated.add(travelY, hopLift) },
              { scale: Animated.multiply(Animated.multiply(popScale, travelScale), hopScale) },
            ],
          },
        ]}
      >
        <PeanutImage height={SPLASH_PEANUT_HEIGHT} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    elevation: 100,
  },
  background: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: SPLASH_BACKGROUND,
  },
  circle: {
    position: 'absolute',
    width: SPLASH_CIRCLE_SIZE,
    height: SPLASH_CIRCLE_SIZE,
    borderRadius: SPLASH_CIRCLE_SIZE / 2,
    backgroundColor: SPLASH_CIRCLE_COLOR,
  },
  peanut: { position: 'absolute' },
});
