import { useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  View,
  type Insets,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { AppText } from './AppText';

import { PressableScale } from './PressableScale';
import { motion, radius, spring } from '../theme';
import { useThemeColors } from '../hooks/useTheme';
import { useMotionSettings } from '../hooks/useMotionSettings';
import { hapticLight, type HapticKind } from '../services/haptics';
import { maxFontSizeMultiplierFor } from '../theme/typeScale';
import type { ThemeColors } from '../theme/dark';
import type { PressIntensity } from '../theme/tokens';

/**
 * 켜짐/꺼짐이 있는 알약 버튼(필터 칩·다녀옴·방문 느낌).
 *
 * 2026-12-17 손맛 개편: 상태가 **툭** 바뀌지 않고, 면과 글자색이 `motion.chip`(170ms) 동안
 * 부드럽게 넘어가며 작게 튀었다 앉는다. 손끝에는 선택 진동이 함께 온다.
 *
 * - 면과 글자색은 색 보간이라 네이티브 드라이버를 쓸 수 없다(칩 몇 개라 비용은 그대로 작다).
 *   크기 튐만 네이티브 드라이버로 따로 움직인다.
 * - 모션을 꺼 두면 색이 즉시 바뀐다(동작·접근성은 그대로).
 * - 색은 `tone` 으로만 고른다. 화면마다 hex 를 다시 쓰지 않는다.
 *   · `ink` — 지도 필터 칩: 흰 알약 → 잉크 면(쏙핀식)
 *   · `mint` — 다녀옴: 회색 면 → 민트 면
 *   · `honey` — 방문 느낌·방문 상태: 회색 면 → 꿀 면
 */
export type StatePillTone = 'ink' | 'mint' | 'honey';

export interface StatePillProps {
  label: string;
  on: boolean;
  onPress: () => void;
  /** 켜짐/꺼짐 색 계열. 기본 `ink`. */
  tone?: StatePillTone;
  /** 터치 영역 스타일(높이·여백). */
  style?: StyleProp<ViewStyle>;
  /** 알약 면 추가 스타일(최소 높이·좌우 여백). */
  faceStyle?: StyleProp<ViewStyle>;
  /** 글자 추가 스타일. */
  textStyle?: StyleProp<TextStyle>;
  /**
   * 글자 앞에 붙는 작은 색 점(8px) — 2026-12-20 시안의 카테고리 칩(● 맛집 · ● 카페).
   * 없으면 점을 그리지 않는다(기존 칩 모양 그대로).
   */
  dotColor?: string | null;
  disabled?: boolean;
  /** 저장·전송 중: 글자 대신 작은 스피너를 보여 준다(버튼 폭은 그대로). */
  busy?: boolean;
  accessibilityLabel?: string;
  /** 기본은 '고르는' 동작의 선택 틱. */
  hapticKind?: HapticKind;
  intensity?: PressIntensity;
  hitSlop?: Insets | number;
}

const AnimatedText = Animated.createAnimatedComponent(AppText);

export function StatePill({
  label,
  on,
  onPress,
  tone = 'ink',
  style,
  faceStyle,
  textStyle,
  dotColor = null,
  disabled = false,
  busy = false,
  accessibilityLabel,
  hapticKind = 'select',
  intensity = 'chip',
  hitSlop,
}: StatePillProps) {
  const colors = useThemeColors();
  const { animated } = useMotionSettings();
  const palette = useMemo(() => tonePalette(tone, colors), [tone, colors]);
  // 0 = 꺼짐, 1 = 켜짐. 첫 렌더에서는 애니메이션 없이 지금 상태로 시작한다.
  const progress = useRef(new Animated.Value(on ? 1 : 0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      progress.setValue(on ? 1 : 0);
      return undefined;
    }
    if (!animated) {
      progress.setValue(on ? 1 : 0);
      pop.setValue(1);
      return undefined;
    }
    const fade = Animated.timing(progress, {
      toValue: on ? 1 : 0,
      duration: motion.chip,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    fade.start();
    // 켜질 때만 작게 튄다 — 꺼질 때 튀면 '취소'가 축하처럼 보인다.
    if (on) {
      pop.setValue(0.94);
      Animated.spring(pop, { toValue: 1, ...spring.bounce, useNativeDriver: true }).start();
    }
    return () => fade.stop();
  }, [animated, on, pop, progress]);

  const backgroundColor = progress.interpolate({ inputRange: [0, 1], outputRange: [palette.offFace, palette.onFace] });
  const borderColor = progress.interpolate({ inputRange: [0, 1], outputRange: [palette.offBorder, palette.onBorder] });
  const color = progress.interpolate({ inputRange: [0, 1], outputRange: [palette.offText, palette.onText] });

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={() => {
        hapticLight(hapticKind);
        onPress();
      }}
      hitSlop={hitSlop}
      intensity={intensity}
      // 누름 진동은 여기서 한 번만 준다(위 onPress 의 선택 틱과 55ms 안이라 겹치지 않는다).
      haptic={false}
      style={style}
    >
      {/* 크기(네이티브 드라이버)와 색(JS 드라이버)은 다른 View 에 둔다 — 한 View 에 섞으면
          기기에 따라 애니메이션이 멈추거나 경고가 난다. */}
      <Animated.View style={{ transform: [{ scale: pop }] }}>
        <Animated.View
          style={[
            styles.face,
            { backgroundColor, borderColor },
            disabled ? styles.disabled : null,
            faceStyle,
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={on ? palette.onText : palette.offText} />
          ) : (
            <>
              {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
              <AnimatedText
                kind="tight"
                maxFontSizeMultiplier={maxFontSizeMultiplierFor('tight')}
                numberOfLines={1}
                style={[styles.text, { color }, on ? styles.textOn : null, textStyle]}
              >
                {label}
              </AnimatedText>
            </>
          )}
        </Animated.View>
      </Animated.View>
    </PressableScale>
  );
}

interface TonePalette {
  offFace: string;
  onFace: string;
  offBorder: string;
  onBorder: string;
  offText: string;
  onText: string;
}

function tonePalette(tone: StatePillTone, colors: ThemeColors): TonePalette {
  if (tone === 'mint') {
    return {
      offFace: colors.surfaceMuted,
      onFace: colors.mintSoft,
      offBorder: colors.surfaceMuted,
      onBorder: colors.mint,
      offText: colors.inkSoft,
      onText: colors.mintDeep,
    };
  }
  if (tone === 'honey') {
    return {
      offFace: colors.surfaceMuted,
      onFace: colors.peanutSoft,
      offBorder: colors.surfaceMuted,
      onBorder: colors.peanutSoft,
      offText: colors.inkSoft,
      onText: colors.accent,
    };
  }
  return {
    offFace: colors.surface,
    onFace: colors.ink,
    offBorder: colors.line,
    onBorder: colors.ink,
    offText: colors.inkSoft,
    onText: colors.onPrimary,
  };
}

const styles = StyleSheet.create({
  face: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { fontSize: 13, fontWeight: '600' },
  textOn: { fontWeight: '700' },
  disabled: { opacity: 0.45 },
});
