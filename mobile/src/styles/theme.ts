import { StyleSheet } from 'react-native';

/** 웹 MVP(`app/static/app.css`)와 같은 온도감: 따뜻한 종이 배경 + 핀 오렌지. */
export const colors = {
  bg: '#F7F5F2',
  surface: '#FFFFFF',
  surfaceMuted: '#F1EEE8',
  ink: '#1D1B18',
  inkSoft: '#6B655C',
  inkFaint: '#9C958A',
  line: '#E7E2D9',
  accent: '#E8552D',
  accentSoft: '#FDEDE6',
  accentDark: '#C1401D',
  mint: '#2F9E7E',
  mintSoft: '#E8F5F0',
  warn: '#C8871A',
  warnSoft: '#FFF6E3',
  danger: '#C43D3D',
  dangerSoft: '#FBEDED',
  white: '#FFFFFF',
  overlay: 'rgba(29, 27, 24, 0.45)',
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
  sm: 8,
  md: 12,
  lg: 18,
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
    shadowColor: '#1D1B18',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  floating: {
    shadowColor: '#1D1B18',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 6,
  },
});
