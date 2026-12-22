import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';

import { useMotionSettings } from '../../hooks/useMotionSettings';
import { hideNativeSplash } from '../../services/splashScreen';
import { SPLASH_BACKGROUND } from './loginArt';
import { SPLASH_TIMING, splashMinimumDuration } from './splashTiming';

import { STANDARD_EASING } from '../../theme/easing';

/**
 * 앱이 켜질 때의 첫 화면.
 *
 * **캐릭터 없이 순백(#FFFFFF) 바탕만 잠깐 머문다** — 2026-12-14 서우 님 요청("앱 실행했을 때
 * 땅콩 캐릭터는 없애줘"). 네이티브 스플래시도 같은 흰 바탕·그림 없음이라 첫 프레임에서 색도
 * 그림도 바뀌지 않고 그대로 이어진다.
 *
 * 세션 확인이 끝나면 최소 시간(`splashMinimumDuration`)을 채운 뒤 두 갈래로 갈린다.
 *
 * - `login`: 흰 화면이 걷히기 시작하는 순간(`onMorph`) 로그인 화면의 배지·제목·버튼이
 *   시차를 두고 떠오른다. 로그인 화면은 이미 흰 화면 아래에 그려져 있으므로 겹침이 없다.
 * - 지도로 바로 가는 사람(이미 로그인): 흰 화면이 그대로 부드럽게 걷히며 지도로 넘어간다.
 *
 * 화면 모션을 꺼 둔 사용자에게는 애니메이션 없이 바로 넘긴다.
 */
export interface SplashIntroProps {
  /** 세션 확인이 끝나 넘어갈 준비가 되었는가. */
  leaving: boolean;
  /** 흰 화면이 걷히기 시작해 로그인 화면 요소가 떠오르는 순간. */
  onMorph?: () => void;
  /** 인트로가 완전히 끝나 화면에서 벗길 수 있는 순간. */
  onFinish: () => void;
}

export function SplashIntro({ leaving, onMorph, onFinish }: SplashIntroProps) {
  const { animated } = useMotionSettings();
  const fade = useRef(new Animated.Value(1)).current;

  const startedAt = useRef(Date.now());
  const finished = useRef(false);
  const onFinishRef = useRef(onFinish);
  const onMorphRef = useRef(onMorph);
  onFinishRef.current = onFinish;
  onMorphRef.current = onMorph;

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    onFinishRef.current();
  };

  // 네이티브 스플래시(같은 흰 바탕)를 걷는다. 첫 화면이 이미 같은 색이라 번쩍이지 않는다.
  useEffect(() => {
    hideNativeSplash();
  }, []);

  // 준비가 끝나면 최소 시간을 채운 뒤, 흰 화면을 부드럽게 걷는다.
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

      // 로그인 화면은 이 순간부터 배지·제목·버튼을 차례로 띄운다(흰 화면 아래에서).
      onMorphRef.current?.();

      const walk = Animated.timing(fade, {
        toValue: 0,
        duration: SPLASH_TIMING.fade,
        easing: STANDARD_EASING,
        useNativeDriver: true,
      });
      walk.start(({ finished: played }) => {
        if (played) finish();
      });
    }, wait);

    return () => clearTimeout(timer);
  }, [animated, fade, leaving]);

  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.screen, { opacity: fade }]}
    />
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
    backgroundColor: SPLASH_BACKGROUND,
  },
});
