/**
 * 땅콩 디자인 토큰 — 언슬롭 1차 개편(2026-12-22).
 *
 * 기준: heydamir/unslop (Damir Sokolovsky, @heydamir) — CC BY 4.0.
 *
 * 원칙
 * - 바탕은 순백(#FFFFFF)을 유지한다(서우 님 취향). 회색 면·잉크·헤어라인은
 *   접어 둔 종이 지도와 땅콩 껍질의 웜 페이퍼 램프(#F6F3EC · #EFE9DE · #E7E1D5,
 *   #1F1B16 · #5E554A · #6A6156)로 통일한다.
 * - 강조는 한 색(accent #8A5300, 면 accentSoft #FFF3DC)뿐. 브랜드 채움은
 *   땅콩 앰버(#F5A623, 그 위 글자는 #1F1B16) 하나만 둔다.
 * - 삭제는 danger #B3261E, 상태(다녀옴)는 mint #0A6E4F 한 색씩만.
 * - 모서리 반경(radius)은 2차 패스(6~9)에서 다룬다 — 1차에서는 현행을 유지한다.
 * - 글자 대비는 `theme.test.ts` 가 WCAG AA(작은 글자 4.5:1)로 검사한다.
 * - 값은 숫자·문자만 둔다(react-native import 없음). 그래야 node 테스트에서 그대로 검사한다.
 */

/** 원색 이름. 화면 코드는 아래 `colors` 의 역할 이름을 쓴다. */
export const palette = {
  white: '#FFFFFF',
  card: '#F6F3EC',
  surfaceMuted: '#EFE9DE',
  surfaceWarm: '#E7E1D5',
  line: '#EAE5DB',
  lineStrong: '#DDD6C9',
  ink: '#1F1B16',
  inkSoft: '#5E554A',
  inkFaint: '#6A6156',
  accent: '#8A5300',
  accentDark: '#6B3F00',
  accentSoft: '#FFF3DC',
  peanut: '#F5A623',
  danger: '#B3261E',
  dangerSoft: '#F9E6E3',
  mint: '#0A6E4F',
  mintSoft: '#E7F6F0',
  mintDeep: '#05603F',
  /** 시트·대화상자 뒤 딤. 화면마다 다른 농도를 쓰지 않고 이 값 하나를 쓴다. */
  overlay: 'rgba(31, 27, 22, 0.32)',
} as const;

/**
 * 역할 이름. 화면 코드는 이 이름만 쓴다.
 */
export const colors = {
  /** 화면 바탕(순백) */
  bg: palette.white,
  /** 시트·헤더 바탕(순백) */
  surface: palette.white,
  /** 카드·입력·섹션 바탕(웜 페이퍼) */
  card: palette.card,
  /** 눌린 영역·보조 바탕 */
  surfaceMuted: palette.surfaceMuted,
  /** 한 단계 더 가라앉은 바탕(빈 상태·강조 블록) */
  surfaceWarm: palette.surfaceWarm,
  ink: palette.ink,
  inkSoft: palette.inkSoft,
  inkFaint: palette.inkFaint,
  line: palette.line,
  lineStrong: palette.lineStrong,
  /** 채움 버튼·주 행동 */
  primary: palette.ink,
  /** 채움 버튼 위 글자·아이콘 */
  onPrimary: palette.white,
  /** 브랜드 앰버 — 핀·시그니처·채움에만 */
  peanut: palette.peanut,
  peanutSoft: palette.accentSoft,
  /** 앰버 위에 얹는 글자 */
  onPeanut: palette.ink,
  /** 강조 1색 — 글자·아이콘 (흰 바탕 대비 6.9:1) */
  accent: palette.accent,
  accentSoft: palette.accentSoft,
  /** 눌린·더 진한 강조 글자 */
  accentDark: palette.accentDark,
  /** 성공: 면은 mintSoft, 아이콘은 mint, 글자는 mintDeep. */
  mint: palette.mint,
  mintSoft: palette.mintSoft,
  mintDeep: palette.mintDeep,
  /** 오류·삭제 1색: 글자·아이콘은 danger, 연한 바탕은 dangerSoft. */
  danger: palette.danger,
  dangerSoft: palette.dangerSoft,
  white: palette.white,
  overlay: palette.overlay,
} as const;

/** 4px 격자. 4·8·12·16·20·24·32·40·48·64 만 쓴다. 화면 좌우 여백은 `screen`(20). */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  screen: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  huge: 48,
  giant: 64,
} as const;

/** 모서리 반경 — 칩·태그 8 / 입력·버튼·작은 블록 12 / 카드 16 / 시트 20. 원형은 `round` 만. */
export const radius = {
  chip: 8,
  control: 12,
  card: 16,
  sheet: 20,
  /** 원형 전용(지도 도구 44·담기 48·점·아바타). 그 밖에는 쓰지 않는다. */
  round: 999,
} as const;

