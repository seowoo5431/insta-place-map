import { useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { shadow } from '../theme';
import { useTheme, useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/**
 * 지도 위에 떠 있는 검색바·필터 칩의 반투명 '글래스' 면(핀터레스트 감성 4번).
 *
 * 지도가 비쳐 보이면서도 글자는 읽히도록 네 겹으로 만든다.
 * 1. **반투명 흰 면**(지도 색이 은은하게 비친다)
 * 2. **헤어라인 테두리**(지도 위에서 면의 윤곽)
 * 3. **위쪽 하이라이트**(빛을 받은 유리) + 얇은 흰 선
 * 4. **아래쪽 옅은 그늘**(면이 살짝 떠 보이는 깊이)
 *
 * `expo-blur` 의 `BlurView` 는 네이티브 모듈이라 이 저장소에는 설치되어 있지 않고,
 * 설치하면 새 네이티브 빌드(개발 클라이언트·TestFlight)를 다시 만들어야 한다.
 * 이 작업은 EAS 빌드·OTA 배포를 하지 않으므로, Expo Go·개발 클라이언트·웹·테스트 어디서나
 * 그대로 동작하는 이 다중 레이어 면을 쓴다. 나중에 네이티브 빌드를 새로 만들 때
 * 이 컴포넌트 안쪽만 `BlurView` 로 바꾸면 화면 코드는 그대로 둘 수 있다.
 *
 * - iOS: 그림자 + 반투명 면 + 광택이 겹쳐 유리처럼 보인다.
 * - Android: elevation 이 얕게 깔리고 테두리가 살아 있어 블러 없이도 경계가 산다.
 */

/** 유리 면의 기본 불투명도. 지도 색이 은은하게 비치는 정도(낮을수록 더 투명). */
export const GLASS_BACKGROUND = 'rgba(255, 255, 255, 0.70)';
/** 유리 테두리(흰 헤어라인). 지도 위에서 면의 윤곽을 잡아 준다. */
export const GLASS_BORDER = 'rgba(255, 255, 255, 0.94)';
/** 위쪽 광택의 세기. 너무 밝으면 지도와 따로 논다. */
export const GLASS_SHEEN_OPACITY = 0.30;
/** 아래쪽 그늘의 세기(면이 살짝 떠 보이게). */
export const GLASS_SHADE_OPACITY = 0.10;
/** 밤의 유리 면. 어두운 지도가 은은하게 비친다. */
export const GLASS_BACKGROUND_DARK = 'rgba(18, 22, 28, 0.84)';
/** 밤의 유리 테두리(옅은 흰 선). */
export const GLASS_BORDER_DARK = 'rgba(255, 255, 255, 0.12)';

export interface GlassSurfaceProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 둥근 모서리(칩 줄은 pill, 검색바는 radius.md). */
  cornerRadius?: number;
  /** 위쪽 하이라이트를 그릴지. 아주 작은 면(칩)에는 끄면 깔끔하다. */
  sheen?: boolean;
  /**
   * `'solid'` = 뒤가 비치지 않는 단색 카드(2026-12-15).
   *
   * 지도 위 검색창은 반투명이면 뒤의 도로·건물 색이 그대로 비쳐 면이 두 색으로 갈라져
   * 보였다(서우 님 제보). 검색창처럼 **글자가 길게 들어가는 면**은 단색으로 둔다.
   * 낮에는 흰 카드, 밤에는 차콜 카드 — 지도가 비치지 않고 칩 알약과 같은 결이 된다.
   */
  variant?: 'glass' | 'solid';
}

export function GlassSurface({ children, style, cornerRadius = 14, sheen = true, variant = 'glass' }: GlassSurfaceProps) {
  const colors = useThemeColors();
  const { scheme } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dark = scheme === 'dark';
  const solid = variant === 'solid';
  return (
    <View
      style={[
        styles.glass,
        solid
          ? {
              borderRadius: cornerRadius,
              // 뒤가 비치지 않는 단색 면(테마의 카드 색) + 헤어라인 경계.
              backgroundColor: colors.surface,
              borderColor: colors.line,
            }
          : {
              borderRadius: cornerRadius,
              // 밤에는 지도가 비치는 어두운 유리. 낮의 흰 유리와 같은 겹 구조를 유지한다.
              backgroundColor: dark ? GLASS_BACKGROUND_DARK : GLASS_BACKGROUND,
              borderColor: dark ? GLASS_BORDER_DARK : GLASS_BORDER,
            },
        style,
      ]}
    >
      {sheen && !solid ? (
        <>
          {/* 위쪽 1/3을 아주 옅게 밝혀 유리에 빛이 스친 느낌을 준다. */}
          <View pointerEvents="none" style={[styles.sheen, dark ? styles.sheenDark : null]} />
          {/* 유리 윗면의 얇은 흰 선. 블러 없이도 경계가 살아난다. */}
          <View pointerEvents="none" style={[styles.topLine, { borderTopLeftRadius: cornerRadius, borderTopRightRadius: cornerRadius, backgroundColor: dark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.96)' }]} />
          {/* 아래쪽은 아주 살짝 그늘져 면이 지도 위에 떠 보인다. */}
          <View pointerEvents="none" style={[styles.shade, { borderBottomLeftRadius: cornerRadius, borderBottomRightRadius: cornerRadius, backgroundColor: dark ? '#000000' : colors.ink }]} />
        </>
      ) : null}
      {children}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  glass: {
    backgroundColor: GLASS_BACKGROUND,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GLASS_BORDER,
    overflow: 'hidden',
    ...shadow.card,
  },
  sheenDark: { opacity: 0.06 },
  sheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '44%',
    backgroundColor: colors.white,
    opacity: GLASS_SHEEN_OPACITY,
  },
  topLine: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
  },
  shade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '26%',
    backgroundColor: colors.ink,
    opacity: GLASS_SHADE_OPACITY,
  },
});
