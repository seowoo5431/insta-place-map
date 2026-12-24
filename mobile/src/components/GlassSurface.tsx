import { useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useThemeColors } from '../hooks/useTheme';
import type { ThemeColors } from '../theme/dark';

/**
 * 지도 위에 떠 있는 검색바·면(2026-12-22 언슬롭 1차).
 *
 * 예전의 가짜 유리 3겹(sheen·윗선·그늘)을 걷어 내고 **단색 면 + 헤어라인**만 둔다.
 * 테마의 `surface`(낮에는 순백, 밤에는 웜 차콜)와 `line` 1px 경계로 지도 위에서 윤곽을 잡는다.
 * 그림자는 호출부 스타일(searchGlass 등)에서 한 단계만 얹는다 — 이 면은 스스로 그림자를 만들지 않는다.
 */

export interface GlassSurfaceProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** 둥근 모서리. */
  cornerRadius?: number;
  /** 예전 시그니처 호환용. 이제 늘 단색 면이다. */
  sheen?: boolean;
  /** 예전 시그니처 호환용. 이제 늘 단색 면이다. */
  variant?: 'glass' | 'solid';
}

export function GlassSurface({ children, style, cornerRadius = 14 }: GlassSurfaceProps) {
  const colors = useThemeColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[styles.surface, { borderRadius: cornerRadius, borderCurve: 'continuous' }, style]}>
      {children}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  surface: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
  },
});