/** 터치 영역 최소 44px(iOS HIG). */
export const touchSize = 44;
export const layout = { narrowWidth: 375, shortHeight: 720, contentMaxWidth: 560 } as const;

/**
 * Pretendard 한글 서체(SIL OFL 1.1) — `mobile/assets/fonts/` 에 번들.
 * 굵기는 400/500/700 세 가지뿐이고, 각 굵기가 별도 패밀리 이름을 갖는다.
 * React Native 에서는 `fontFamily` 로 굵기를 고르고 `fontWeight` 는 쓰지 않는다
 * (iOS·Android 모두 커스텀 패밀리에 fontWeight 를 겹치면 시스템 서체로 튀거나 합성 굵기가 된다).
 */
export const fontFamily = {
  regular: 'Pretendard-Regular',
  medium: 'Pretendard-Medium',
  bold: 'Pretendard-Bold',
} as const;

export type FontWeightRole = keyof typeof fontFamily;

/**
 * 타이포 스케일 — 6단(27/21/17/15/13/12), 굵기 400/500/700.
 * 16px 미만은 자간 0, 최소 12px. 숫자에는 `fontVariant: ['tabular-nums']` 를 붙인다.
 */
export const typography = {
  display: { fontFamily: fontFamily.bold, fontSize: 27, lineHeight: 34, letterSpacing: -0.5 },
  title: { fontFamily: fontFamily.bold, fontSize: 21, lineHeight: 28, letterSpacing: -0.2 },
  heading: { fontFamily: fontFamily.bold, fontSize: 17, lineHeight: 24, letterSpacing: 0 },
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 23, letterSpacing: 0 },
  small: { fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 20, letterSpacing: 0 },
  caption: { fontFamily: fontFamily.medium, fontSize: 12, lineHeight: 18, letterSpacing: 0 },
} as const;

/** 숫자(개수·거리·가격·경로 시간)에 붙이는 표 형식 숫자. */
export const numeric = { fontVariant: ['tabular-nums'] as const } as const;

/**
 * 그림자는 두 단계만 — sm(카드·작은 면), md(지도 위에 떠 있는 바·시트).
 * 칩·작은 버튼에는 그림자를 얹지 않는다. 색은 잉크 계열 한 가지.
 */
export const shadow = {
  sm: {
    shadowColor: '#1F1B16',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: '#1F1B16',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 4,
  },
} as const;

/**
 * 모션 길이(ms) — 3단: 누름 120~180 / 전환 160~220 / 시트 300~400. stagger 48.
 * 곡선은 하나(`motionEasing` = cubic-bezier(0.22, 1, 0.36, 1))만 쓴다.
 */
export const motion = {
  press: 140,
  tap: 140,
  fade: 180,
  transition: 180,
  chip: 180,
  sheet: 320,
  /** 시트가 닫히는 역재생 길이(ms) — 여는 것보다 조금 짧게. */
  sheetClose: 280,
  success: 300,
  pop: 320,
  stagger: 48,
} as const;

/** 하나뿐인 이징 곡선 `cubic-bezier(0.22, 1, 0.36, 1)` (x1, y1, x2, y2). `theme/easing.ts` 가 Easing 으로 만든다. */
export const motionEasing = [0.22, 1, 0.36, 1] as const;

/**
 * 스프링 값 — 오버슈트 없이 감쇠를 충분히 줘 한 번에 앉는다(튀는 장난감 느낌 제거).
 */
export const spring = {
  press: { damping: 24, stiffness: 320, mass: 0.8 },
  sheet: { damping: 30, stiffness: 300, mass: 0.95 },
  bounce: { damping: 24, stiffness: 300, mass: 0.8 },
  settle: { damping: 24, stiffness: 260, mass: 0.9 },
} as const;

/**
 * 누를 때 줄어드는 비율. 요소가 클수록 덜 줄여야 자연스럽다. 0.97~0.98 만 쓴다.
 */
export const pressScale = {
  chip: 0.97,
  button: 0.975,
  card: 0.98,
} as const;
export type PressIntensity = keyof typeof pressScale;

/** 캐릭터가 움직일 때 쓰는 크기 기본값. */
export const characterSize = {
  inline: 64,
  card: 84,
  splash: 112,
} as const;

/**
 * 비활성·눌린 상태의 투명도. 화면마다 0.4~0.6 으로 달랐던 값을 한 곳으로 모은다(2026-12-11 C-3).
 */
export const opacity = {
  disabled: 0.45,
  pressed: 0.6,
} as const;

/**
 * `#RRGGBB` + 알파(0~1) → `rgba(r, g, b, a)`.
 * 잘못된 값은 그대로 돌려준다(화면이 깨지기보다 색이 진해지는 편이 낫다).
 */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match || !match[1]) return hex;
  const raw = match[1];
  const [r, g, b] = [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16));
  const value = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(value.toFixed(3))})`;
}
