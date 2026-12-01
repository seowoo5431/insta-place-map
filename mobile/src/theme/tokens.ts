/**
 * 땅콩 디자인 토큰 — 모바일 전용 "밝고 귀여운 + 세련된" 톤.
 *
 * 원칙
 * - 바탕은 크림(#FFFCF7) + 땅콩 노랑 한 색. 액센트는 코랄·민트 두 색만, 아주 좁게 쓴다.
 * - 채움 버튼은 땅콩 노랑 위에 진한 갈색 글자(#3B2A00)를 얹는다(대비 9.0:1).
 *   노랑 위 흰 글자는 대비가 1.5:1 이라 쓰지 않는다.
 * - 글자 대비는 `theme.test.ts` 가 WCAG AA(작은 글자 4.5:1)로 검사한다.
 * - 값은 숫자·문자만 둔다(react-native import 없음). 그래야 node 테스트에서 그대로 검사할 수 있다.
 */

/** 원색 이름. 화면 코드는 아래 `colors` 의 역할 이름을 쓴다. */
export const palette = {
  cream: '#FFFCF7',
  creamDeep: '#FBF2E4',
  creamWarm: '#FFF6E4',
  white: '#FFFFFF',
  soil: '#221B14',
  soilSoft: '#57493D',
  soilFaint: '#786A5C',
  sand: '#F1E3CF',
  sandDeep: '#E7D6BC',
  peanut: '#FFC93C',
  peanutSoft: '#FFF3CC',
  peanutInk: '#3B2A00',
  peanutDeep: '#8A5A00',
  honey: '#9A5F00',
  honeyDeep: '#7A4E00',
  coral: '#FF7A6B',
  coralSoft: '#FFEDE9',
  coralDeep: '#C2402A',
  mint: '#12855F',
  mintDeep: '#0B6B4C',
  mintSoft: '#E6F6EE',
  amber: '#8A5500',
  amberSoft: '#FFF3D6',
  rose: '#C0392B',
  roseSoft: '#FDECEA',
  grape: '#6E5BD6',
  grapeSoft: '#EFECFB',
  overlay: 'rgba(34, 27, 20, 0.38)',
} as const;

/**
 * 역할 이름. 기존 코드가 쓰던 이름(accent·coral·mint·warn …)은 그대로 두고
 * 값만 새 팔레트로 옮겼다. 새 코드는 `peanut`(채움)·`onPeanut`(채움 위 글자)를 쓴다.
 */
export const colors = {
  /** 화면 바탕(크림) */
  bg: palette.cream,
  /** 카드·시트 바탕 */
  surface: palette.white,
  /** 눌린 영역·보조 바탕(따뜻한 크림) */
  surfaceMuted: palette.creamDeep,
  /** 한 단계 더 따뜻한 바탕(빈 상태·강조 블록) */
  surfaceWarm: palette.creamWarm,
  ink: palette.soil,
  inkSoft: palette.soilSoft,
  inkFaint: palette.soilFaint,
  line: palette.sand,
  lineStrong: palette.sandDeep,
  /** 채움 버튼·배지 바탕 */
  peanut: palette.peanut,
  peanutSoft: palette.peanutSoft,
  /** 땅콩 노랑 위에 얹는 글자·아이콘 */
  onPeanut: palette.peanutInk,
  /** 크림 바탕 위 작은 강조 글자 */
  peanutDeep: palette.peanutDeep,
  /** 강조 아이콘·테두리·작은 글자 */
  accent: palette.honey,
  accentSoft: palette.peanutSoft,
  accentDark: palette.honeyDeep,
  /** 코랄: 점·핀·작은 장식. 글자로는 coralDark 만 쓴다. */
  coral: palette.coral,
  coralSoft: palette.coralSoft,
  coralDark: palette.coralDeep,
  mint: palette.mint,
  mintSoft: palette.mintSoft,
  mintDeep: palette.mintDeep,
  warn: palette.amber,
  warnSoft: palette.amberSoft,
  danger: palette.rose,
  dangerSoft: palette.roseSoft,
  grape: palette.grape,
  grapeSoft: palette.grapeSoft,
  white: palette.white,
  overlay: palette.overlay,
} as const;

/** 8px 그리드. 화면 좌우 여백은 `screen`(20) 으로 넉넉하게 둔다. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  screen: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const radius = {
  sm: 12,
  md: 16,
  lg: 20,
  xl: 26,
  pill: 999,
} as const;

/** 터치 영역 최소 44px(iOS HIG). */
export const touchSize = 44;

/**
 * 타이포 스케일. 크기는 화면에서 바로 읽히게 크게, 줄 간격은 넉넉하게.
 * `fontWeight` 값은 react-native 가 받는 문자열 그대로.
 */
export const typography = {
  display: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.6, lineHeight: 33 },
  title: { fontSize: 21, fontWeight: '800' as const, letterSpacing: -0.4, lineHeight: 27 },
  heading: { fontSize: 17, fontWeight: '700' as const, letterSpacing: -0.2, lineHeight: 23 },
  subtitle: { fontSize: 16, fontWeight: '700' as const, lineHeight: 22 },
  body: { fontSize: 15, fontWeight: '400' as const, lineHeight: 22 },
  small: { fontSize: 13, fontWeight: '500' as const, lineHeight: 19 },
  micro: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.1, lineHeight: 15 },
} as const;

/**
 * 그림자는 두 단계만. 카드에는 얇게, 떠 있는 시트에만 조금 더.
 * 그라데이션은 쓰지 않는다.
 */
export const shadow = {
  card: {
    shadowColor: '#4A3200',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  floating: {
    shadowColor: '#4A3200',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 24,
    elevation: 6,
  },
  cta: {
    shadowColor: '#C99A16',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: 6,
  },
} as const;

/**
 * 모션 길이(ms).
 * - `tap`: 누르는 순간의 반응. 즉답이어야 해서 90ms.
 * - `transition`·`sheet`·`fade`: 화면·시트 진입. 모두 150~250ms 안.
 * - `confettiDuration`: 저장 성공 축하. 1.5초 안에 스스로 끝난다.
 */
export const motion = {
  tap: 90,
  fade: 150,
  transition: 180,
  sheet: 220,
  success: 260,
  confettiDuration: 1200,
  confettiParticles: 18,
  confettiMaxParticles: 24,
  stagger: 18,
} as const;

/** 캐릭터가 움직일 때 쓰는 크기 기본값. */
export const characterSize = {
  inline: 56,
  card: 72,
  splash: 96,
} as const;
