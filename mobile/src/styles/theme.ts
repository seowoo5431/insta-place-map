import { StyleSheet } from 'react-native';

/**
 * 땅콩 브랜드 팔레트 — 웹(`app/static/app.css`)과 같은 값.
 *
 * 퓨어 화이트(#FFFFFF) + 쿨 그레이(#F5F6F8) 바탕, 잉크(#111827 / #4B5563),
 * 코랄 피치(#FF6B57) + 땅콩 오렌지(#E08E45). 보조 텍스트는 흐린 회색 대신
 * 대비를 확보한 #6B7280을 쓴다. 간격은 8px 그리드.
 */
export const colors = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surfaceMuted: '#F5F6F8',
  surfaceWarm: '#F5F6F8',
  ink: '#111827',
  inkSoft: '#4B5563',
  inkFaint: '#6B7280',
  line: '#EAECEF',
  accent: '#E08E45',
  accentSoft: '#FFF4E8',
  accentDark: '#C4732C',
  coral: '#FF6B57',
  coralSoft: '#FFEFEC',
  coralDark: '#F0553F',
  mint: '#2F9E6F',
  mintSoft: '#EAF6F0',
  warn: '#B45309',
  warnSoft: '#FFF6E0',
  danger: '#B42318',
  dangerSoft: '#FBEDED',
  white: '#FFFFFF',
  overlay: 'rgba(17, 24, 39, 0.42)',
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
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

/** 터치 영역 최소 44px(iOS HIG). 칩·버튼·플로팅 버튼에 함께 쓴다. */
export const touchSize = 44;

export const typography = {
  display: { fontSize: 24, fontWeight: '800' as const, letterSpacing: -0.4 },
  title: { fontSize: 20, fontWeight: '800' as const, letterSpacing: -0.3 },
  subtitle: { fontSize: 15, fontWeight: '700' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  small: { fontSize: 13, fontWeight: '400' as const },
  micro: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.2 },
} as const;

export const shadow = StyleSheet.create({
  card: {
    shadowColor: '#111827',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  floating: {
    shadowColor: '#111827',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 6,
  },
});
