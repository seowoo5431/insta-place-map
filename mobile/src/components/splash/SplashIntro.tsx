import { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Image,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { useMotionSettings } from '../../hooks/useMotionSettings';
import { hideNativeSplash } from '../../services/splashScreen';
import { colors, spacing, typography } from '../../theme';
import { PeanutLottie } from '../PeanutLottie';
import { SPLASH_CHARACTER, SPLASH_TITLE } from './peanutSplashArt';
import {
  SPLASH_BREATHE_LIFT,
  SPLASH_ENTER_OFFSET,
  SPLASH_ENTER_SCALE,
  SPLASH_HOP_LIFT,
  SPLASH_HOP_SCALE,
  SPLASH_TIMING,
  splashMinimumDuration,
} from './splashTiming';

/**
 * 앱이 켜질 때의 첫 화면(브랜드 인트로).
 *
 * 카카오뱅크처럼 **순백 바탕 위에서 땅콩이가 아래에서 통통 튀어 오르며 인사하고,
 * 아래에 '땅콩' 타이틀이 따라 나타난다.** 준비가 끝나면 화면 전체가 부드럽게 사라지며
 * 로그인 화면이나 지도로 넘어간다.
 *
 * 인사하는 그림은 **Lottie 벡터 애니메이션**(`assets/lottie/peanut-mascot.json`)이 맡는다 —
 * 안에서 가볍게 들썩이고 눈을 깜빡이며 지도 핀이 톡 튀어나온다. Lottie 모듈이 없는 환경
 * (node 테스트·웹 번들)에서는 `splash-peanut.png` 로 조용히 물러선다.
 *
 * - 네이티브 스플래시와 같은 그림·같은 자리에 그리므로, 앱이 켜질 때 흰 화면이 번쩍이지 않는다.
 * - 화면 모션을 꺼 두면 그림과 타이틀을 처음부터 정지 상태로 보여 주고, 넘어갈 때만 짧게 사라진다.
 * - 이 인트로는 **장식**이다. 인사가 끝나기 전에 준비가 끝나도 최소 시간만 채우고 넘어간다.
 */
export interface SplashIntroProps {
  /** 준비가 끝나 화면을 넘길 준비가 되었는가. */
  leaving: boolean;
  /** 인트로가 완전히 사라진 뒤 호출된다(이때 첫 화면에서 인트로를 벗긴다). */
  onFinish: () => void;
}

export function SplashIntro({ leaving, onFinish }: SplashIntroProps) {
  const { width } = useWindowDimensions();
  const { animated } = useMotionSettings();
  const enter = useRef(new Animated.Value(0)).current;
  const hop = useRef(new Animated.Value(0)).current;
  const title = useRef(new Animated.Value(0)).current;
  const breathe = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const startedAt = useRef(Date.now());
  const finished = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  // 네이티브 스플래시를 걷고, 같은 그림에서 인사를 시작한다.
  useEffect(() => {
    hideNativeSplash();
    if (!animated) {
      // 동작 줄이기: 인사 없이 제자리에 둔다(그림과 타이틀은 그대로 보인다).
      enter.setValue(1);
      title.setValue(1);
      hop.setValue(0);
      breathe.setValue(0);
      return;
    }

    let cancelled = false;
    let loop: Animated.CompositeAnimation | null = null;
    const intro = Animated.parallel([
      Animated.timing(enter, {
        toValue: 1,
        duration: SPLASH_TIMING.rise,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(SPLASH_TIMING.titleDelay),
        Animated.timing(title, {
          toValue: 1,
          duration: SPLASH_TIMING.titleReveal,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.delay(SPLASH_TIMING.rise),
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
      ]),
    ]);
    intro.start(({ finished: played }) => {
      if (cancelled || !played) return;
      // 인사가 끝난 뒤에는 숨쉬듯 아주 가볍게 떠 있다(넘어갈 때까지).
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(breathe, {
            toValue: 1,
            duration: SPLASH_TIMING.breathe,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(breathe, {
            toValue: 0,
            duration: SPLASH_TIMING.breathe,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
    });

    return () => {
      cancelled = true;
      intro.stop();
      loop?.stop();
    };
  }, [animated, breathe, enter, hop, title]);

  // 준비가 끝나면(최소 시간을 채운 뒤) 사라지며 첫 화면으로 넘긴다.
  useEffect(() => {
    if (!leaving) return undefined;
    const elapsed = Date.now() - startedAt.current;
    const wait = Math.max(0, splashMinimumDuration() - elapsed);
    const timer = setTimeout(() => {
      if (finished.current) return;
      if (!animated) {
        finished.current = true;
        onFinishRef.current();
        return;
      }
      Animated.timing(exit, {
        toValue: 1,
        duration: SPLASH_TIMING.exit,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(({ finished: done }) => {
        if (!done || finished.current) return;
        finished.current = true;
        onFinishRef.current();
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [animated, exit, leaving]);

  // 캐릭터 크기: 세로 화면에서 화면 폭의 42%(최대 232px). 그림은 440:600 비율이다.
  const characterHeight = Math.min(232, Math.round(width * 0.42));
  const characterWidth = Math.round(characterHeight * (440 / 600));
  // Lottie 캔버스는 정사각(300×300)이라 캐릭터 자리의 짧은 쪽을 쓴다.
  const lottieSize = characterWidth;
  const fallbackImage = (
    <Image
      source={SPLASH_CHARACTER}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
      style={{ width: characterWidth, height: characterHeight }}
    />
  );

  const translateY = Animated.add(
    Animated.add(
      Animated.add(
        enter.interpolate({ inputRange: [0, 1], outputRange: [SPLASH_ENTER_OFFSET, 0] }),
        hop.interpolate({ inputRange: [0, 1], outputRange: [0, -SPLASH_HOP_LIFT] }),
      ),
      breathe.interpolate({ inputRange: [0, 1], outputRange: [0, -SPLASH_BREATHE_LIFT] }),
    ),
    exit.interpolate({ inputRange: [0, 1], outputRange: [0, -14] }),
  );
  const scale = Animated.multiply(
    Animated.multiply(
      enter.interpolate({ inputRange: [0, 0.72, 1], outputRange: [SPLASH_ENTER_SCALE, 1.02, 1] }),
      hop.interpolate({ inputRange: [0, 1], outputRange: [1, SPLASH_HOP_SCALE] }),
    ),
    exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }),
  );

  return (
    <Animated.View
      pointerEvents="auto"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.screen, { opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
    >
      <View style={styles.center}>
        {animated ? (
          <Animated.View
            style={[styles.character, { width: characterWidth, height: characterHeight }, {
              opacity: enter,
              transform: [{ translateY }, { scale }],
            }]}
          >
            <PeanutLottie
              size={lottieSize}
              fallback={fallbackImage}
              accessibilityLabel="땅콩 캐릭터"
            />
          </Animated.View>
        ) : (
          <View style={[styles.character, { width: characterWidth, height: characterHeight }]}>
            <PeanutLottie size={lottieSize} fallback={fallbackImage} />
          </View>
        )}
        {animated ? (
          <Animated.Text
            accessibilityRole="header"
            style={[styles.title, {
              opacity: title,
              transform: [{ translateY: title.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
            }]}
          >
            {SPLASH_TITLE}
          </Animated.Text>
        ) : (
          <Text accessibilityRole="header" style={styles.title}>{SPLASH_TITLE}</Text>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    elevation: 100,
  },
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.xl },
  character: { backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  title: {
    ...typography.display,
    fontSize: 32,
    letterSpacing: -1.2,
    color: colors.ink,
    textAlign: 'center',
  },
});
