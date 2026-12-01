import { StyleSheet } from 'react-native';

/**
 * 땅콩 브랜드 팔레트 — 웹(`app/static/app.css`)과 같은 온도감.
 *
 * 따뜻한 크림 아이보리 바탕(#FFFDF8) + 피넛 브라운(#C67D3B / #F5E6D3) + 피치 코랄(#FF7B6B).
 * 둥글둥글한 카드(18~24px radius), 부드러운 그림자로 10~30대 여성 사용자에게 친근하게.
 */
export const colors = {
  bg: '#FFFDF8',
  surface: '#FFFFFF',
  surfaceMuted: '#FBF5EC',
  surfaceWarm: '#F5E6D3',
  ink: '#2E2117',
  inkSoft: '#5B4A3C',
  inkFaint: '#8B7A6B',
  line: '#F1E5D6',
  accent: '#C67D3B',
  accentSoft: '#F5E6D3',
  accentDark: '#A9631F',
  coral: '#FF7B6B',
  coralSoft: '#FFEDE9',
  coralDark: '#EF5F4B',
  mint: '#2F9E7E',
  mintSoft: '#E8F5F0',
  warn: '#C8871A',
  warnSoft: '#FFF6E3',
  danger: '#C43D3D',
  dangerSoft: '#FBEDED',
  white: '#FFFFFF',
  overlay: 'rgba(46, 33, 23, 0.45)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 10,
  md: 14,
  lg: 20,
  xl: 24,
  pill: 999,
} as const;

export const typography = {
  display: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.4 },
  title: { fontSize: 20, fontWeight: '700' as const, letterSpacing: -0.3 },
  subtitle: { fontSize: 15, fontWeight: '600' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  small: { fontSize: 13, fontWeight: '400' as const },
  micro: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.2 },
} as const;

export const shadow = StyleSheet.create({
  card: {
    shadowColor: '#96643C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  floating: {
    shadowColor: '#96643C',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 6,
  },
});
