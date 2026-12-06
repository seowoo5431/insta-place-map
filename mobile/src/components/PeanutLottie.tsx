/**
 * 땅콩 마스코트 Lottie(브랜드 인트로·로그인 히어로 전용).
 *
 * - 그림은 `assets/lottie/peanut-mascot.json` 하나다(플랫 미니멀 벡터, 3초 루프:
 *   가볍게 들썩 + 눈 깜빡 + 지도 핀 톡 + 반짝이).
 * - `lottie-react-native` 는 Expo SDK 에 포함돼 Expo Go 에서도 그대로 재생된다.
 *   모듈이 없는 환경(node 테스트·웹 번들·구버전 빌드)에서는 예외를 던지지 않고
 *   `fallback`(보통 스플래시 PNG)을 그린다 — 화면이 비지 않는다.
 * - 화면 모션을 꺼 둔 사용자에게는 재생하지 않고 한 장면(progress)만 보여 준다.
 *
 * 이 캐릭터는 **브랜드 화면(스플래시·로그인)** 에서만 쓴다. 로그인 뒤 앱 안 화면은
 * 캐릭터 없이 깔끔하게 둔다(2026-12-05 결정, designAudit).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useMotionSettings } from '../hooks/useMotionSettings';

type LottieComponent = (props: {
  source: unknown;
  autoPlay?: boolean;
  loop?: boolean;
  progress?: number;
  speed?: number;
  resizeMode?: 'contain' | 'cover' | 'center';
  style?: StyleProp<ViewStyle>;
  onAnimationFailure?: (error: string) => void;
}) => ReactNode;

function loadLottie(): LottieComponent | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('lottie-react-native') as { default?: LottieComponent; LottieView?: LottieComponent };
    return mod.default ?? mod.LottieView ?? null;
  } catch {
    return null;
  }
}

const ANIMATION = require('../../assets/lottie/peanut-mascot.json') as unknown;

/** 브랜드 인트로에서 쓰는 기본 장면(인사 직후). */
const GREETING_FRAME = 0.5;

export interface PeanutLottieProps {
  /** 정사각 한 변(px). 그림은 300×300 캔버스다. */
  size?: number;
  /** 모듈이 없거나 재생에 실패했을 때 그릴 그림. */
  fallback?: ReactNode;
  /** 한 번만 재생하고 마지막 장면에서 멈춘다(로그인 히어로). */
  once?: boolean;
  /** 재생 속도(1 = 원래 속도). */
  speed?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function PeanutLottie({
  size = 132,
  fallback = null,
  once = false,
  speed = 1,
  style,
  accessibilityLabel,
}: PeanutLottieProps) {
  const LottieView = useMemo(loadLottie, []);
  const { animated } = useMotionSettings();
  const [failed, setFailed] = useState(false);
  const box = { width: size, height: size };

  if (!LottieView || failed) return <>{fallback}</>;
  return (
    <View
      style={[styles.box, box, style]}
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
    >
      <LottieView
        source={ANIMATION}
        autoPlay={animated}
        loop={animated && !once}
        progress={animated ? undefined : GREETING_FRAME}
        speed={speed}
        resizeMode="contain"
        style={box}
        onAnimationFailure={() => setFailed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
});
