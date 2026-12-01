import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { motion } from '../theme';
import { confettiParticles, confettiTotalDuration, type FeedbackPlan } from '../utils/feedback';

/**
 * 저장 성공 순간의 작은 폭죽(1회).
 *
 * - 이미지 에셋 없이 `Animated` + `View` 도형으로만 그린다(새 네이티브 모듈 없음).
 * - 네이티브 드라이버(opacity·transform)만 쓴다. 알갱이는 최대 24개로 자른다.
 * - 컨테이너는 `pointerEvents="none"` 이라 어떤 버튼도 가리지 않는다. 1.5초 안에 스스로 사라진다.
 */
export interface ConfettiProps {
  /** 저장이 끝날 때마다 바뀐다(장소 id 또는 1씩 증가하는 수). 값이 바뀔 때만 다시 터진다. */
  burstKey: string | number;
  /** `planFeedback('save', …).confetti` 를 그대로 넘긴다. */
  plan?: Pick<FeedbackPlan['confetti'], 'enabled' | 'particles'>;
  style?: StyleProp<ViewStyle>;
}

// 축하는 색을 줄이고 톤만 남긴다 — 핀치 민트 · 크림 · 세이지 · 라일락.
const PARTICLE_COLORS = ['#F3C36B', '#FFD9A0', '#A7DCC5', '#C9C2F0'] as const;

export function Confetti({ burstKey, plan, style }: ConfettiProps) {
  const enabled = plan?.enabled ?? true;
  const count = plan?.particles ?? motion.confettiParticles;
  const seed = typeof burstKey === 'number' ? burstKey : burstKey.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const particles = useMemo(() => confettiParticles(count, seed), [count, seed]);
  const total = useMemo(() => confettiTotalDuration(particles), [particles]);
  const progress = useRef(new Animated.Value(0)).current;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled || particles.length === 0) {
      setVisible(false);
      return;
    }
    setVisible(true);
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: total,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    animation.start();
    const timer = setTimeout(() => setVisible(false), total + 120);
    return () => {
      animation.stop();
      clearTimeout(timer);
    };
    // burstKey 가 바뀌면 다시 터진다.
  }, [enabled, burstKey, particles.length, progress, total]);

  if (!visible) return null;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.layer, style]}
    >
      {particles.map((particle, index) => {
        const start = Math.min(0.5, particle.delay / total);
        return (
          <Animated.View
            key={`${burstKey}-${index}`}
            style={[
              styles.piece,
              {
                left: `${Math.round(particle.x * 100)}%`,
                backgroundColor: PARTICLE_COLORS[particle.color % PARTICLE_COLORS.length],
                opacity: progress.interpolate({
                  inputRange: [0, start, start + 0.08, 0.82, 1],
                  outputRange: [0, 0, 1, 1, 0],
                  extrapolate: 'clamp',
                }),
                transform: [
                  {
                    translateY: progress.interpolate({
                      inputRange: [0, start, 0.55, 1],
                      outputRange: [0, 0, -particle.rise, particle.drift * 0.4],
                      extrapolate: 'clamp',
                    }),
                  },
                  {
                    translateX: progress.interpolate({
                      inputRange: [0, start, 1],
                      outputRange: [0, 0, particle.drift],
                      extrapolate: 'clamp',
                    }),
                  },
                  { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${particle.spin}deg`] }) },
                  {
                    scale: progress.interpolate({
                      inputRange: [0, start, Math.min(1, start + 0.1), 1],
                      outputRange: [particle.scale, particle.scale, particle.scale, particle.scale * 0.85],
                      extrapolate: 'clamp',
                    }),
                  },
                ],
              },
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  piece: {
    position: 'absolute',
    top: '55%',
    width: 7,
    height: 11,
    borderRadius: 3,
  },
});
